/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChangeSetElement, ChatService, ChatSession, MutableChatRequestModel } from '@theia/ai-chat/lib/common';
import { ChangeSetFileElement } from '@theia/ai-chat/lib/browser/change-set-file-element';
import { ChangeSetFileService } from '@theia/ai-chat/lib/browser/change-set-file-service';
import { DisposableCollection, Emitter, Event, URI } from '@theia/core';
import { open, OpenerService } from '@theia/core/lib/browser';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { undoLosesOtherChanges } from '../../common/edit-baseline.js';
import { countChangedLines } from '../../common/line-diff.js';
import { LockerFileBaseline, LockerFileEdits, readCreatedFolders, readEditedByOthers } from '../agent/locker-file-edits.js';

/** What the chat did to a file, compared with how the file was before the chat touched it. */
export type LockerChangeKind = 'created' | 'modified' | 'deleted';

/** One file the agent changed in a chat. */
export interface LockerChange {
    readonly uri: URI;
    readonly name: string;
    /** The folder the file is in, relative to the project. Empty for a file at the top of the project. */
    readonly folder: string;
    readonly kind: LockerChangeKind;
    /** False while the change is only a suggestion that has not been written to the file. */
    readonly applied: boolean;
    /**
     * True when the file holds changes that are not the agent's: it no longer reads the way the agent left it,
     * or the user, or a tool, changed it between two of the agent's edits. Undo would take those changes away too.
     */
    readonly editedSince: boolean;
    /** The file before the chat touched it. Empty for a file the chat created. */
    readonly before: string;
    /** The file as it is now, or as the suggestion would make it. */
    readonly after: string;
    readonly added: number;
    readonly removed: number;
}

/** Why an undo was not done. */
export type LockerUndoResult =
    | { done: true }
    | { done: false; reason: 'needs-confirmation' | 'gone' }
    | { done: false; reason: 'failed'; message: string };

/**
 * The files the agent changed in the chat that is open, and what the user can do about each of them:
 * keep the change, or undo it, which puts the file back the way it was before the chat touched it.
 */
@injectable()
export class LockerChanges {

    @inject(ChatService)
    protected readonly chatService: ChatService;

    @inject(ChangeSetFileService)
    protected readonly files: ChangeSetFileService;

    @inject(FileService)
    protected readonly fileService: FileService;

    @inject(OpenerService)
    protected readonly openerService: OpenerService;

    @inject(LockerFileEdits)
    protected readonly edits: LockerFileEdits;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    /** Fires when the list may have changed: another chat was opened, the agent edited a file, a listed file changed. */
    readonly onDidChange: Event<void> = this.onDidChangeEmitter.event;

    protected session: ChatSession | undefined;
    protected readonly toDisposeOnSession = new DisposableCollection();
    /** The files of the latest list, to tell which file changes matter. */
    protected listed: URI[] = [];

    @postConstruct()
    protected init(): void {
        this.chatService.onSessionEvent(event => {
            if (event.type === 'deleted') {
                this.edits.forgetChat(event.sessionId);
            }
            this.follow(this.chatService.getActiveSession());
        });
        this.fileService.onDidFilesChange(event => {
            if (this.listed.some(uri => event.contains(uri))) {
                this.onDidChangeEmitter.fire();
            }
        });
        this.follow(this.chatService.getActiveSession());
    }

    /** The chat whose changes are listed. */
    get chat(): { id: string; title: string | undefined } | undefined {
        return this.session && { id: this.session.id, title: this.session.title };
    }

    protected follow(session: ChatSession | undefined): void {
        if (session?.id === this.session?.id) {
            return;
        }
        this.toDisposeOnSession.dispose();
        this.session = session;
        if (session) {
            this.toDisposeOnSession.push(session.model.changeSet.onDidChange(() => this.onDidChangeEmitter.fire()));
        }
        this.onDidChangeEmitter.fire();
    }

    /** The changed files of the open chat, sorted like a file tree so that the list does not jump around. */
    async list(): Promise<LockerChange[]> {
        const session = this.session;
        if (!session) {
            this.listed = [];
            return [];
        }
        const elements = session.model.changeSet.getElements();
        this.listed = elements.map(element => element.uri);
        const changes = await Promise.all(elements.map(element => this.describe(session.id, element).catch(error => {
            console.warn(`Locker: could not work out the change to ${element.uri.path.base}.`, error);
            return undefined;
        })));
        return changes
            .filter((change): change is LockerChange => change !== undefined)
            .sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
    }

    protected async describe(chatId: string, element: ChangeSetElement): Promise<LockerChange> {
        const uri = element.uri;
        const origin = await this.originOf(chatId, element);
        const current = await this.files.read(uri);
        const target = element instanceof ChangeSetFileElement ? element.targetState : '';
        const applied = element.state !== 'pending';
        let after: string;
        let editedSince = false;
        let deleted: boolean;
        if (applied) {
            after = current ?? '';
            deleted = current === undefined;
            const written = this.edits.getWrittenContent(chatId, uri) ?? target;
            editedSince = undoLosesOtherChanges({ editedByOthers: origin.editedByOthers, deletes: element.type === 'delete', current, written });
        } else {
            deleted = element.type === 'delete';
            after = deleted ? '' : target;
        }
        const { added, removed } = countChangedLines(origin.content, after);
        return {
            uri,
            name: element.name ?? this.files.getName(uri),
            folder: element.additionalInfo ?? this.files.getAdditionalInfo(uri) ?? '',
            kind: deleted && origin.existed ? 'deleted' : origin.existed ? 'modified' : 'created',
            applied,
            editedSince,
            before: origin.content,
            after,
            added,
            removed
        };
    }

    /** The file from before the chat touched it. */
    protected async originOf(chatId: string, element: ChangeSetElement): Promise<LockerFileBaseline> {
        const baseline = this.edits.getBaseline(chatId, element.uri);
        if (baseline) {
            return baseline;
        }
        // A chat restored after a restart, or a change made by another agent's tools: the saved change knows.
        const original = element instanceof ChangeSetFileElement ? await element.getOriginalContent() : undefined;
        return {
            existed: element.type !== 'add',
            content: original ?? '',
            createdFolders: readCreatedFolders(element.data),
            editedByOthers: readEditedByOthers(element.data)
        };
    }

    /** Opens the file's diff against how it was before the chat touched it. */
    async openDiff(uri: URI): Promise<void> {
        const element = this.session?.model.changeSet.getElementByURI(uri);
        if (element?.openChange) {
            await element.openChange();
        } else {
            await open(this.openerService, uri);
        }
    }

    async openFile(uri: URI): Promise<void> {
        if (await this.fileService.exists(uri)) {
            await open(this.openerService, uri);
        }
    }

    /** Accepts the change to a file: the file stays as it is, and it leaves the list. */
    keep(uri: URI): void {
        const session = this.session;
        if (session) {
            this.drop(session, uri);
        }
    }

    keepAll(): void {
        const session = this.session;
        if (session) {
            session.model.changeSet.getElements().map(element => element.uri).forEach(uri => this.drop(session, uri));
        }
    }

    /**
     * Puts a file back the way it was before the chat touched it: the old text for a changed file, no file for
     * one the chat created. Without `force`, a file that someone else changed after the agent is left alone and
     * the caller is told to ask first, because undoing would throw those later changes away too.
     */
    async undo(uri: URI, force = false): Promise<LockerUndoResult> {
        const session = this.session;
        const element = session?.model.changeSet.getElementByURI(uri);
        if (!session || !element) {
            return { done: false, reason: 'gone' };
        }
        try {
            const change = await this.describe(session.id, element);
            if (change.applied) {
                if (change.editedSince && !force) {
                    return { done: false, reason: 'needs-confirmation' };
                }
                // Undo writes or removes whatever the path leads to now. A link put there since would lead it elsewhere.
                const link = await this.edits.findLink(uri);
                if (link) {
                    throw new Error(`${link.path.base} is a link to another place, so nothing was changed. Put the file back by hand if you need to.`);
                }
                const origin = await this.originOf(session.id, element);
                if (origin.existed) {
                    await this.files.write(uri, origin.content);
                } else {
                    await this.remove(uri);
                    await this.removeEmptyFolders(origin.createdFolders ?? []);
                }
            }
            // A change that was never written has nothing to put back.
            this.drop(session, uri);
            return { done: true };
        } catch (error) {
            return { done: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
        }
    }

    /** Writes a change that is still only a suggestion. */
    async apply(uri: URI): Promise<void> {
        await this.session?.model.changeSet.getElementByURI(uri)?.apply?.();
    }

    /**
     * Removes a file the chat created. It goes to the system's trash, so it can be had back. When that does
     * not work the file stays where it is: Undo never deletes a file for good.
     */
    protected async remove(uri: URI): Promise<void> {
        if (!await this.fileService.exists(uri)) {
            return;
        }
        try {
            await this.fileService.delete(uri, { useTrash: true });
        } catch (error) {
            console.warn(`Locker: could not move ${uri.path.base} to the trash.`, error);
            throw new Error('the file could not be moved to the trash, so it was left where it is. Delete it yourself if you do not want it.');
        }
    }

    /**
     * Takes away the folders that were made for a file the agent created, the deepest first, for as long as
     * they are empty. A folder with anything in it is never touched: removing a folder that is not empty fails.
     */
    protected async removeEmptyFolders(folders: string[]): Promise<void> {
        for (const folder of folders) {
            try {
                const uri = new URI(folder);
                const stat = await this.fileService.resolve(uri);
                if (!stat.isDirectory || (stat.children?.length ?? 0) > 0) {
                    return;
                }
                await this.fileService.delete(uri, { recursive: false });
            } catch {
                return;
            }
        }
    }

    /**
     * Takes a file off the chat's list for good. The list is put together from the changes of every message, and
     * taking the file out of the list as a whole only hides it until the chat is loaded again, so it is taken
     * out of each message's changes instead.
     */
    protected drop(session: ChatSession, uri: URI): void {
        let found = false;
        for (const request of session.model.getRequests()) {
            if (request instanceof MutableChatRequestModel && request.changeSet?.getElementByURI(uri)) {
                request.changeSet.removeElements(uri);
                found = true;
            }
        }
        if (!found) {
            session.model.changeSet.removeElements(uri);
        }
        this.edits.forgetBaseline(session.id, uri);
    }
}
