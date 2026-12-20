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
import { userLevelValue, userSettingsValue, withoutProjectValues } from './user-settings.js';

test('a value from the project is never used', () => {
    assert.equal(userLevelValue({ defaultValue: 1, workspaceValue: 0 }), 1);
    assert.equal(userLevelValue({ defaultValue: false, workspaceFolderValue: true }), false);
    assert.equal(userLevelValue({ defaultValue: 1, globalValue: 5, workspaceValue: 0, workspaceFolderValue: 100 }), 5);
    assert.equal(userLevelValue({ workspaceValue: 'always_allow' }), undefined);
});

test('the user\'s own setting wins over the default, and the command line over both', () => {
    assert.equal(userLevelValue({ defaultValue: 1 }), 1);
    assert.equal(userLevelValue({ defaultValue: 1, globalValue: 0 }), 0);
    assert.equal(userLevelValue({ defaultValue: false, globalValue: true }), true);
    assert.equal(userLevelValue({ defaultValue: 1, globalValue: 2, sessionValue: 3 }), 3);
    assert.equal(userLevelValue(undefined), undefined);
});

test('a project cannot allow a tool by adding to the list of tool permissions', () => {
    const value = userLevelValue<Record<string, string>>({
        defaultValue: { getFileContent: 'always_allow' },
        globalValue: { locker_editFile: 'always_allow' },
        workspaceValue: { shellExecute: 'always_allow' },
        workspaceFolderValue: { locker_writeFile: 'always_allow', getFileContent: 'disabled' }
    });
    assert.deepEqual(value, { getFileContent: 'always_allow', locker_editFile: 'always_allow' });
});

test('lists of named entries are combined, the later place winning', () => {
    const values = {
        defaultValue: { a: 'confirm', b: 'always_allow' },
        globalValue: { b: 'disabled', c: 'confirm' },
        sessionValue: { c: 'always_allow' }
    };
    assert.deepEqual(userLevelValue<Record<string, string>>(values), { a: 'confirm', b: 'disabled', c: 'always_allow' });
    assert.deepEqual(userSettingsValue<Record<string, string>>(values), { a: 'confirm', b: 'disabled', c: 'confirm' });
    // The inputs are left as they were.
    assert.deepEqual(values.defaultValue, { a: 'confirm', b: 'always_allow' });
});

test('names that would reach into the object itself are dropped', () => {
    const fromFile = JSON.parse('{"__proto__": {"shellExecute": "always_allow"}, "ok": "confirm"}');
    const value = userLevelValue<Record<string, string>>({ defaultValue: {}, globalValue: fromFile });
    assert.equal(value?.shellExecute, undefined);
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    assert.deepEqual(value, { ok: 'confirm' });
});

test('the project\'s values can be taken out of a full report', () => {
    const report = { preferenceName: 'x', defaultValue: 1, globalValue: 2, workspaceValue: 3, workspaceFolderValue: 4, sessionValue: undefined, value: 4 };
    assert.deepEqual(withoutProjectValues(report), {
        preferenceName: 'x', defaultValue: 1, globalValue: 2, workspaceValue: undefined, workspaceFolderValue: undefined, sessionValue: undefined, value: 4
    });
    assert.equal(report.workspaceValue, 3);
});
