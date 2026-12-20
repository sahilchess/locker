/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChangeSet, ChatToolContext, FileReadTracker } from '@theia/ai-chat/lib/common';
import { ChangeSetFileElement, ChangeSetFileElementFactory } from '@theia/ai-chat/lib/browser/change-set-file-element';
import { ChangeSetFileService } from '@theia/ai-chat/lib/browser/change-set-file-service';
import { WorkspaceFunctionScope } from '@theia/ai-ide/lib/browser/workspace-functions';
import { URI } from '@theia/core';
import { ContentReplacerV2Impl } from '@theia/core/lib/common/content-replacer-v2-impl';
import { inject, injectable, optional } from '@theia/core/shared/inversify';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import {
    EditPlan, LOCKER_EDIT_FILE_TOOL_ID, LOCKER_WRITE_FILE_TOOL_ID, parseEditFileArguments, parseWriteFileArguments, planEdit, planWrite
} from '../../common/edit-plan.js';
import { countChangedLines, formatChangeCounts, splitLines } from '../../common/line-diff.js';

/** What a call to one of the edit tools would do, worked out without doing it. */
export type LockerEditPreview =
    | { ok: true; path: string; uri: URI; change: 'create' | 'modify' | 'none'; before: string; after: string }
    | { ok: false; path?: string; error: string };

/** What an edit did. Kept in memory so the chat can show the diff of a finished step. */
export interface LockerEditRecord {
    path: string;
    uri: URI;
    change: 'create' | 'modify';
    before: string;
    after: string;
    added: number;
    removed: number;
}

/** The state of a file before the agent first touched it in a chat: what "Undo" in the Changes tab goes back to. */
export interface LockerFileBaseline {
    /** False when the agent created the file. */
    existed: boolean;
    content: string;
    /** The folders that had to be made for a file the agent created, the deepest first. Undo takes them away again if they are empty. */
    createdFolders?: string[];
}

/** Where a saved change keeps `createdFolders`, so that it is still known after a restart. */
export const CREATED_FOLDERS_DATA_KEY = 'lockerCreatedFolders';
const MAX_CREATED_FOLDERS = 32;

/** A baseline plus what Locker needs to tell whether the file was changed by someone else afterwards. */
interface TrackedBaseline extends LockerFileBaseline {
    editedAt: number;
    /** The file's text right after the agent's latest edit, as it was saved (formatting on save included). */
    written?: string;
}

export const LOCKER_CHANGES_TITLE = 'Changes in this chat';

/** How long a change the agent just added may be missing from the chat's change list before it counts as removed. */
const CHANGE_LIST_SETTLE_MS = 1000;
const MAX_RECORDS = 200;

/**
 * The file editing behind Locker's two edit tools.
 *
 * Every edit goes through the chat's change set, like Theia's own edit tools, so open editors, undo and
 * format-on-save keep working. On top of that this keeps, per chat and file, the text from before the agent's
 * first edit. Theia would remember only the text from before the latest edit, which makes "undo what the
 * agent did to this file" impossible after the second edit.
 */
@injectable()
export class LockerFileEdits {

    @inject(WorkspaceFunctionScope)
    protected readonly scope: WorkspaceFunctionScope;

    @inject(ChangeSetFileService)
    protected readonly files: ChangeSetFileService;

    @inject(ChangeSetFileElementFactory)
    protected readonly createElement: ChangeSetFileElementFactory;

    @inject(FileService)
    protected readonly fileService: FileService;

    @inject(FileReadTracker) @optional()
    protected readonly fileReadTracker: FileReadTracker | undefined;

    protected readonly replacer = new ContentReplacerV2Impl();
    /** Chat id -> file URI -> baseline. */
    protected readonly baselines = new Map<string, Map<string, TrackedBaseline>>();
    /** Tool call id -> what it did. */
    protected readonly records = new Map<string, LockerEditRecord>();
    /** File URI -> the edit running on it, so two calls on one file take turns. */
    protected readonly running = new Map<string, Promise<unknown>>();

    /** Works out what the call would change. Used for the approval card; nothing is written. */
    async preview(toolName: string | undefined, argString: string | undefined): Promise<LockerEditPreview> {
        const parsed = toolName === LOCKER_WRITE_FILE_TOOL_ID ? parseWriteFileArguments(argString)
            : toolName === LOCKER_EDIT_FILE_TOOL_ID ? parseEditFileArguments(argString)
                : { ok: false as const, error: `${toolName} is not an edit tool.` };
        if (!parsed.ok) {
            return parsed;
        }
        const path = parsed.value.path;
        let uri: URI;
        try {
            uri = await this.scope.resolveAccessiblePath(path);
        } catch (error) {
            return { ok: false, path, error: messageOf(error) };
        }
        const existing = await this.files.read(uri);
        const plan: EditPlan = 'content' in parsed.value
            ? planWrite(existing, parsed.value)
            : planEdit(existing, parsed.value, this.replacer);
        return plan.ok
            ? { ok: true, path, uri, change: plan.change, before: plan.before, after: plan.after }
            : { ok: false, path, error: plan.error };
    }

    /** Runs an edit tool call. The returned text is what the model reads as the tool's result. */
    async run(toolName: string, argString: string, ctx: ChatToolContext): Promise<string> {
        if (ctx.cancellationToken?.isCancellationRequested) {
            return failure('Stopped by the user.');
        }
        // Resolve the file first so that calls on the same file can be queued behind each other.
        const first = await this.preview(toolName, argString);
        if (!first.ok) {
            return failure(first.error);
        }
        const key = first.uri.toString();
        const turn = (this.running.get(key) ?? Promise.resolve()).then(() => this.apply(toolName, argString, ctx), () => this.apply(toolName, argString, ctx));
        const settled = turn.catch(() => undefined);
        this.running.set(key, settled);
        try {
            return await turn;
        } catch (error) {
            return failure(messageOf(error));
        } finally {
            if (this.running.get(key) === settled) {
                this.running.delete(key);
            }
        }
    }

    protected async apply(toolName: string, argString: string, ctx: ChatToolContext): Promise<string> {
        const preview = await this.preview(toolName, argString);
        if (!preview.ok) {
            return failure(preview.error);
        }
        if (ctx.cancellationToken?.isCancellationRequested) {
            return failure('Stopped by the user.');
        }
        const { path, uri, change, before, after } = preview;
        const chatId = ctx.request.session.id;
        if (change !== 'create' && await this.fileReadTracker?.isStale(chatId, uri)) {
            return failure(`${path} changed since you last read it. Read it again before you change it, so that nothing is lost.`);
        }
        if (change === 'none') {
            return `No change was needed: ${path} already has this content.`;
        }
        const changeSet = ctx.request.session.changeSet;
        const baseline = await this.baselineFor(chatId, uri, changeSet, change === 'create' ? undefined : before);
        const element = this.createElement({
            uri,
            type: baseline.existed ? 'modify' : 'add',
            state: 'pending',
            targetState: after,
            originalState: baseline.content,
            data: baseline.createdFolders?.length ? { [CREATED_FOLDERS_DATA_KEY]: baseline.createdFolders } : undefined,
            requestId: ctx.request.id,
            chatSessionId: chatId
        });
        changeSet.setTitle(LOCKER_CHANGES_TITLE);
        changeSet.addElements(element);
        this.touch(chatId, uri);
        try {
            await element.apply();
        } catch (error) {
            await this.settleAfterFailure(chatId, uri, changeSet, baseline, ctx.request.id);
            return failure(`Could not write ${path}: ${messageOf(error)}`);
        }
        this.touch(chatId, uri, await this.files.read(uri) ?? after);
        const { added, removed } = countChangedLines(before, after);
        if (ctx.toolCallId) {
            this.remember(ctx.toolCallId, { path, uri, change, before, after, added, removed });
        }
        if (change === 'create') {
            const lines = splitLines(after).length;
            return `Created ${path} (${lines} ${lines === 1 ? 'line' : 'lines'}).`;
        }
        const counts = formatChangeCounts(added, removed);
        return counts ? `Edited ${path} (${counts} lines).` : `Edited ${path}.`;
    }

    /** What a finished tool call did, if it ran in this window. Gone after a restart. */
    getRecord(toolCallId: string | undefined): LockerEditRecord | undefined {
        return toolCallId ? this.records.get(toolCallId) : undefined;
    }

    /** The file's state from before the agent first edited it in this chat, when known. */
    getBaseline(chatId: string, uri: URI): LockerFileBaseline | undefined {
        const known = this.baselines.get(chatId)?.get(uri.toString());
        return known && { existed: known.existed, content: known.content, createdFolders: known.createdFolders };
    }

    /**
     * The file's text as the agent last saved it in this chat, when known. If the file reads differently now,
     * someone else changed it since.
     */
    getWrittenContent(chatId: string, uri: URI): string | undefined {
        return this.baselines.get(chatId)?.get(uri.toString())?.written;
    }

    /** Called when the user keeps or undoes the agent's changes to a file: the next edit starts a new baseline. */
    forgetBaseline(chatId: string, uri: URI): void {
        this.baselines.get(chatId)?.delete(uri.toString());
    }

    forgetChat(chatId: string): void {
        this.baselines.delete(chatId);
    }

    protected async baselineFor(chatId: string, uri: URI, changeSet: ChangeSet, existing: string | undefined): Promise<LockerFileBaseline> {
        const key = uri.toString();
        const listed = changeSet.getElementByURI(uri);
        const known = this.baselines.get(chatId)?.get(key);
        if (known) {
            // The chat's change list catches up a moment after an edit. Past that, a missing entry means the
            // user removed the change by other means, and the next edit starts over from the file as it is now.
            if (listed || Date.now() - known.editedAt < CHANGE_LIST_SETTLE_MS) {
                return known;
            }
        }
        let baseline: LockerFileBaseline;
        if (listed instanceof ChangeSetFileElement) {
            // A chat that was restored after a restart: the saved change still knows the original text.
            const original = await listed.getOriginalContent();
            baseline = listed.type === 'add'
                ? { existed: false, content: '', createdFolders: readCreatedFolders(listed.data) }
                : { existed: true, content: original ?? '' };
        } else {
            baseline = existing === undefined
                ? { existed: false, content: '', createdFolders: await this.missingFolders(uri) }
                : { existed: true, content: existing };
        }
        let chat = this.baselines.get(chatId);
        if (!chat) {
            chat = new Map();
            this.baselines.set(chatId, chat);
        }
        chat.set(key, { ...baseline, editedAt: Date.now() });
        return baseline;
    }

    /** The folders above a new file that do not exist yet, the deepest first. */
    protected async missingFolders(uri: URI): Promise<string[]> {
        const folders: string[] = [];
        try {
            let folder = uri.parent;
            while (folders.length < MAX_CREATED_FOLDERS && !folder.path.isRoot && !await this.fileService.exists(folder)) {
                folders.push(folder.toString());
                folder = folder.parent;
            }
        } catch (error) {
            console.warn('Locker: could not tell which folders are new.', error);
        }
        return folders;
    }

    protected touch(chatId: string, uri: URI, written?: string): void {
        const known = this.baselines.get(chatId)?.get(uri.toString());
        if (known) {
            known.editedAt = Date.now();
            if (written !== undefined) {
                known.written = written;
            }
        }
    }

    /**
     * A write that failed leaves an entry in the chat's change list that claims more than what happened.
     * Make the list say what is true: no entry if the file is as it was before the chat, otherwise an entry
     * for the file as it is now.
     */
    protected async settleAfterFailure(chatId: string, uri: URI, changeSet: ChangeSet, baseline: LockerFileBaseline, requestId: string): Promise<void> {
        try {
            const current = await this.files.read(uri);
            const untouched = baseline.existed ? current === baseline.content : current === undefined;
            if (untouched) {
                changeSet.removeElements(uri);
                this.forgetBaseline(chatId, uri);
                return;
            }
            changeSet.addElements(this.createElement({
                uri,
                type: baseline.existed ? (current === undefined ? 'delete' : 'modify') : 'add',
                state: 'applied',
                targetState: current ?? '',
                originalState: baseline.content,
                requestId,
                chatSessionId: chatId
            }));
            this.touch(chatId, uri, current ?? '');
        } catch (error) {
            console.warn('Locker: could not tidy the change list after a failed write.', error);
        }
    }

    protected remember(toolCallId: string, record: LockerEditRecord): void {
        this.records.set(toolCallId, record);
        if (this.records.size > MAX_RECORDS) {
            const oldest = this.records.keys().next();
            if (!oldest.done) {
                this.records.delete(oldest.value);
            }
        }
    }
}

/** Reads `createdFolders` back from the data of a saved change. */
export function readCreatedFolders(data: { [key: string]: unknown } | undefined): string[] | undefined {
    const value = data?.[CREATED_FOLDERS_DATA_KEY];
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, MAX_CREATED_FOLDERS) : undefined;
}

/** Theia recognises a tool failure by this shape, which is what lets it notice an agent repeating a failing call. */
function failure(message: string): string {
    return JSON.stringify({ error: message });
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
