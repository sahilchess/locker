/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { PROVIDER_KEY_VARIABLES, environmentWithoutProviderKeys, withoutProviderKeys } from './provider-env.js';

/** Runs a command the way Theia's shell tool does: through the system shell, with the given environment. */
function run(command: string, env: Record<string, string>): { status: number | null; stdout: string } {
    const result = spawnSync(command, [], { shell: true, env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout };
}

const posix = process.platform !== 'win32';

test('every listed name is a plain environment variable name', () => {
    for (const name of PROVIDER_KEY_VARIABLES) {
        assert.match(name, /^[A-Z][A-Z0-9_]*$/);
    }
    assert.equal(new Set(PROVIDER_KEY_VARIABLES).size, PROVIDER_KEY_VARIABLES.length);
});

test('the command is kept as written after the unset line', () => {
    const wrapped = withoutProviderKeys('cd app && npm test');
    assert.ok(wrapped.startsWith('unset ANTHROPIC_API_KEY '));
    assert.ok(wrapped.endsWith('\ncd app && npm test'));
});

test('a command cannot read the provider keys, but still sees everything else', { skip: !posix }, () => {
    const env = { ANTHROPIC_API_KEY: 'test-anthropic', OPENROUTER_API_KEY: 'test-openrouter', OPENAI_API_KEY: 'test-openai', MY_OWN_SETTING: 'kept' };
    const plain = run('echo "$ANTHROPIC_API_KEY|$OPENROUTER_API_KEY|$OPENAI_API_KEY|$MY_OWN_SETTING"', env);
    assert.equal(plain.stdout.trim(), 'test-anthropic|test-openrouter|test-openai|kept');
    const guarded = run(withoutProviderKeys('echo "$ANTHROPIC_API_KEY|$OPENROUTER_API_KEY|$OPENAI_API_KEY|$MY_OWN_SETTING"'), env);
    assert.equal(guarded.stdout.trim(), '|||kept');
    assert.equal(guarded.status, 0);
});

test('child processes of the command do not get the keys either', { skip: !posix }, () => {
    const guarded = run(withoutProviderKeys('env'), { ANTHROPIC_API_KEY: 'test-anthropic', GEMINI_API_KEY: 'test-gemini', MY_OWN_SETTING: 'kept' });
    assert.doesNotMatch(guarded.stdout, /test-anthropic|test-gemini/);
    assert.match(guarded.stdout, /MY_OWN_SETTING=kept/);
});

test('it works when none of the keys are set, and keeps the exit code of the command', { skip: !posix }, () => {
    assert.equal(run(withoutProviderKeys('exit 3'), {}).status, 3);
    assert.equal(run(withoutProviderKeys('true'), {}).status, 0);
    assert.equal(run(withoutProviderKeys('false && echo no'), {}).status, 1);
});

test('multi-line commands and here-documents still work', { skip: !posix }, () => {
    const guarded = run(withoutProviderKeys('cat <<END\nline one\nline two\nEND\necho done'), {});
    assert.equal(guarded.stdout, 'line one\nline two\ndone\n');
});

test('a copied environment has no provider keys, whatever their case, and keeps the rest', () => {
    const env = { ANTHROPIC_API_KEY: 'test-anthropic', openai_api_key: 'test-openai', PATH: '/usr/bin', EMPTY: '', MISSING: undefined };
    const copy = environmentWithoutProviderKeys(env);
    assert.deepEqual(copy, { PATH: '/usr/bin', EMPTY: '', MISSING: undefined });
    assert.equal(env.ANTHROPIC_API_KEY, 'test-anthropic', 'the original is not changed');
});
