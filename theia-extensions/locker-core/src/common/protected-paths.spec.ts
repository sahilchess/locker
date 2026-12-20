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
import { protectedFolderIn, protectedFolderMessage } from './protected-paths.js';

test('settings and Git folders are protected', () => {
    assert.equal(protectedFolderIn('.vscode/settings.json'), '.vscode');
    assert.equal(protectedFolderIn('.theia/settings.json'), '.theia');
    assert.equal(protectedFolderIn('.locker/settings.json'), '.locker');
    assert.equal(protectedFolderIn('.git/hooks/pre-commit'), '.git');
    assert.equal(protectedFolderIn('.vscode/tasks.json'), '.vscode');
});

test('ordinary project files are not protected', () => {
    assert.equal(protectedFolderIn('src/main.ts'), undefined);
    assert.equal(protectedFolderIn('.gitignore'), undefined);
    assert.equal(protectedFolderIn('.github/workflows/ci.yml'), undefined);
    assert.equal(protectedFolderIn('docs/vscode/settings.json'), undefined);
    assert.equal(protectedFolderIn('.gitlab-ci.yml'), undefined);
    assert.equal(protectedFolderIn(''), undefined);
});

test('the same folders are protected deeper in the project', () => {
    assert.equal(protectedFolderIn('packages/app/.vscode/settings.json'), '.vscode');
    assert.equal(protectedFolderIn('vendor/lib/.git/config'), '.git');
});

test('a file or folder that only has the name is protected too', () => {
    assert.equal(protectedFolderIn('.git'), '.git');
    assert.equal(protectedFolderIn('sub/.vscode'), '.vscode');
});

test('other spellings of the same folder do not get around it', () => {
    assert.equal(protectedFolderIn('.VSCode/settings.json'), '.vscode');
    assert.equal(protectedFolderIn('.GIT/config'), '.git');
    assert.equal(protectedFolderIn('.vscode\\settings.json'), '.vscode');
    assert.equal(protectedFolderIn('./.vscode//settings.json'), '.vscode');
    assert.equal(protectedFolderIn('src/../.theia/settings.json'), '.theia');
    assert.equal(protectedFolderIn('.git./config'), '.git');
    assert.equal(protectedFolderIn('.vscode /settings.json'), '.vscode');
});

test('a path that only passes through a protected folder and leaves it again is fine', () => {
    assert.equal(protectedFolderIn('.vscode/../src/main.ts'), undefined);
});

test('the message names the file and the folder, and says what to do', () => {
    const settings = protectedFolderMessage('app/.vscode/settings.json', '.vscode');
    assert.match(settings, /app\/\.vscode\/settings\.json/);
    assert.match(settings, /settings/);
    assert.match(settings, /ask the user/);
    assert.match(protectedFolderMessage('app/.git/config', '.git'), /Git's own data/);
});
