/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/**
 * Undo puts a file back the way it was before the agent first touched it in a chat. That also throws away
 * what anyone else did to the file since then, so Undo has to know when there is such a change, and ask first.
 */

/**
 * Whether someone other than the agent changed a file between two of the agent's edits: the file is found
 * reading differently from how the agent last left it. `undefined` stands for "no file", and for a last
 * edit that is not known.
 */
export function foundChangedByOthers(lastWritten: string | undefined, foundNow: string | undefined): boolean {
    return lastWritten !== undefined && foundNow !== lastWritten;
}

/** What is known about the agent's change to a file when Undo is asked for. */
export interface UndoFacts {
    /** Someone else was found to have changed the file between two of the agent's edits. Once true, it stays true. */
    editedByOthers: boolean | undefined;
    /** The agent's change was to delete the file. */
    deletes: boolean;
    /** The file's text as it is now, `undefined` when there is no file. */
    current: string | undefined;
    /** The file's text as the agent last left it. */
    written: string;
}

/** Whether undoing would also throw away changes that are not the agent's. */
export function undoLosesOtherChanges(facts: UndoFacts): boolean {
    if (facts.editedByOthers) {
        return true;
    }
    return facts.deletes ? facts.current !== undefined : facts.current !== facts.written;
}
