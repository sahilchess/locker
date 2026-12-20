/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/** How a step of the agent is shown in the chat. */
export type ToolStepView = 'not-allowed' | 'stopped' | 'finished' | 'approval' | 'running';

/** What is known about a tool call when it is drawn. */
export interface ToolStepFacts {
    /** The call has a result. */
    finished: boolean;
    /** That result says the call was not allowed, by the user or by a setting. */
    denied: boolean;
    /** That result says Stop cut the call off before it ran. */
    stopped: boolean;
    /** The message the call belongs to was cancelled. */
    requestCanceled: boolean;
    /** Where the question "may the agent do this?" stands, as Theia's confirmation state. */
    approval: 'pending' | 'waiting' | 'allowed' | 'denied' | 'rejected';
}

/**
 * Picks how to show a step. A finished call is shown by its result alone. The approval state follows the
 * settings as they are now, and those change after the fact ("always allow", "deny for this chat"), which
 * must not turn an edit that was made into one that was refused, or the other way round.
 */
export function toolStepView(step: ToolStepFacts): ToolStepView {
    if (step.finished && step.denied) {
        return 'not-allowed';
    }
    if (step.approval === 'rejected' || step.stopped || (step.requestCanceled && !step.finished)) {
        return 'stopped';
    }
    if (step.finished) {
        return 'finished';
    }
    if (step.approval === 'denied') {
        return 'not-allowed';
    }
    return step.approval === 'waiting' ? 'approval' : 'running';
}
