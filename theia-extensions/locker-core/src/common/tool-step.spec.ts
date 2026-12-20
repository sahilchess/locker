/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolStepFacts, toolStepView } from './tool-step.js';

const step = (facts: Partial<ToolStepFacts>): ToolStepFacts => ({ finished: false, denied: false, stopped: false, requestCanceled: false, approval: 'pending', ...facts });

test('a call that is under way is running, or waiting for an answer', () => {
    assert.equal(toolStepView(step({})), 'running');
    assert.equal(toolStepView(step({ approval: 'allowed' })), 'running');
    assert.equal(toolStepView(step({ approval: 'waiting' })), 'approval');
});

test('a finished call is shown as finished', () => {
    assert.equal(toolStepView(step({ finished: true, approval: 'allowed' })), 'finished');
    assert.equal(toolStepView(step({ finished: true })), 'finished');
});

test('a call the user declined is shown as not allowed', () => {
    assert.equal(toolStepView(step({ finished: true, denied: true, approval: 'denied' })), 'not-allowed');
    assert.equal(toolStepView(step({ approval: 'denied' })), 'not-allowed');
});

test('denying edits later does not turn an edit that was made into a refused one', () => {
    // "Deny for this chat" makes the approval state of every edit in the chat `denied`.
    assert.equal(toolStepView(step({ finished: true, approval: 'denied' })), 'finished');
});

test('allowing edits later does not turn a refused edit into one that was made', () => {
    // "Always allow" makes the approval state of every edit `allowed`.
    assert.equal(toolStepView(step({ finished: true, denied: true, approval: 'allowed' })), 'not-allowed');
});

test('a call that was cut off is shown as stopped', () => {
    assert.equal(toolStepView(step({ approval: 'rejected' })), 'stopped');
    assert.equal(toolStepView(step({ requestCanceled: true, approval: 'waiting' })), 'stopped');
    assert.equal(toolStepView(step({ finished: true, stopped: true })), 'stopped');
    assert.equal(toolStepView(step({ finished: true, approval: 'rejected' })), 'stopped');
});

test('cancelling the message afterwards leaves finished calls as they were', () => {
    assert.equal(toolStepView(step({ finished: true, requestCanceled: true, approval: 'allowed' })), 'finished');
    assert.equal(toolStepView(step({ finished: true, denied: true, requestCanceled: true })), 'not-allowed');
});
