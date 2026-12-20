/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChatResponseContent, ChatService, ToolCallChatResponseContent } from '@theia/ai-chat/lib/common';
import { ToolConfirmationMode } from '@theia/ai-chat/lib/common/chat-tool-preferences';
import { PendingToolConfirmationTracker } from '@theia/ai-chat/lib/browser/pending-tool-confirmation-tracker';
import { ResponseNode } from '@theia/ai-chat-ui/lib/browser/chat-tree-view';
import {
    ConfirmationScope, createConfirmationHandlers, ToolConfirmationActions, ToolConfirmationKeybindingHints, useToolConfirmationState
} from '@theia/ai-chat-ui/lib/browser/chat-response-renderer/tool-confirmation';
import { ToolCallPartRenderer } from '@theia/ai-chat-ui/lib/browser/chat-response-renderer/toolcall-part-renderer';
import { Spinner } from '@theia/ai-chat-ui/lib/browser/chat-response-renderer/spinner';
import { ToolRequest } from '@theia/ai-core';
import { URI } from '@theia/core';
import { codicon, ContextMenuRenderer, open, OpenerService } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { isEditTool, LOCKER_EDIT_TOOL_IDS, LOCKER_WRITE_FILE_TOOL_ID } from '../../common/edit-plan.js';
import { countChangedLines } from '../../common/line-diff.js';
import { formatToolLabel, ToolLabel } from '../../common/tool-labels.js';
import { toolStepView } from '../../common/tool-step.js';
import { LockerChangeCounts, LockerDiffView } from './locker-diff-view.js';
import { LockerEditPreview, LockerEditRecord, LockerFileEdits } from './locker-file-edits.js';
import { LockerToolLabels } from './locker-tool-labels.js';

/** Above Theia's generic tool renderer (10), below the ones made for a single tool such as the shell (20). */
const PRIORITY = 15;
const APPROVAL_PREVIEW_LINES = 40;

/**
 * Shows the agent's steps the way Locker wants them read: one plain line per step ("Read src/main.ts"),
 * and for edits a card with the diff to approve, then the diff of what was done.
 */
@injectable()
export class LockerToolCallRenderer extends ToolCallPartRenderer {

    @inject(LockerFileEdits)
    protected readonly fileEdits: LockerFileEdits;

    @inject(LockerToolLabels)
    protected readonly labels: LockerToolLabels;

    @inject(ChatService)
    protected readonly chatService: ChatService;

    override canHandle(response: ChatResponseContent): number {
        return ToolCallChatResponseContent.is(response) && this.labels.knows(response.name) ? PRIORITY : -1;
    }

    override render(response: ToolCallChatResponseContent, parentNode: ResponseNode): React.ReactNode {
        const chatId = parentNode.sessionId;
        const toolRequest = response.name ? this.toolInvocationRegistry.getFunction(response.name) : undefined;
        const confirmationMode = response.name ? this.getToolConfirmationSettings(response.name, chatId, toolRequest) : ToolConfirmationMode.DISABLED;
        return <LockerToolCall
            response={response}
            chatId={chatId}
            label={this.labels.describe(response.name, response.arguments)}
            toolRequest={toolRequest}
            confirmationMode={confirmationMode}
            requestCanceled={parentNode.response.isCanceled}
            handlers={this.confirmationHandlers(response, chatId, toolRequest)}
            fileEdits={this.fileEdits}
            contextMenuRenderer={this.contextMenuRenderer}
            openerService={this.openerService}
            pendingTracker={this.pendingToolConfirmationTracker}
            keybindingHints={this.getKeybindingHints()}
            renderResult={() => this.renderResult(response)}
            renderStockConfirmation={() => this.renderConfirmation(response, parentNode)}
            openDiff={uri => this.openDiff(chatId, uri)}
        />;
    }

    /**
     * What Allow and Deny do. An answer that is meant to last (for this chat, or always) covers both edit tools,
     * so that allowing edits for a chat does not ask again just because the agent creates a file next instead
     * of changing one.
     */
    protected confirmationHandlers(response: ToolCallChatResponseContent, chatId: string, toolRequest: ToolRequest | undefined): ConfirmationHandlers {
        if (!isEditTool(response.name)) {
            return createConfirmationHandlers(response.name, response, this.toolConfirmationManager, chatId, toolRequest);
        }
        const remember = (scope: ConfirmationScope, mode: ToolConfirmationMode): void => {
            if (scope === 'session') {
                LOCKER_EDIT_TOOL_IDS.forEach(toolId => this.toolConfirmationManager.setSessionConfirmationMode(toolId, mode, chatId));
            } else if (scope === 'forever') {
                // One write for both tools: two writes in a row would each start from the old setting.
                this.toolConfirmationManager.setConfirmationModes(LOCKER_EDIT_TOOL_IDS.map(toolId => ({
                    toolId, mode, toolRequest: this.toolInvocationRegistry.getFunction(toolId)
                })));
            }
        };
        return {
            handleAllow: scope => {
                remember(scope, ToolConfirmationMode.ALWAYS_ALLOW);
                response.confirm();
            },
            handleDeny: (scope, reason) => {
                remember(scope, ToolConfirmationMode.DISABLED);
                response.deny(reason);
            }
        };
    }

    /** Opens the file's diff against how it was before the agent touched it, or the file when that is no longer known. */
    protected async openDiff(chatId: string, uri: URI): Promise<void> {
        const element = this.chatService.getSession(chatId)?.model.changeSet.getElementByURI(uri);
        if (element?.openChange) {
            await element.openChange();
        } else {
            await open(this.openerService, uri);
        }
    }
}

interface ConfirmationHandlers {
    handleAllow: (scope: ConfirmationScope) => void;
    handleDeny: (scope: ConfirmationScope, reason?: string) => void;
}

interface LockerToolCallProps {
    response: ToolCallChatResponseContent;
    chatId: string;
    label: ToolLabel;
    toolRequest: ToolRequest | undefined;
    confirmationMode: ToolConfirmationMode;
    requestCanceled: boolean;
    handlers: ConfirmationHandlers;
    fileEdits: LockerFileEdits;
    contextMenuRenderer: ContextMenuRenderer;
    openerService: OpenerService;
    pendingTracker: PendingToolConfirmationTracker;
    keybindingHints: ToolConfirmationKeybindingHints;
    renderResult: () => React.ReactNode;
    renderStockConfirmation: () => React.ReactNode;
    openDiff: (uri: URI) => Promise<void>;
}

const LockerToolCall: React.FC<LockerToolCallProps> = props => {
    const { response, label, confirmationMode, requestCanceled } = props;
    // Theia's hook acts on the mode: with "disabled" it denies the call it is given, even one that already ran,
    // which would replace that call's result. A finished call is past asking, so the hook only gets to watch it.
    const { confirmationState, rejectionReason } = useToolConfirmationState(response, response.finished ? ToolConfirmationMode.CONFIRM : confirmationMode);
    const edit = isEditTool(response.name);
    const denial = ToolCallChatResponseContent.isDenialResult(response.result) ? response.result : undefined;
    const view = toolStepView({
        finished: response.finished, denied: !!denial, stopped: wasStopped(response), requestCanceled, approval: confirmationState
    });

    if (view === 'stopped') {
        const reason = reasonText(rejectionReason);
        return <StepLine icon='circle-slash' tone='muted' text={`Stopped: ${lowerFirst(formatToolLabel(label, false))}`} detail={reason} />;
    }
    if (view === 'not-allowed') {
        return <StepLine icon='circle-slash' tone='warning' text={`Not allowed: ${lowerFirst(formatToolLabel(label, false))}`} detail={denial?.reason} />;
    }
    if (view === 'finished') {
        return edit ? <FinishedEdit {...props} /> : <FinishedStep {...props} />;
    }
    if (view === 'approval') {
        return edit ? <EditApproval {...props} /> : <div className='locker-step-approval'>{props.renderStockConfirmation()}</div>;
    }
    return <div className='locker-step locker-step-running'>
        <Spinner /> <span className='locker-step-text'>{formatToolLabel(label, false)}</span>
    </div>;
};

const StepLine: React.FC<{ icon: string; text: string; tone?: 'muted' | 'warning'; detail?: string }> = ({ icon, text, tone, detail }) =>
    <div className={`locker-step${tone ? ` locker-step-${tone}` : ''}`}>
        <span className={`locker-step-icon ${codicon(icon)}`} />
        <span className='locker-step-text'>{text}</span>
        {detail && <span className='locker-step-detail'>{detail}</span>}
    </div>;

/** A finished step that is not an edit: one line, which opens to show what the tool returned. */
const FinishedStep: React.FC<LockerToolCallProps> = ({ response, label, renderResult }) => {
    const error = errorOf(response);
    if (error) {
        return <details className='locker-step locker-step-warning'>
            <summary>
                <span className={`locker-step-icon ${codicon('warning')}`} />
                <span className='locker-step-text'>{`Could not finish: ${lowerFirst(formatToolLabel(label, false))}`}</span>
            </summary>
            <div className='locker-step-result'>{error}</div>
        </details>;
    }
    const outcome = typeof response.result === 'string' ? label.outcome?.(response.result) : undefined;
    return <details className={`locker-step${outcome && !outcome.ok ? ' locker-step-attention' : ''}`}>
        <summary>
            <span className={`locker-step-icon ${codicon(label.icon)}`} />
            <span className='locker-step-text'>{formatToolLabel(label, true)}</span>
            {outcome && <span className={`locker-step-outcome ${outcome.ok ? 'locker-step-outcome-ok' : 'locker-step-outcome-problem'}`}>
                <span className={codicon(outcome.ok ? 'check' : 'warning')} /> {outcome.text}
            </span>}
        </summary>
        <div className='locker-step-result'>{renderResult()}</div>
    </details>;
};

/** A finished edit: "Edited src/a.ts +3 −1", which opens to show the diff. */
const FinishedEdit: React.FC<LockerToolCallProps> = ({ response, label, fileEdits, openDiff }) => {
    const record = fileEdits.getRecord(response.id);
    const resultText = typeof response.result === 'string' ? response.result : '';
    const error = errorOf(response);
    if (error) {
        return <details className='locker-step locker-step-warning'>
            <summary>
                <span className={`locker-step-icon ${codicon('warning')}`} />
                <span className='locker-step-text'>{`Could not ${response.name === LOCKER_WRITE_FILE_TOOL_ID ? 'write' : 'edit'} ${label.target || 'the file'}`}</span>
            </summary>
            <div className='locker-step-result'>{error}</div>
        </details>;
    }
    if (!record && resultText.startsWith('No change')) {
        return <StepLine icon='check' tone='muted' text={`No change needed in ${label.target || 'the file'}`} />;
    }
    const created = record ? record.change === 'create' : resultText.startsWith('Created');
    const counts = record ? { added: record.added, removed: record.removed } : countsFrom(resultText);
    const summary = <>
        <span className={`locker-step-icon ${codicon(created ? 'new-file' : 'edit')}`} />
        <span className='locker-step-text'>{`${created ? 'Created' : 'Edited'} ${label.target || 'a file'}`}</span>
        <LockerChangeCounts added={counts.added} removed={counts.removed} />
    </>;
    if (!record) {
        // The chat was restored after a restart: the diff is no longer in memory, but the Changes tab still has it.
        return <details className='locker-step'>
            <summary>{summary}</summary>
            <div className='locker-step-result'>{resultText}</div>
        </details>;
    }
    return <details className='locker-step locker-step-edit'>
        <summary>
            {summary}
            <OpenDiffLink record={record} openDiff={openDiff} />
        </summary>
        <LockerDiffView before={record.before} after={record.after} />
    </details>;
};

const OpenDiffLink: React.FC<{ record: LockerEditRecord; openDiff: (uri: URI) => Promise<void> }> = ({ record, openDiff }) =>
    <a
        className='locker-step-link'
        role='button'
        tabIndex={0}
        title='Open the full diff of this file'
        onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            openDiff(record.uri);
        }}
        onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                openDiff(record.uri);
            }
        }}
    >diff</a>;

/** The card that asks before an edit is written, with the diff the edit would make. */
const EditApproval: React.FC<LockerToolCallProps> = props => {
    const { response, chatId, label, toolRequest, handlers, fileEdits, contextMenuRenderer, pendingTracker, keybindingHints } = props;
    const [preview, setPreview] = React.useState<LockerEditPreview | undefined>(undefined);
    const [decided, setDecided] = React.useState(false);

    React.useEffect(() => {
        let current = true;
        fileEdits.preview(response.name, response.arguments).then(
            result => current && setPreview(result),
            error => current && setPreview({ ok: false, error: error instanceof Error ? error.message : String(error) })
        );
        return () => {
            current = false;
        };
    }, [fileEdits, response.name, response.arguments]);

    const allow = React.useCallback((scope: ConfirmationScope = 'once') => {
        setDecided(true);
        handlers.handleAllow(scope);
    }, [handlers]);
    const deny = React.useCallback((scope: ConfirmationScope = 'once', reason?: string) => {
        setDecided(true);
        handlers.handleDeny(scope, reason);
    }, [handlers]);

    // Lets the keyboard shortcuts for "approve / deny the latest request" reach this card too.
    React.useEffect(() => {
        if (decided) {
            return;
        }
        const registration = pendingTracker.register({ chatId, response, allow: () => allow('once'), deny: () => deny('once') });
        return () => registration.dispose();
    }, [pendingTracker, chatId, response, allow, deny, decided]);

    if (decided) {
        return <div className='locker-step locker-step-running'>
            <Spinner /> <span className='locker-step-text'>{formatToolLabel(label, false)}</span>
        </div>;
    }
    const creating = !!preview?.ok && preview.change === 'create';
    const counts = preview?.ok ? countChangedLines(preview.before, preview.after) : { added: 0, removed: 0 };
    return <div className='locker-approval' role='group' aria-label='Approve a file change'>
        <div className='locker-approval-header'>
            <span className={`locker-step-icon ${codicon(creating ? 'new-file' : 'edit')}`} />
            <span className='locker-approval-title'>
                {creating ? 'Create ' : 'Change '}
                <code>{label.target || 'a file'}</code>?
            </span>
            <LockerChangeCounts added={counts.added} removed={counts.removed} />
        </div>
        {preview === undefined && <div className='locker-approval-note'>Working out the change…</div>}
        {preview?.ok && preview.change === 'none' && <div className='locker-approval-note'>The file already has this content, so nothing will change.</div>}
        {preview?.ok && preview.change !== 'none' && <LockerDiffView before={preview.before} after={preview.after} maxLines={APPROVAL_PREVIEW_LINES} />}
        {preview && !preview.ok && <div className='locker-approval-note locker-approval-problem'>
            <span className={codicon('warning')} /> This change cannot be made as it is: {preview.error} If you allow it, nothing is written and the agent is told why.
        </div>}
        <ToolConfirmationActions
            toolName={response.name ?? 'edit'}
            toolRequest={toolRequest}
            onAllow={allow}
            onDeny={deny}
            contextMenuRenderer={contextMenuRenderer}
            autoFocus={true}
            keybindingHints={keybindingHints}
        />
    </div>;
};

/**
 * The message of a failed tool call. Tools report failure as a `{"error": "..."}` JSON text; a tool that threw,
 * or that was cut off, has an error object written by the tool runner instead.
 */
function errorOf(response: ToolCallChatResponseContent): string | undefined {
    const result = response.result;
    if (typeof result !== 'string') {
        return ToolCallChatResponseContent.getErrorMessage(result);
    }
    if (!result.startsWith('{')) {
        return undefined;
    }
    try {
        const parsed: unknown = JSON.parse(result);
        if (!!parsed && typeof parsed === 'object' && typeof (parsed as { error?: unknown }).error === 'string') {
            return (parsed as { error: string }).error;
        }
    } catch {
        // Not JSON: an ordinary result.
    }
    return undefined;
}

/** Reads "+3 −1" back out of an edit tool's result text, for chats restored after a restart. */
function countsFrom(resultText: string): { added: number; removed: number } {
    const created = /^Created .* \((\d+) lines?\)\.$/.exec(resultText);
    if (created) {
        return { added: Number(created[1]), removed: 0 };
    }
    const added = /\+(\d+)/.exec(resultText);
    const removed = /\u2212(\d+)/.exec(resultText);
    return { added: added ? Number(added[1]) : 0, removed: removed ? Number(removed[1]) : 0 };
}

/**
 * Whether the call was cut off by Stop before it ran. Known in a chat that was loaded again only from the
 * error the tool runner left behind.
 */
function wasStopped(response: ToolCallChatResponseContent): boolean {
    const message = response.finished && typeof response.result !== 'string' ? ToolCallChatResponseContent.getErrorMessage(response.result) : undefined;
    return !!message && /request cancell?ed/i.test(message);
}

function reasonText(reason: unknown): string | undefined {
    if (!reason) {
        return undefined;
    }
    return reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : undefined;
}

function lowerFirst(text: string): string {
    return text.charAt(0).toLowerCase() + text.slice(1);
}
