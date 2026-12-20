// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as common from '../../src/common/index.js';
import type { BiomeTool } from '../../src/common/index.js';

test('src/common/index exports the whole library', () => {
    const functions = [
        'detectBiomes', 'isBiomeId', 'matchesDetectPattern', 'parseBiomeManifest', 'parseBiomeManifestJson', 'parseProjectOverride',
        'parseProjectOverrideJson', 'showValue'
    ];
    const constants = ['BIOME_LIMITS', 'BIOME_MANIFEST_FILE', 'DEFAULT_AGENT_PROMPT_FILE', 'DEFAULT_BIOME_ICON', 'GENERAL_BIOME_ID', 'PROJECT_OVERRIDE_PATH'];
    const exported = common as Record<string, unknown>;
    for (const name of functions) {
        assert.equal(typeof exported[name], 'function', name);
    }
    for (const name of constants) {
        assert.notEqual(exported[name], undefined, name);
    }
    // The tool type from biome-tool.ts comes through the same door.
    const tool: Pick<BiomeTool, 'name' | 'readOnly'> = { name: 'demo_info', readOnly: true };
    assert.equal(tool.name, 'demo_info');
});

test('the constants say what the files are called', () => {
    // Never `biome.json`: that name belongs to the JavaScript tool Biome.
    assert.equal(common.BIOME_MANIFEST_FILE, 'manifest.json');
    assert.equal(common.PROJECT_OVERRIDE_PATH, '.locker/locker-biome.json');
    assert.equal(common.GENERAL_BIOME_ID, 'general');
    assert.equal(common.DEFAULT_BIOME_ICON, 'codicon-globe');
    assert.equal(common.DEFAULT_AGENT_PROMPT_FILE, 'agent.md');
    assert.deepEqual(common.BIOME_LIMITS, {
        idMaxLength: 32,
        nameMaxLength: 40,
        taglineMaxLength: 140,
        iconMaxLength: 64,
        themeIdMaxLength: 48,
        maxDetectPatterns: 16,
        detectPatternMaxLength: 120,
        maxExtensions: 32,
        extensionIdMaxLength: 128,
        promptFileNameMaxLength: 64,
        maxTools: 32,
        toolNameMaxLength: 64,
        maxStarterPrompts: 6,
        starterPromptMaxLength: 200,
        maxActions: 8,
        actionLabelMaxLength: 40,
        commandMaxLength: 300,
        confirmMaxLength: 300,
        promptAppendMaxLength: 4000,
        maxFileLength: 65536,
        maxPromptBytes: 65536
    });
});
