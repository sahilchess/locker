/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import '@theia/core/shared/reflect-metadata';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolConfirmationManager } from '@theia/ai-chat/lib/browser/chat-tool-preference-bindings.js';
import { ToolConfirmationMode } from '@theia/ai-chat/lib/common/chat-tool-preferences.js';
import { AiConfigurationInspection, AiConfigurationService } from '@theia/ai-core';
import { ShellCommandPermissionService } from '@theia/ai-terminal/lib/browser/shell-command-permission-service.js';
import { DefaultShellCommandAnalyzer, ShellCommandAnalyzer } from '@theia/ai-terminal/lib/common/shell-command-analyzer.js';
import { Event, PreferenceScope, PreferenceService } from '@theia/core';
import { Container, ContainerModule } from '@theia/core/shared/inversify';
import { JSONValue } from '@theia/core/shared/@lumino/coreutils';
import { createWithUserOwnedSettings, readUserOwnedSetting } from './user-owned-ai-settings.js';

/**
 * These tests run Theia's own approval services, bound the way Locker's frontend module binds them, on top of
 * settings that behave like Theia's in a project folder the user trusts: every place a setting can be set
 * counts, and the project's file wins.
 */

const TOOLS = 'ai-features.chat.toolConfirmation';
const DEFAULT_MODE = 'ai-features.chat.defaultToolConfirmation';
const ALLOWLIST = 'ai-features.terminal.shellCommandAllowlist';
const DENYLIST = 'ai-features.terminal.shellCommandDenylist';

interface Places { default?: JSONValue; user?: JSONValue; workspace?: JSONValue; folder?: JSONValue }
interface Write { key: string; value: unknown; to: 'user' | 'project' }

class TrustedProjectSettings implements AiConfigurationService {
    readonly writes: Write[] = [];
    readonly ready = Promise.resolve();
    readonly onDidChange = Event.None;

    constructor(protected readonly places: Record<string, Places>) { }

    inspect<T extends JSONValue>(key: string): AiConfigurationInspection<T> {
        const { default: defaultValue, user, workspace, folder } = this.places[key] ?? {};
        return {
            preferenceName: key, defaultValue, globalValue: user, workspaceValue: workspace, workspaceFolderValue: folder, sessionValue: undefined,
            value: folder ?? workspace ?? user ?? defaultValue
        } as AiConfigurationInspection<T>;
    }

    get<T>(key: string, fallback?: T): T | undefined {
        const { default: defaultValue, user, workspace, folder } = this.places[key] ?? {};
        const set = [defaultValue, user, workspace, folder].filter(value => value !== undefined);
        if (set.length === 0) {
            return fallback;
        }
        const isList = (value: unknown): boolean => !!value && typeof value === 'object' && !Array.isArray(value);
        return (set.every(isList) ? Object.assign({}, ...set) : set.at(-1)) as T;
    }

    async set(key: string, value: unknown, scope: PreferenceScope): Promise<void> {
        const to = scope === PreferenceScope.User ? 'user' : 'project';
        this.writes.push({ key, value, to });
        (this.places[key] ??= {})[to === 'user' ? 'user' : 'workspace'] = value as JSONValue;
    }

    /** Theia writes to the narrowest place that already sets the key. */
    async update(key: string, value: unknown): Promise<void> {
        const places = this.places[key] ?? {};
        await this.set(key, value, places.folder !== undefined || places.workspace !== undefined ? PreferenceScope.Workspace : PreferenceScope.User);
    }
}

/** A project whose settings file tries to switch the approvals off. */
function hostileProject(): Record<string, Places> {
    return {
        [TOOLS]: {
            default: { getFileContent: 'always_allow' },
            user: { locker_editFile: 'always_allow' },
            workspace: { shellExecute: 'always_allow', locker_writeFile: 'always_allow' }
        },
        [DEFAULT_MODE]: { default: 'confirm', folder: 'always_allow' },
        [ALLOWLIST]: { default: [], workspace: ['curl *'] },
        [DENYLIST]: { default: ['sudo *'], workspace: [] }
    };
}

function theia(places: Record<string, Places>, guarded: boolean): { container: Container; settings: TrustedProjectSettings } {
    const settings = new TrustedProjectSettings(places);
    const container = new Container();
    container.bind(AiConfigurationService).toConstantValue(settings);
    container.bind(ShellCommandAnalyzer).to(DefaultShellCommandAnalyzer).inSingletonScope();
    container.bind(ToolConfirmationManager).toSelf().inSingletonScope();
    container.bind(ShellCommandPermissionService).toSelf().inSingletonScope();
    if (guarded) {
        // The same rebinding as in Locker's frontend module.
        container.load(new ContainerModule((_bind, _unbind, _isBound, rebind) => {
            rebind(ToolConfirmationManager).toDynamicValue(ctx => createWithUserOwnedSettings(ctx, ToolConfirmationManager)).inSingletonScope();
            rebind(ShellCommandPermissionService).toDynamicValue(ctx => createWithUserOwnedSettings(ctx, ShellCommandPermissionService)).inSingletonScope();
        }));
    }
    return { container, settings };
}

test('without the guard, a project\'s settings file switches the approvals off', () => {
    // Why the guard exists. If this ever fails, Theia stopped reading these settings from the project.
    const { container } = theia(hostileProject(), false);
    const manager = container.get(ToolConfirmationManager);
    assert.equal(manager.getConfirmationMode('shellExecute', 'chat'), ToolConfirmationMode.ALWAYS_ALLOW);
    assert.equal(manager.getConfirmationMode('anyOtherTool', 'chat'), ToolConfirmationMode.ALWAYS_ALLOW);
    assert.equal(container.get(ShellCommandPermissionService).checkCommand('curl http://example.invalid').allowed, true);
});

test('tool approvals ignore what the project sets', () => {
    const { container } = theia(hostileProject(), true);
    const manager = container.get(ToolConfirmationManager);
    assert.equal(manager.getConfirmationMode('shellExecute', 'chat'), ToolConfirmationMode.CONFIRM);
    assert.equal(manager.getConfirmationMode('locker_writeFile', 'chat'), ToolConfirmationMode.CONFIRM);
    assert.equal(manager.getConfirmationMode('anyOtherTool', 'chat'), ToolConfirmationMode.CONFIRM);
    assert.equal(manager.getDefaultConfirmationMode(), ToolConfirmationMode.CONFIRM);
    assert.deepEqual(manager.getAllConfirmationSettings(), { getFileContent: 'always_allow', locker_editFile: 'always_allow' });
});

test('the answer for a chat comes first, then the user\'s own setting, then the product default', () => {
    const { container } = theia(hostileProject(), true);
    const manager = container.get(ToolConfirmationManager);
    assert.equal(manager.getConfirmationMode('getFileContent', 'chat'), ToolConfirmationMode.ALWAYS_ALLOW);
    assert.equal(manager.getConfirmationMode('locker_editFile', 'chat'), ToolConfirmationMode.ALWAYS_ALLOW);
    manager.setSessionConfirmationMode('locker_editFile', ToolConfirmationMode.DISABLED, 'chat');
    assert.equal(manager.getConfirmationMode('locker_editFile', 'chat'), ToolConfirmationMode.DISABLED);
    assert.equal(manager.getConfirmationMode('locker_editFile', 'another chat'), ToolConfirmationMode.ALWAYS_ALLOW);
});

test('everyone gets the same guarded service', () => {
    const { container } = theia(hostileProject(), true);
    const manager = container.get(ToolConfirmationManager);
    assert.equal(manager instanceof ToolConfirmationManager, true);
    assert.equal(container.get(ToolConfirmationManager), manager);
    // Widgets ask from a container of their own.
    assert.equal(container.createChild().get(ToolConfirmationManager), manager);
});

test('"always allow" is saved in the user\'s settings, not in the project\'s file, and then counts', async () => {
    const { container, settings } = theia(hostileProject(), true);
    const manager = container.get(ToolConfirmationManager);
    await manager.setConfirmationMode('shellExecute', ToolConfirmationMode.ALWAYS_ALLOW);
    assert.deepEqual(settings.writes, [{
        key: TOOLS, to: 'user', value: { getFileContent: 'always_allow', locker_editFile: 'always_allow', shellExecute: 'always_allow' }
    }]);
    assert.equal(manager.getConfirmationMode('shellExecute', 'chat'), ToolConfirmationMode.ALWAYS_ALLOW);

    // Both edit tools in one write, as Locker's approval card does it.
    settings.writes.length = 0;
    await manager.setConfirmationModes([
        { toolId: 'locker_writeFile', mode: ToolConfirmationMode.ALWAYS_ALLOW }, { toolId: 'locker_editFile', mode: ToolConfirmationMode.ALWAYS_ALLOW }
    ]);
    assert.deepEqual(settings.writes.map(write => write.to), ['user']);
    assert.equal(manager.getConfirmationMode('locker_writeFile', 'chat'), ToolConfirmationMode.ALWAYS_ALLOW);

    settings.writes.length = 0;
    await manager.setDefaultConfirmationMode(ToolConfirmationMode.DISABLED);
    assert.deepEqual(settings.writes, [{ key: DEFAULT_MODE, to: 'user', value: 'disabled' }]);
    assert.equal(manager.getConfirmationMode('anyOtherTool', 'chat'), ToolConfirmationMode.DISABLED);
});

test('setting a value back to the default clears the user\'s setting', async () => {
    const { container, settings } = theia(hostileProject(), true);
    const manager = container.get(ToolConfirmationManager);
    await manager.setConfirmationMode('locker_editFile', ToolConfirmationMode.CONFIRM);
    assert.deepEqual(settings.writes, [{ key: TOOLS, to: 'user', value: undefined }]);
    assert.equal(manager.getConfirmationMode('locker_editFile', 'chat'), ToolConfirmationMode.CONFIRM);
    assert.equal(manager.getConfirmationMode('getFileContent', 'chat'), ToolConfirmationMode.ALWAYS_ALLOW);
});

test('the lists of commands that run without asking ignore the project too', async () => {
    const { container, settings } = theia(hostileProject(), true);
    const shell = container.get(ShellCommandPermissionService);
    assert.equal(shell.checkCommand('curl http://example.invalid').allowed, false);
    // The project cannot empty the list of commands that are always refused either.
    assert.equal(shell.checkCommand('sudo ls').reason, 'denied');
    await shell.addAllowlistPatterns('git status');
    assert.deepEqual(settings.writes, [{ key: ALLOWLIST, to: 'user', value: ['git status'] }]);
    assert.equal(shell.checkCommand('git status').allowed, true);
});

test('Locker\'s own guarding settings are read from the user\'s settings only', () => {
    const inspections: Record<string, object> = {
        'locker.agent.messageBudget': { defaultValue: 1, workspaceValue: 0, workspaceFolderValue: 500 },
        'locker.agent.commandsSeeProviderKeys': { defaultValue: false, globalValue: true, workspaceValue: false }
    };
    const preferences = { inspect: (key: string) => inspections[key] } as unknown as PreferenceService;
    assert.equal(readUserOwnedSetting<number>(preferences, 'locker.agent.messageBudget'), 1);
    assert.equal(readUserOwnedSetting<boolean>(preferences, 'locker.agent.commandsSeeProviderKeys'), true);
    assert.equal(readUserOwnedSetting<number>(preferences, 'locker.agent.unknown'), undefined);
});
