/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { Command, CommandContribution, CommandRegistry, MessageService } from '@theia/core';
import { codicon } from '@theia/core/lib/browser';
import { EnvVariablesServer } from '@theia/core/lib/common/env-variables';
import { inject, injectable } from '@theia/core/shared/inversify';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { TerminalWidget } from '@theia/terminal/lib/browser/base/terminal-widget';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { LOCKER_CATEGORY } from '../../common/locker.js';
import { CLAUDE_CODE_COMMAND } from '../../common/provider-protocol.js';

export const LOCKER_OPEN_CLAUDE_CODE: Command = {
    id: 'locker.openClaudeCode',
    category: LOCKER_CATEGORY,
    label: 'Open Claude Code in a Terminal',
    iconClass: codicon('terminal')
};

/** How long to wait for the shell to show its prompt before typing anyway. */
const SHELL_PATIENCE_MS = 2000;

/**
 * Starts Claude Code, Anthropic's own command-line tool, in an ordinary terminal next to the user's files.
 * Locker's agent works with API keys only. Someone with a Claude subscription signs in inside that tool, not in Locker.
 *
 * The terminal service is only injected here, into a command contribution: anything the application shell creates
 * while it is being built must not ask for it, because the terminal service needs the finished shell.
 */
@injectable()
export class LockerClaudeCodeContribution implements CommandContribution {

    @inject(TerminalService)
    protected readonly terminalService: TerminalService;

    @inject(WorkspaceService)
    protected readonly workspaces: WorkspaceService;

    @inject(EnvVariablesServer)
    protected readonly environment: EnvVariablesServer;

    @inject(MessageService)
    protected readonly messages: MessageService;

    /** Set while a terminal is being opened, so that a double click does not open two. */
    protected opening = false;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(LOCKER_OPEN_CLAUDE_CODE, { execute: () => this.open() });
    }

    protected async open(): Promise<void> {
        if (this.opening) {
            return;
        }
        this.opening = true;
        try {
            const terminal = await this.terminalService.newTerminal({ title: 'Claude Code', useServerTitle: false, cwd: await this.startFolder() });
            // Listening starts before the shell does, so that its first output cannot be missed.
            const prompt = firstOutput(terminal);
            try {
                await terminal.start();
                await this.terminalService.open(terminal, { mode: 'activate' });
                // Typing before the shell has drawn its prompt would show the command twice.
                await Promise.race([prompt.seen, wait(SHELL_PATIENCE_MS)]);
            } finally {
                prompt.dispose();
            }
            if (!terminal.isDisposed) {
                terminal.sendText(`${CLAUDE_CODE_COMMAND}\n`);
            }
        } catch (error) {
            this.messages.error(`Claude Code could not be opened in a terminal: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            this.opening = false;
        }
    }

    /**
     * The project folder, or the home folder when no folder is open. As text: the options of a terminal are
     * turned into JSON on the way, which a URI object does not survive.
     */
    protected async startFolder(): Promise<string> {
        const root = (await this.workspaces.roots)[0];
        return root ? root.resource.toString() : this.environment.getHomeDirUri();
    }
}

function firstOutput(terminal: TerminalWidget): { seen: Promise<void>; dispose(): void } {
    let listener: { dispose(): void } | undefined;
    const seen = new Promise<void>(resolve => {
        listener = terminal.onOutput(() => resolve());
    });
    return { seen, dispose: () => listener?.dispose() };
}

function wait(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}
