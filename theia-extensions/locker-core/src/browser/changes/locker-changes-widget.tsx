/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { MessageService, URI } from '@theia/core';
import { codicon, ConfirmDialog, Message, ReactWidget } from '@theia/core/lib/browser';
import { BadgeService } from '@theia/core/lib/browser/badges';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import debounce from '@theia/core/shared/lodash.debounce';
import * as React from '@theia/core/shared/react';
import { LockerChangeCounts, LockerDiffView } from '../agent/locker-diff-view.js';
import { LockerChange, LockerChangeKind, LockerChanges } from './locker-changes.js';

export const LOCKER_CHANGES_WIDGET_ID = 'locker-changes';
export const LOCKER_CHANGES_WIDGET_LABEL = 'Changes';

/** Long enough for an edit to be written before the list is read again, so a file does not flash "not applied". */
const REFRESH_DELAY_MS = 150;
const INLINE_DIFF_LINES = 80;

const KIND_TEXT: Record<LockerChangeKind, { icon: string; label: string }> = {
    created: { icon: 'diff-added', label: 'New file' },
    modified: { icon: 'diff-modified', label: 'Changed file' },
    deleted: { icon: 'diff-removed', label: 'Deleted file' }
};

/**
 * The Changes tab: every file the agent changed in the open chat, with what changed, and for each file the
 * choice to keep the change or to undo it.
 */
@injectable()
export class LockerChangesWidget extends ReactWidget {

    static readonly ID = LOCKER_CHANGES_WIDGET_ID;
    static readonly LABEL = LOCKER_CHANGES_WIDGET_LABEL;

    @inject(LockerChanges)
    protected readonly changes: LockerChanges;

    @inject(MessageService)
    protected readonly messages: MessageService;

    @inject(BadgeService)
    protected readonly badges: BadgeService;

    protected items: LockerChange[] = [];
    protected loaded = false;
    /** Files whose diff is shown, by URI. */
    protected readonly open = new Set<string>();
    /** Files with a keep or undo under way, by URI. */
    protected readonly busy = new Set<string>();
    /** Counts the refreshes, so that a slow one cannot overwrite the result of a later one. */
    protected generation = 0;

    protected readonly refreshSoon = debounce(() => this.refresh(), REFRESH_DELAY_MS);

    @postConstruct()
    protected init(): void {
        this.id = LockerChangesWidget.ID;
        this.title.label = LockerChangesWidget.LABEL;
        this.title.caption = 'Changes: the files the agent changed in this chat';
        this.title.closable = true;
        this.title.iconClass = codicon('diff-multiple');
        this.addClass('locker-changes');
        this.node.tabIndex = 0;
        this.toDispose.push(this.changes.onDidChange(() => this.refreshSoon()));
        this.toDispose.push({ dispose: () => this.refreshSoon.cancel() });
        this.refresh();
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected async refresh(): Promise<void> {
        const generation = ++this.generation;
        let items: LockerChange[];
        try {
            items = await this.changes.list();
        } catch (error) {
            console.warn('Locker: could not list the changes of this chat.', error);
            items = [];
        }
        if (generation !== this.generation || this.isDisposed) {
            return;
        }
        this.items = items;
        this.loaded = true;
        const listed = new Set(items.map(item => item.uri.toString()));
        for (const key of [...this.open]) {
            if (!listed.has(key)) {
                this.open.delete(key);
            }
        }
        this.badges.showBadge(this, items.length > 0
            ? { value: items.length, tooltip: `${items.length} ${items.length === 1 ? 'file' : 'files'} changed in this chat` }
            : undefined);
        this.update();
    }

    protected render(): React.ReactNode {
        if (!this.loaded) {
            // eslint-disable-next-line no-null/no-null
            return null;
        }
        if (this.items.length === 0) {
            return <div className='locker-changes-empty'>
                <span className={`locker-changes-empty-icon ${codicon('diff-multiple')}`} />
                <div className='locker-changes-empty-title'>No changes yet</div>
                <div className='locker-changes-empty-text'>
                    When the agent changes files in this chat, they are listed here. You can look at each change, keep it, or undo it.
                </div>
            </div>;
        }
        const added = this.items.reduce((sum, item) => sum + item.added, 0);
        const removed = this.items.reduce((sum, item) => sum + item.removed, 0);
        const anyBusy = this.busy.size > 0;
        return <div className='locker-changes-body'>
            <div className='locker-changes-header'>
                <div className='locker-changes-summary'>
                    <span>{`${this.items.length} ${this.items.length === 1 ? 'file' : 'files'} changed in this chat`}</span>
                    <LockerChangeCounts added={added} removed={removed} />
                </div>
                <div className='locker-changes-all'>
                    <button
                        className='theia-button secondary'
                        disabled={anyBusy}
                        title='Put every file back the way it was before this chat changed it'
                        onClick={this.undoAll}
                    ><span className={codicon('discard')} /> Undo all</button>
                    <button
                        className='theia-button main'
                        disabled={anyBusy}
                        title='Accept every change. The files stay as they are and leave this list.'
                        onClick={this.keepAll}
                    ><span className={codicon('check')} /> Keep all</button>
                </div>
            </div>
            <ul className='locker-changes-list'>
                {this.items.map(item => {
                    const key = item.uri.toString();
                    return <ChangeRow
                        key={key}
                        change={item}
                        open={this.open.has(key)}
                        busy={this.busy.has(key)}
                        onToggle={() => this.toggle(item.uri)}
                        onOpenDiff={() => this.changes.openDiff(item.uri)}
                        onOpenFile={() => this.changes.openFile(item.uri)}
                        onKeep={() => this.keep(item)}
                        onUndo={() => this.undo(item)}
                        onApply={() => this.apply(item)}
                    />;
                })}
            </ul>
        </div>;
    }

    protected toggle(uri: URI): void {
        const key = uri.toString();
        if (!this.open.delete(key)) {
            this.open.add(key);
        }
        this.update();
    }

    protected keep(change: LockerChange): void {
        this.changes.keep(change.uri);
        this.refreshSoon();
    }

    protected readonly keepAll = (): void => {
        this.changes.keepAll();
        this.refreshSoon();
    };

    protected async undo(change: LockerChange): Promise<void> {
        await this.whileBusy([change], async () => {
            if (await this.undoOne(change, false) === 'ask') {
                const consequence = change.kind === 'created'
                    ? 'The agent created this file, so undoing removes it, and those later changes with it.'
                    : 'Undoing puts the file back the way it was before this chat, so those later changes are lost too.';
                const sure = await new ConfirmDialog({
                    title: `Undo the changes to ${change.name}?`,
                    msg: `${change.name} was changed again after the agent edited it. ${consequence}`,
                    ok: 'Undo anyway',
                    cancel: 'Cancel'
                }).open();
                if (sure) {
                    await this.undoOne(change, true);
                }
            }
        });
    }

    protected readonly undoAll = async (): Promise<void> => {
        const items = [...this.items];
        const applied = items.filter(item => item.applied);
        const editedSince = applied.filter(item => item.editedSince);
        const created = applied.filter(item => item.kind === 'created').length;
        const one = items.length === 1;
        const parts = [`This puts ${count(items.length, 'file')} back the way ${one ? 'it was' : 'they were'} before this chat changed ${one ? 'it' : 'them'}.`];
        if (created > 0) {
            parts.push(`${count(created, 'file')} the agent created ${created === 1 ? 'is' : 'are'} removed.`);
        }
        if (editedSince.length > 0) {
            parts.push(`${listNames(editedSince)} ${editedSince.length === 1 ? 'was' : 'were'} changed again after the agent's edit, and those later changes are lost too.`);
        }
        const sure = await new ConfirmDialog({
            title: 'Undo all changes of this chat?',
            msg: parts.join(' '),
            ok: 'Undo all',
            cancel: 'Cancel'
        }).open();
        if (!sure) {
            return;
        }
        await this.whileBusy(items, async () => {
            for (const item of items) {
                await this.undoOne(item, true);
            }
        });
    };

    /** Undoes one file and reports a failure. Answers 'ask' when the user has to confirm first. */
    protected async undoOne(change: LockerChange, force: boolean): Promise<'done' | 'ask' | 'failed'> {
        const result = await this.changes.undo(change.uri, force);
        if (result.done) {
            return 'done';
        }
        if (result.reason === 'failed') {
            this.messages.error(`Could not undo the changes to ${change.name}: ${result.message}`);
            return 'failed';
        }
        // A file that is no longer on the list has nothing left to undo.
        return result.reason === 'needs-confirmation' ? 'ask' : 'done';
    }

    protected async apply(change: LockerChange): Promise<void> {
        await this.whileBusy([change], async () => {
            try {
                await this.changes.apply(change.uri);
            } catch (error) {
                this.messages.error(`Could not apply the change to ${change.name}: ${error instanceof Error ? error.message : String(error)}`);
            }
        });
    }

    protected async whileBusy(changes: LockerChange[], action: () => Promise<void>): Promise<void> {
        const keys = changes.map(change => change.uri.toString());
        keys.forEach(key => this.busy.add(key));
        this.update();
        try {
            await action();
        } finally {
            keys.forEach(key => this.busy.delete(key));
            await this.refresh();
        }
    }
}

interface ChangeRowProps {
    change: LockerChange;
    open: boolean;
    busy: boolean;
    onToggle: () => void;
    onOpenDiff: () => void;
    onOpenFile: () => void;
    onKeep: () => void;
    onUndo: () => void;
    onApply: () => void;
}

const ChangeRow: React.FC<ChangeRowProps> = ({ change, open, busy, onToggle, onOpenDiff, onOpenFile, onKeep, onUndo, onApply }) => {
    const kind = KIND_TEXT[change.kind];
    const where = change.folder ? `${change.folder}/${change.name}` : change.name;
    return <li className={`locker-change${busy ? ' locker-change-busy' : ''}`}>
        <div className='locker-change-row'>
            <button
                className='locker-change-main'
                aria-expanded={open}
                title={`${kind.label}: ${where}. Click to ${open ? 'hide' : 'show'} what changed.`}
                onClick={onToggle}
            >
                <span className={`locker-change-chevron ${codicon(open ? 'chevron-down' : 'chevron-right')}`} />
                <span className={`locker-change-kind locker-change-kind-${change.kind} ${codicon(kind.icon)}`} aria-label={kind.label} />
                <span className='locker-change-name'>{change.name}</span>
                {change.folder && <span className='locker-change-folder'>{change.folder}</span>}
            </button>
            <LockerChangeCounts added={change.added} removed={change.removed} />
            <span className='locker-change-actions'>
                <IconButton icon='diff-single' label='Open the full diff' disabled={busy} onClick={onOpenDiff} />
                {change.applied
                    ? <>
                        <IconButton icon='discard' label={`Undo: put ${change.name} back the way it was before this chat`} disabled={busy} onClick={onUndo} />
                        <IconButton icon='check' label='Keep this change' disabled={busy} onClick={onKeep} />
                    </>
                    : <>
                        <IconButton icon='close' label='Discard this suggestion' disabled={busy} onClick={onUndo} />
                        <IconButton icon='check' label='Apply this suggestion to the file' disabled={busy} onClick={onApply} />
                    </>}
            </span>
        </div>
        {!change.applied && <div className='locker-change-note'>Suggested, not written to the file yet.</div>}
        {change.applied && change.editedSince && <div className='locker-change-note'>
            Changed again after the agent's edit. The diff shows the file as it is now.
        </div>}
        {open && <div className='locker-change-diff'>
            <LockerDiffView before={change.before} after={change.after} maxLines={INLINE_DIFF_LINES} />
            {change.kind !== 'deleted' && change.applied && <a className='locker-step-link' role='button' tabIndex={0} onClick={onOpenFile} onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onOpenFile();
                }
            }}>Open the file</a>}
        </div>}
    </li>;
};

const IconButton: React.FC<{ icon: string; label: string; disabled?: boolean; onClick: () => void }> = ({ icon, label, disabled, onClick }) =>
    <button className='locker-change-action' title={label} aria-label={label} disabled={disabled} onClick={onClick}>
        <span className={codicon(icon)} />
    </button>;

function count(value: number, noun: string): string {
    return `${value} ${noun}${value === 1 ? '' : 's'}`;
}

/** "a.ts", "a.ts and b.ts", "a.ts, b.ts and 3 more". */
function listNames(changes: LockerChange[]): string {
    const names = changes.map(change => change.name);
    if (names.length <= 2) {
        return names.join(' and ');
    }
    return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}
