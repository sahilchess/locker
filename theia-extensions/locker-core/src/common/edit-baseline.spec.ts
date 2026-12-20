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
import { foundChangedByOthers, undoLosesOtherChanges } from './edit-baseline.js';

/** Plays the bookkeeping of one file through a series of agent edits, the way the edit tools keep it. */
class TrackedFile {
    editedByOthers = false;
    written: string | undefined;

    /** The agent edits the file: it finds `found` and leaves `leaves`. */
    agentEdits(found: string | undefined, leaves: string): void {
        this.editedByOthers = this.editedByOthers || foundChangedByOthers(this.written, found);
        this.written = leaves;
    }

    undoHasToAsk(current: string | undefined): boolean {
        return undoLosesOtherChanges({ editedByOthers: this.editedByOthers, deletes: false, current, written: this.written ?? '' });
    }
}

test('undo does not have to ask when only the agent changed the file', () => {
    const file = new TrackedFile();
    file.agentEdits('B0', 'A1');
    assert.equal(file.undoHasToAsk('A1'), false);
    file.agentEdits('A1', 'A2');
    file.agentEdits('A2', 'A3');
    assert.equal(file.undoHasToAsk('A3'), false);
});

test('undo asks when the file was changed after the agent\'s last edit', () => {
    const file = new TrackedFile();
    file.agentEdits('B0', 'A1');
    assert.equal(file.undoHasToAsk('U2'), true);
    assert.equal(file.undoHasToAsk(undefined), true);
});

test('undo asks when the user changed the file between two of the agent\'s edits', () => {
    // B0 -> A1 by the agent, A1 -> U2 by hand, U2 -> A3 by the agent. The file now reads as the agent left
    // it, but going back to B0 would throw the user's U2 away.
    const file = new TrackedFile();
    file.agentEdits('B0', 'A1');
    file.agentEdits('U2', 'A3');
    assert.equal(file.undoHasToAsk('A3'), true);
});

test('once seen, the other change is not forgotten by later edits', () => {
    const file = new TrackedFile();
    file.agentEdits('B0', 'A1');
    file.agentEdits('U2', 'A3');
    file.agentEdits('A3', 'A4');
    file.agentEdits('A4', 'A5');
    assert.equal(file.undoHasToAsk('A5'), true);
});

test('a file the agent created and the user then added to is covered too', () => {
    const file = new TrackedFile();
    file.agentEdits(undefined, 'A1');
    file.agentEdits('A1 plus the user\'s lines', 'A2');
    assert.equal(file.undoHasToAsk('A2'), true);
});

test('the first edit in a chat has nothing to compare with', () => {
    assert.equal(foundChangedByOthers(undefined, 'anything'), false);
    assert.equal(foundChangedByOthers(undefined, undefined), false);
    assert.equal(foundChangedByOthers('A1', 'A1'), false);
    assert.equal(foundChangedByOthers('A1', undefined), true);
    assert.equal(foundChangedByOthers('', undefined), true);
});

test('undoing a deletion asks when the file is back', () => {
    assert.equal(undoLosesOtherChanges({ editedByOthers: false, deletes: true, current: undefined, written: '' }), false);
    assert.equal(undoLosesOtherChanges({ editedByOthers: false, deletes: true, current: 'new', written: '' }), true);
    assert.equal(undoLosesOtherChanges({ editedByOthers: true, deletes: true, current: undefined, written: '' }), true);
});
