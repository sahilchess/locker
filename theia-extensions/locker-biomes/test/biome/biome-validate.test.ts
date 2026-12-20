// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BIOME_LIMITS, BiomeManifest } from '../../src/common/biome-manifest.js';
import { isBiomeId, parseBiomeManifest, parseBiomeManifestJson, parseProjectOverride, parseProjectOverrideJson, showValue } from '../../src/common/biome-validate.js';
import { assertPrintable, expectErrors, expectOk, FULL_MANIFEST_PARSED, fullManifest, minimalManifest } from './helpers.js';

// JSON has null and the lint rules ban the literal, so this is where the tests get theirs.
const NULL: unknown = JSON.parse('null');

const ID_RULE = 'must start with a lowercase letter and use only lowercase letters, digits and dashes (up to 32 characters)';
const ICON_RULE = 'is not an icon name. Use a codicon like "codicon-rocket" (lowercase letters, digits and dashes)';
const THEME_RULE = 'is not a theme id. Use lowercase letters, digits and single dashes, like "pit-lane"';
const EXTENSION_RULE = 'is not an extension id. Use the Open VSX form publisher.name, like "redhat.java" (letters, digits and dashes)';
const PROMPT_RULE = 'must be the name of a .md file in the biome folder, like "agent.md" (letters, digits, dots, dashes and underscores, no folders)';
const TOOL_RULE = 'is not a tool name. Use lowercase letters, digits and underscores, starting with a letter, like "frc_project_info" (up to 64 characters)';
const ONE_LINE = 'must be a single line with no control characters';
const ACTION_EXAMPLE = '{ "id": "build", "label": "Build", "command": "make" }';
const CONTROL_SAMPLES = ['a\nb', 'a\r\nb', 'a\tb', 'a\u0000b', 'a\u001b[31mb', 'a\u007fb', 'a\u0085b', 'a\u2028b', 'a\u2029b', 'a\u202eb', 'a\u2066b', 'ab\n'];
const NOT_TEXT = [5, true, NULL, ['x'], { text: 'x' }];

type Build = (value: unknown) => unknown;

function errorsOf(manifest: unknown): string[] {
    return expectErrors(parseBiomeManifest(manifest));
}

/** The parsed manifest. Fails on any error or warning. */
function valueOf(manifest: unknown): BiomeManifest {
    const { value, warnings } = expectOk(parseBiomeManifest(manifest));
    assert.deepEqual(warnings, [], JSON.stringify(manifest));
    return value;
}

/** Every value has to be refused with exactly one error, which starts with `prefix` and is fit to show. */
function assertRejected(build: Build, values: unknown[], prefix: string): void {
    for (const value of values) {
        const errors = errorsOf(build(value));
        assert.equal(errors.length, 1, `${JSON.stringify(value)} -> ${errors.join(' | ')}`);
        assert.ok(errors[0].startsWith(prefix), `${JSON.stringify(value)} -> ${errors[0]}`);
        assertPrintable(errors[0]);
    }
}

/** A full manifest with one top-level field replaced. */
function top(field: string): Build {
    return value => fullManifest({ [field]: value });
}

/** A full manifest with one field of `agent` replaced. */
function agentWith(field: string): Build {
    return value => fullManifest({ agent: { prompt: 'agent.md', tools: ['demo_info'], starterPrompts: ['Explain this project'], [field]: value } });
}

/** A full manifest whose only action is a shell action with one field replaced. */
function shellWith(field: string): Build {
    return value => fullManifest({ actions: [{ id: 'build', label: 'Build', command: 'make', [field]: value }] });
}

function withActions(...actions: unknown[]): Record<string, unknown> {
    return fullManifest({ actions });
}

function repeat(count: number, make: (index: number) => unknown): unknown[] {
    return Array.from({ length: count }, (_, index) => make(index));
}

test('accepts a minimal manifest and fills in the rest', () => {
    const value = valueOf({ id: 'mini', name: 'Mini', color: '#abc' });
    assert.deepEqual(value, {
        id: 'mini', name: 'Mini', tagline: '', icon: 'codicon-globe', color: '#aabbcc', detect: [], extensions: [],
        agent: { prompt: 'agent.md', tools: [], starterPrompts: [] }, actions: []
    });
    assert.equal('defaultTheme' in value, false);
});

test('keeps every value of a complete manifest and adds the kind of each action', () => {
    const value = valueOf(fullManifest());
    assert.deepEqual(value, FULL_MANIFEST_PARSED);
    assert.deepEqual(Object.keys(value), ['id', 'name', 'tagline', 'icon', 'color', 'defaultTheme', 'detect', 'extensions', 'agent', 'actions']);
    assert.deepEqual(Object.keys(value.agent), ['prompt', 'tools', 'starterPrompts']);
    assert.deepEqual(Object.keys(value.actions[0]), ['kind', 'id', 'label', 'icon', 'command', 'windowsCommand', 'useWpilibJdk', 'confirm']);
    assert.deepEqual(Object.keys(value.actions[1]), ['kind', 'id', 'label', 'godot']);
});

test('parsing a parsed manifest changes nothing and warns about nothing', () => {
    const once = valueOf(fullManifest());
    assert.deepEqual(valueOf(once), once);
    const minimal = valueOf(minimalManifest());
    assert.deepEqual(valueOf(minimal), minimal);
});

test('never changes its input and never hands back a part of it', () => {
    const freeze = (part: unknown): unknown => {
        if (typeof part === 'object' && part) {
            Object.values(part).forEach(freeze);
            Object.freeze(part);
        }
        return part;
    };
    const input = fullManifest();
    const copy = structuredClone(input);
    const value = valueOf(freeze(input));
    assert.deepEqual(input, copy);
    assert.deepEqual(value, FULL_MANIFEST_PARSED);
    // The result is the caller's to change.
    value.detect.push('added');
    value.agent.tools.push('added');
    value.actions[0].label = 'Changed';
    assert.deepEqual(input, copy);
});

test('rejects anything that is not an object', () => {
    const expected: Array<[unknown, string]> = [
        [undefined, 'undefined'], [NULL, 'null'], ['frc', '"frc"'], [5, '5'], [true, 'true'], [[], 'a list'], [[fullManifest()], 'a list']
    ];
    for (const [input, shown] of expected) {
        assert.deepEqual(parseBiomeManifest(input), {
            ok: false,
            errors: [`Biome manifest must be a JSON object like { "id": "my-biome", "name": "My Biome", "color": "#7c5cff" }, not ${shown}`]
        });
    }
});

test('id: a lowercase letter, then lowercase letters, digits and dashes, 32 at most', () => {
    for (const id of ['a', 'frc', 'godot-4', 'my-biome', 'a-', 'a--b', 'x9', 'a' + 'b'.repeat(31)]) {
        assert.equal(valueOf(fullManifest({ id })).id, id);
    }
    assert.deepEqual(errorsOf(fullManifest({ id: undefined })), ['id: missing. Give the biome a short lowercase id, like "godot"']);
    assert.deepEqual(errorsOf(fullManifest({ id: 'Frc' })), [`id: "Frc" ${ID_RULE}`]);
    assert.deepEqual(errorsOf(fullManifest({ id: 42 })), [`id: 42 ${ID_RULE}`]);
    assertRejected(top('id'), [
        '', 'FRC', '1st', '9', '-frc', 'my_biome', 'my biome', 'frc.', 'frc/x', '../frc', 'frc\n', ' frc', 'frc ', 'ünï', 'a' + 'b'.repeat(32),
        true, NULL, ['frc'], { id: 'frc' }
    ], 'id: ');
});

test('isBiomeId agrees with the id rule', () => {
    for (const id of ['a', 'frc', 'general', 'my-biome-2', 'a' + 'b'.repeat(31)]) {
        assert.equal(isBiomeId(id), true, id);
    }
    for (const id of ['', 'Frc', '1st', '-a', 'a_b', 'a b', 'a/b', '..', 'frc\n', 'a' + 'b'.repeat(32), 5, NULL, undefined, ['frc']]) {
        assert.equal(isBiomeId(id), false, JSON.stringify(id));
    }
});

test('name: 1 to 40 characters on one line, trimmed', () => {
    assert.equal(valueOf(fullManifest({ name: 'A' })).name, 'A');
    assert.equal(valueOf(fullManifest({ name: 'x'.repeat(40) })).name, 'x'.repeat(40));
    assert.equal(valueOf(fullManifest({ name: '  Padded Name  ' })).name, 'Padded Name');
    assert.equal(valueOf(fullManifest({ name: 'Ünï cødé 東京' })).name, 'Ünï cødé 東京');
    // An emoji is two UTF-16 units but one character.
    assert.equal(valueOf(fullManifest({ name: '🤖'.repeat(40) })).name, '🤖'.repeat(40));

    assert.deepEqual(errorsOf(fullManifest({ name: undefined })), ['name: missing. Give the biome a name, like "Godot"']);
    assert.deepEqual(errorsOf(fullManifest({ name: '' })), ['name: is empty. Give the biome a name, like "Godot"']);
    assert.deepEqual(errorsOf(fullManifest({ name: '   ' })), ['name: is empty. Give the biome a name, like "Godot"']);
    assert.deepEqual(errorsOf(fullManifest({ name: 'x'.repeat(41) })), ['name: is 41 characters long, the limit is 40']);
    assert.deepEqual(errorsOf(fullManifest({ name: '🤖'.repeat(41) })), ['name: is 41 characters long, the limit is 40']);
    assert.deepEqual(errorsOf(fullManifest({ name: 42 })), ['name: 42 is not text']);
    assert.deepEqual(errorsOf(fullManifest({ name: NULL })), ['name: null is not text']);
    assert.deepEqual(errorsOf(fullManifest({ name: ['Demo'] })), ['name: a list is not text']);
    assert.deepEqual(errorsOf(fullManifest({ name: { en: 'Demo' } })), ['name: an object is not text']);
    assertRejected(top('name'), CONTROL_SAMPLES, `name: ${ONE_LINE}`);
});

test('tagline: optional, 140 characters at most on one line', () => {
    assert.equal(valueOf(fullManifest({ tagline: undefined })).tagline, '');
    assert.equal(valueOf(fullManifest({ tagline: '' })).tagline, '');
    assert.equal(valueOf(fullManifest({ tagline: '   ' })).tagline, '');
    assert.equal(valueOf(fullManifest({ tagline: '  Games with Godot ' })).tagline, 'Games with Godot');
    assert.equal(valueOf(fullManifest({ tagline: 'x'.repeat(140) })).tagline, 'x'.repeat(140));

    assert.deepEqual(errorsOf(fullManifest({ tagline: 'x'.repeat(141) })), ['tagline: is 141 characters long, the limit is 140']);
    assert.deepEqual(errorsOf(fullManifest({ tagline: 5 })), ['tagline: 5 is not text']);
    assertRejected(top('tagline'), CONTROL_SAMPLES, `tagline: ${ONE_LINE}`);
    assertRejected(top('tagline'), NOT_TEXT, 'tagline: ');
});

test('icon: a codicon class, codicon-globe when left out', () => {
    assert.equal(valueOf(fullManifest({ icon: undefined })).icon, 'codicon-globe');
    for (const icon of ['codicon-game', 'codicon-circuit-board', 'codicon-debug-alt-2', 'codicon-3d', 'codicon-' + 'a'.repeat(56)]) {
        assert.equal(valueOf(fullManifest({ icon })).icon, icon);
    }
    assert.deepEqual(errorsOf(fullManifest({ icon: 'game' })), [`icon: "game" ${ICON_RULE}`]);
    assertRejected(top('icon'), [
        '', 'codicon', 'codicon-', 'Codicon-game', 'codicon-Game', 'codicon-game ', ' codicon-game', 'codicon-game extra', 'codicon-game\n',
        'codicon-game;color:red', 'codicon-game"onload="x', 'codicon_game', 'codicon-ga.me', 'codicon-ga/me', 'fa-rocket', '$(rocket)', 'codicon-gäme',
        'codicon-' + 'a'.repeat(57), 7, true, NULL, ['codicon-game']
    ], 'icon: ');
});

test('color: #rgb or #rrggbb, normalised to lowercase #rrggbb', () => {
    assert.equal(valueOf(fullManifest({ color: '#336699' })).color, '#336699');
    assert.equal(valueOf(fullManifest({ color: '#ABCDEF' })).color, '#abcdef');
    assert.equal(valueOf(fullManifest({ color: '#abc' })).color, '#aabbcc');
    assert.equal(valueOf(fullManifest({ color: '#F0A' })).color, '#ff00aa');
    assert.equal(valueOf(fullManifest({ color: '#000' })).color, '#000000');

    assert.deepEqual(errorsOf(fullManifest({ color: undefined })), ['color: missing. Use a hex color like #7c5cff']);
    assert.deepEqual(errorsOf(fullManifest({ color: 'red' })), ['color: "red" is not a hex color like #7c5cff']);
    // No alpha here, unlike in a theme.
    assert.deepEqual(errorsOf(fullManifest({ color: '#33669980' })), ['color: "#33669980" is not a hex color like #7c5cff']);
    assertRejected(top('color'), [
        '', '336699', '#', '#1', '#12', '#1234', '#12345', '#1234567', '#123456789', '#gggggg', '#ggg', ' #fff', '#fff ', '#fff\n', 'rgb(1, 2, 3)',
        'transparent', '#fff;background:url(x)', 'var(--accent)', 0x336699, true, NULL, ['#fff'], { hex: '#fff' }
    ], 'color: ');
});

test('defaultTheme: optional theme id', () => {
    assert.equal('defaultTheme' in valueOf(fullManifest({ defaultTheme: undefined })), false);
    for (const defaultTheme of ['paper', 'pit-lane', 'midnight-lab', 'pixel-grove', 'theme2', '2048', 'a-b-c', 'a'.repeat(48)]) {
        assert.equal(valueOf(fullManifest({ defaultTheme })).defaultTheme, defaultTheme);
    }
    assert.deepEqual(errorsOf(fullManifest({ defaultTheme: 'Pit Lane' })), [`defaultTheme: "Pit Lane" ${THEME_RULE}`]);
    assertRejected(top('defaultTheme'), [
        '', 'Pit-Lane', 'pit_lane', '-pit', 'pit-', 'pit--lane', 'pit lane', 'pit/lane', '../pit', 'pit.lane', 'pit-lane\n', 'a'.repeat(49),
        3, true, NULL, ['paper']
    ], 'defaultTheme: ');
});

test('detect: up to 16 relative patterns from a small set of characters', () => {
    assert.deepEqual(valueOf(fullManifest({ detect: undefined })).detect, []);
    assert.deepEqual(valueOf(fullManifest({ detect: [] })).detect, []);
    const good = [
        'project.godot', '*/project.godot', '**/project.godot', '.wpilib/wpilib_preferences.json', '*/.wpilib/wpilib_preferences.json',
        'src/**/Robot.java', '*.sln', 'file?.txt', 'A-b_c.D/e', '...', 'a..b', '..a/b..', '.hidden', '**', '*', 'x'.repeat(120)
    ];
    assert.equal(good.length, BIOME_LIMITS.maxDetectPatterns);
    assert.deepEqual(valueOf(fullManifest({ detect: good })).detect, good);

    const one = (pattern: unknown): string[] => errorsOf(fullManifest({ detect: [pattern] }));
    assert.deepEqual(one(''), ['detect[0]: is empty. Write a file name or a pattern, like "project.godot"']);
    assert.deepEqual(one(5), ['detect[0]: 5 is not text']);
    assert.deepEqual(one('x'.repeat(121)), [`detect[0]: "${'x'.repeat(40)}"... is 121 characters long, the limit is 120`]);
    assert.deepEqual(one('src\\main'), ['detect[0]: "src\\\\main" uses a backslash. Write / between folder names']);
    assert.deepEqual(one('my file.txt'), ['detect[0]: "my file.txt" may only use letters, digits and . _ - * ? /']);
    assert.deepEqual(one('/etc/passwd'), ['detect[0]: "/etc/passwd" must be relative to the project folder, so it cannot start with /']);
    assert.deepEqual(one('../secret'), ['detect[0]: "../secret" must stay inside the project folder, so it cannot use . or .. as a folder name']);
    assert.deepEqual(one('a//b'), ['detect[0]: "a//b" has an empty folder name: remove the doubled or trailing /']);

    const each = (patterns: unknown[], problem: string): void => {
        for (const pattern of patterns) {
            const errors = one(pattern);
            assert.equal(errors.length, 1, `${JSON.stringify(pattern)} -> ${errors.join(' | ')}`);
            assert.ok(errors[0].startsWith('detect[0]: ') && errors[0].endsWith(problem), `${JSON.stringify(pattern)} -> ${errors[0]}`);
            assertPrintable(errors[0]);
        }
    };
    each(['a\\b', '\\', '..\\x', 'C:\\Users'], 'uses a backslash. Write / between folder names');
    each(['a b', 'a[bc]', '{a,b}', '!x', '~/x', 'C:/x', 'a|b', 'a+b', 'a(b)', 'a$', 'a,b', "a'b", 'a"b', 'ünï', 'a\nb', 'a\u0000b', 'a\u202eb', ' a', 'a '],
        'may only use letters, digits and . _ - * ? /');
    each(['/', '/a', '//a', '/a/b', '/*'], 'must be relative to the project folder, so it cannot start with /');
    each(['..', '../a', 'a/..', 'a/../b', '*/../b', '.', './a', 'a/.', 'a/./b'], 'must stay inside the project folder, so it cannot use . or .. as a folder name');
    each(['a/', 'a//b', 'a/b/', '**/', 'a///b'], 'has an empty folder name: remove the doubled or trailing /');
    each([true, NULL, ['a'], { glob: 'a' }], 'is not text');

    assert.deepEqual(errorsOf(fullManifest({ detect: 'project.godot' })), ['detect: "project.godot" must be a list, like ["project.godot"]']);
    assert.deepEqual(errorsOf(fullManifest({ detect: { glob: 'x' } })), ['detect: an object must be a list, like ["project.godot"]']);
    assert.deepEqual(errorsOf(fullManifest({ detect: repeat(17, index => `file${index}.txt`) })), ['detect: has 17 entries, the limit is 16']);
    // A list that is too long is still checked, but only up to the limit, so the number of messages stays small.
    assert.deepEqual(errorsOf(fullManifest({ detect: repeat(5000, () => '/bad') })).length, 17);

    const { value, warnings } = expectOk(parseBiomeManifest(fullManifest({ detect: ['a.txt', 'b.txt', 'a.txt'] })));
    assert.deepEqual(value.detect, ['a.txt', 'b.txt']);
    assert.deepEqual(warnings, ['detect[2]: "a.txt" is listed twice, ignored']);
});

test('extensions: up to 32 Open VSX ids, in lowercase', () => {
    assert.deepEqual(valueOf(fullManifest({ extensions: undefined })).extensions, []);
    const good = ['redhat.java', 'vscjava.vscode-java-debug', 'geequlim.godot-tools', '2gua.rainbow-brackets', 'k--kato.intellij-idea-keybindings', 'a.b'];
    assert.deepEqual(valueOf(fullManifest({ extensions: good })).extensions, good);
    assert.deepEqual(valueOf(fullManifest({ extensions: ['MS-Python.Python', 'DavidAnson.vscode-markdownlint'] })).extensions,
        ['ms-python.python', 'davidanson.vscode-markdownlint']);
    assert.equal(valueOf(fullManifest({ extensions: repeat(32, index => `acme.tool-${index}`) })).extensions.length, 32);

    assert.deepEqual(errorsOf(fullManifest({ extensions: ['java'] })), [`extensions[0]: "java" ${EXTENSION_RULE}`]);
    // The first draft of the format had objects here.
    assert.deepEqual(errorsOf(fullManifest({ extensions: [{ vsix: 'wpilib.vsix', optional: true }] })), [`extensions[0]: an object ${EXTENSION_RULE}`]);
    assertRejected(entry => fullManifest({ extensions: [entry] }), [
        '', 'redhat.', '.java', 'redhat..java', 'red hat.java', 'redhat.java.extra', 'redhat/java', 'redhat.java@1.2.3', '-redhat.java', 'redhat.-java',
        'redhat.java_tools', 'redhat_inc.java', 'https://open-vsx.org/extension/redhat/java', 'redhat.java\n', ' redhat.java', 'rédhat.java',
        'a'.repeat(64) + '.' + 'b'.repeat(64), 5, true, NULL, ['redhat.java']
    ], 'extensions[0]: ');
    assert.deepEqual(errorsOf(fullManifest({ extensions: 'redhat.java' })), ['extensions: "redhat.java" must be a list, like ["redhat.java"]']);
    assert.deepEqual(errorsOf(fullManifest({ extensions: repeat(33, index => `acme.tool-${index}`) })), ['extensions: has 33 entries, the limit is 32']);

    const { value, warnings } = expectOk(parseBiomeManifest(fullManifest({ extensions: ['redhat.java', 'acme.tools', 'RedHat.Java'] })));
    assert.deepEqual(value.extensions, ['redhat.java', 'acme.tools']);
    assert.deepEqual(warnings, ['extensions[2]: "redhat.java" is listed twice, ignored']);
});

test('agent: optional section', () => {
    const defaults = { prompt: 'agent.md', tools: [], starterPrompts: [] };
    assert.deepEqual(valueOf(fullManifest({ agent: undefined })).agent, defaults);
    assert.deepEqual(valueOf(fullManifest({ agent: {} })).agent, defaults);
    assert.deepEqual(errorsOf(fullManifest({ agent: 'agent.md' })), ['agent: "agent.md" must be an object, like { "prompt": "agent.md" }']);
    assert.deepEqual(errorsOf(fullManifest({ agent: ['agent.md'] })), ['agent: a list must be an object, like { "prompt": "agent.md" }']);
    assert.deepEqual(errorsOf(fullManifest({ agent: NULL })), ['agent: null must be an object, like { "prompt": "agent.md" }']);
});

test('agent.prompt: a plain .md file name, agent.md when left out', () => {
    assert.equal(valueOf(agentWith('prompt')(undefined)).agent.prompt, 'agent.md');
    for (const prompt of ['agent.md', 'AGENT.MD', 'Agent.Md', 'my-agent_v2.md', 'agent.prompt.md', 'a.md', '9.md', 'x'.repeat(61) + '.md']) {
        assert.equal(valueOf(agentWith('prompt')(prompt)).agent.prompt, prompt);
    }
    assert.deepEqual(errorsOf(agentWith('prompt')('agent.txt')), [`agent.prompt: "agent.txt" ${PROMPT_RULE}`]);
    assert.deepEqual(errorsOf(agentWith('prompt')('../agent.md')), [`agent.prompt: "../agent.md" ${PROMPT_RULE}`]);
    assertRejected(agentWith('prompt'), [
        '', 'agent', 'md', '.md', 'agent.md.txt', 'agent.markdown', '.hidden.md', '..md', '../../etc/passwd.md', 'sub/agent.md', 'sub\\agent.md', '/etc/agent.md',
        '/agent.md', 'C:agent.md', 'C:\\agent.md', 'agent.md/', 'agent .md', 'agent.md ', ' agent.md', 'agent.md\n', 'agent\u0000.md', 'ägent.md', '~agent.md',
        'agent.md:stream', 'x'.repeat(62) + '.md', 5, true, NULL, ['agent.md']
    ], 'agent.prompt: ');
});

test('agent.tools: up to 32 tool names, duplicates dropped with a warning', () => {
    assert.deepEqual(valueOf(agentWith('tools')(undefined)).agent.tools, []);
    const good = ['frc_project_info', 'a', 'tool2', 'a_', 'godot_api', 'a' + '_'.repeat(63), 'z9_9'];
    assert.deepEqual(valueOf(agentWith('tools')(good)).agent.tools, good);
    assert.equal(valueOf(agentWith('tools')(repeat(32, index => `tool_${index}`))).agent.tools.length, 32);

    // The first draft of the format used dots, which some model providers refuse in a tool name.
    assert.deepEqual(errorsOf(agentWith('tools')(['frc.project_info'])), [`agent.tools[0]: "frc.project_info" ${TOOL_RULE}`]);
    assertRejected(entry => agentWith('tools')([entry]), [
        '', 'Frc_info', 'frcInfo', 'frc_Info', 'frc-info', '1tool', '_tool', 'tool name', 'tool\n', ' tool', 'tööl', 'a'.repeat(65), 5, true, NULL, ['tool']
    ], 'agent.tools[0]: ');
    assert.deepEqual(errorsOf(agentWith('tools')('frc_project_info')), ['agent.tools: "frc_project_info" must be a list, like ["frc_project_info"]']);
    assert.deepEqual(errorsOf(agentWith('tools')(repeat(33, index => `tool_${index}`))), ['agent.tools: has 33 entries, the limit is 32']);

    const { value, warnings } = expectOk(parseBiomeManifest(agentWith('tools')(['demo_info', 'demo_build', 'demo_info', 'demo_build'])));
    assert.deepEqual(value.agent.tools, ['demo_info', 'demo_build']);
    assert.deepEqual(warnings, ['agent.tools[2]: "demo_info" is listed twice, ignored', 'agent.tools[3]: "demo_build" is listed twice, ignored']);
});

test('agent.starterPrompts: up to 6 prompts of 1 to 200 characters', () => {
    assert.deepEqual(valueOf(agentWith('starterPrompts')(undefined)).agent.starterPrompts, []);
    const good = ['x', 'Why won\'t my robot code build?', '  Add a pause menu  ', 'x'.repeat(200), 'Erkläre das Projekt 🙂', 'Use "quotes" & <tags>'];
    assert.equal(good.length, BIOME_LIMITS.maxStarterPrompts);
    assert.deepEqual(valueOf(agentWith('starterPrompts')(good)).agent.starterPrompts, good.map(prompt => prompt.trim()));

    const one = (prompt: unknown): string[] => errorsOf(agentWith('starterPrompts')([prompt]));
    assert.deepEqual(one(''), ['agent.starterPrompts[0]: is empty. Write some text or remove it']);
    assert.deepEqual(one('   '), ['agent.starterPrompts[0]: is empty. Write some text or remove it']);
    assert.deepEqual(one('x'.repeat(201)), ['agent.starterPrompts[0]: is 201 characters long, the limit is 200']);
    assert.deepEqual(one(5), ['agent.starterPrompts[0]: 5 is not text']);
    assertRejected(entry => agentWith('starterPrompts')([entry]), CONTROL_SAMPLES, `agent.starterPrompts[0]: ${ONE_LINE}`);
    assertRejected(entry => agentWith('starterPrompts')([entry]), NOT_TEXT, 'agent.starterPrompts[0]: ');
    assert.deepEqual(errorsOf(agentWith('starterPrompts')('Explain this')), ['agent.starterPrompts: "Explain this" must be a list, like ["Explain this project"]']);
    assert.deepEqual(errorsOf(agentWith('starterPrompts')(repeat(7, index => `Prompt ${index}`))), ['agent.starterPrompts: has 7 entries, the limit is 6']);

    const { value, warnings } = expectOk(parseBiomeManifest(agentWith('starterPrompts')(['Add tests', 'Add tests '])));
    assert.deepEqual(value.agent.starterPrompts, ['Add tests']);
    assert.deepEqual(warnings, ['agent.starterPrompts[1]: "Add tests" is listed twice, ignored']);
});

test('actions: up to 8 objects', () => {
    assert.deepEqual(valueOf(fullManifest({ actions: undefined })).actions, []);
    assert.deepEqual(valueOf(fullManifest({ actions: [] })).actions, []);
    const eight = repeat(8, index => ({ id: `a${index}`, label: `Action ${index}`, command: 'make' }));
    assert.equal(valueOf(withActions(...eight)).actions.length, BIOME_LIMITS.maxActions);

    assert.deepEqual(errorsOf(fullManifest({ actions: { id: 'build' } })), [`actions: an object must be a list, like [${ACTION_EXAMPLE}]`]);
    assert.deepEqual(errorsOf(fullManifest({ actions: 'make' })), [`actions: "make" must be a list, like [${ACTION_EXAMPLE}]`]);
    assert.deepEqual(errorsOf(withActions(...eight, { id: 'a8', label: 'One too many', command: 'make' })), ['actions: has 9 entries, the limit is 8']);
    assert.deepEqual(errorsOf(withActions('build')), [`actions[0]: "build" must be an object, like ${ACTION_EXAMPLE}`]);
    assert.deepEqual(errorsOf(withActions(['build'])), [`actions[0]: a list must be an object, like ${ACTION_EXAMPLE}`]);
    assert.deepEqual(errorsOf(withActions(NULL)), [`actions[0]: null must be an object, like ${ACTION_EXAMPLE}`]);
});

test('an action is a shell action or a Godot action, never both and never neither', () => {
    assert.deepEqual(valueOf(withActions({ id: 'build', label: 'Build', command: 'make' })).actions, [{ kind: 'shell', id: 'build', label: 'Build', command: 'make' }]);
    assert.deepEqual(valueOf(withActions({ id: 'run', label: 'Run', godot: 'run' })).actions, [{ kind: 'godot', id: 'run', label: 'Run', godot: 'run' }]);
    assert.deepEqual(valueOf(withActions({ id: 'edit', label: 'Edit', godot: 'editor' })).actions, [{ kind: 'godot', id: 'edit', label: 'Edit', godot: 'editor' }]);

    assert.deepEqual(errorsOf(withActions({ id: 'x', label: 'X', command: 'make', godot: 'run' })), ['actions[0]: has both "command" and "godot". Use only one of them']);
    assert.deepEqual(errorsOf(withActions({ id: 'x', label: 'X' })), ['actions[0]: needs "command" (a command line to run) or "godot" ("run" or "editor")']);
    assert.deepEqual(errorsOf(withActions({ id: 'x', label: 'X', windowsCommand: 'make.exe', useWpilibJdk: true })),
        ['actions[0]: needs "command" (a command line to run) or "godot" ("run" or "editor")']);
    // The second action is reported even though the first is fine.
    assert.deepEqual(errorsOf(withActions({ id: 'ok', label: 'OK', command: 'make' }, { id: 'x', label: 'X' })),
        ['actions[1]: needs "command" (a command line to run) or "godot" ("run" or "editor")']);

    assert.deepEqual(errorsOf(withActions({ id: 'x', label: 'X', godot: 'play' })), ['actions[0].godot: "play" must be "run" or "editor"']);
    assertRejected(value => withActions({ id: 'x', label: 'X', godot: value }), ['', 'Run', 'RUN', 'run ', 'export', true, 1, NULL, ['run']], 'actions[0].godot: ');
});

test('what only a shell action can have is ignored with a warning on a Godot action', () => {
    const { value, warnings } = expectOk(parseBiomeManifest(withActions({ id: 'run', label: 'Run', godot: 'run', windowsCommand: 'godot.exe', useWpilibJdk: 'yes' })));
    assert.deepEqual(value.actions, [{ kind: 'godot', id: 'run', label: 'Run', godot: 'run' }]);
    assert.deepEqual(warnings, [
        'actions[0].windowsCommand: only used together with "command", ignored',
        'actions[0].useWpilibJdk: only used together with "command", ignored'
    ]);
});

test('kind is worked out, and a written kind has to agree with it', () => {
    assert.deepEqual(valueOf(withActions({ kind: 'shell', id: 'build', label: 'Build', command: 'make' })).actions[0].kind, 'shell');
    assert.deepEqual(valueOf(withActions({ kind: 'godot', id: 'run', label: 'Run', godot: 'run' })).actions[0].kind, 'godot');
    const fix = 'Remove "kind": it is worked out from the rest of the action';
    assert.deepEqual(errorsOf(withActions({ kind: 'godot', id: 'build', label: 'Build', command: 'make' })),
        [`actions[0].kind: "godot" does not fit an action with "command". ${fix}`]);
    assert.deepEqual(errorsOf(withActions({ kind: 'shell', id: 'run', label: 'Run', godot: 'run' })),
        [`actions[0].kind: "shell" does not fit an action with "godot". ${fix}`]);
    assert.deepEqual(errorsOf(withActions({ kind: 5, id: 'build', label: 'Build', command: 'make' })),
        [`actions[0].kind: 5 does not fit an action with "command". ${fix}`]);
});

test('action id: same rule as a biome id, and unique within the biome', () => {
    for (const id of ['a', 'build', 'run-2', 'a' + 'b'.repeat(31)]) {
        assert.equal(valueOf(shellWith('id')(id)).actions[0].id, id);
    }
    assert.deepEqual(errorsOf(shellWith('id')(undefined)), ['actions[0].id: missing. Give the action a short lowercase id, like "build"']);
    assert.deepEqual(errorsOf(shellWith('id')('Build')), [`actions[0].id: "Build" ${ID_RULE}`]);
    assertRejected(shellWith('id'), ['', '1', '-a', 'a_b', 'a b', 'a.b', 'a/b', 'a\n', 'a' + 'b'.repeat(32), 5, true, NULL, ['a']], 'actions[0].id: ');

    const build = { id: 'build', label: 'Build', command: 'make' };
    assert.deepEqual(errorsOf(withActions(build, { id: 'run', label: 'Run', godot: 'run' }, { ...build, label: 'Again' }, { ...build, label: 'And again' })), [
        'actions[2].id: "build" is already used by actions[0]. Every action needs its own id',
        'actions[3].id: "build" is already used by actions[0]. Every action needs its own id'
    ]);
    // The message points at the action that had the id first, wherever that one is in the list.
    const run = { id: 'run', label: 'Run', godot: 'run' };
    assert.deepEqual(errorsOf(withActions(build, run, { ...run, label: 'Run again' })),
        ['actions[2].id: "run" is already used by actions[1]. Every action needs its own id']);
});

test('action label: 1 to 40 characters on one line', () => {
    assert.equal(valueOf(shellWith('label')('B')).actions[0].label, 'B');
    assert.equal(valueOf(shellWith('label')('  Deploy to robot ')).actions[0].label, 'Deploy to robot');
    assert.equal(valueOf(shellWith('label')('x'.repeat(40))).actions[0].label, 'x'.repeat(40));

    const hint = 'This is the text on the button, like "Build"';
    assert.deepEqual(errorsOf(shellWith('label')(undefined)), [`actions[0].label: missing. ${hint}`]);
    assert.deepEqual(errorsOf(shellWith('label')('')), [`actions[0].label: is empty. ${hint}`]);
    assert.deepEqual(errorsOf(shellWith('label')('x'.repeat(41))), ['actions[0].label: is 41 characters long, the limit is 40']);
    assertRejected(shellWith('label'), CONTROL_SAMPLES, `actions[0].label: ${ONE_LINE}`);
    assertRejected(shellWith('label'), NOT_TEXT, 'actions[0].label: ');
});

test('action icon: optional codicon class', () => {
    assert.equal('icon' in valueOf(shellWith('icon')(undefined)).actions[0], false);
    assert.equal(valueOf(shellWith('icon')('codicon-rocket')).actions[0].icon, 'codicon-rocket');
    assert.deepEqual(errorsOf(shellWith('icon')('rocket')), [`actions[0].icon: "rocket" ${ICON_RULE}`]);
    assertRejected(shellWith('icon'), ['', 'codicon-', 'codicon-Rocket', 'codicon-rocket x', 5, NULL], 'actions[0].icon: ');
});

test('action confirm: an optional question of up to 300 characters', () => {
    assert.equal('confirm' in valueOf(shellWith('confirm')(undefined)).actions[0], false);
    assert.equal(valueOf(shellWith('confirm')('  Deploy to the robot? ')).actions[0].confirm, 'Deploy to the robot?');
    assert.equal(valueOf(shellWith('confirm')('x'.repeat(300))).actions[0].confirm, 'x'.repeat(300));
    assert.equal(valueOf(withActions({ id: 'run', label: 'Run', godot: 'run', confirm: 'Run it?' })).actions[0].confirm, 'Run it?');

    // An empty question must not quietly turn into "run without asking".
    assert.deepEqual(errorsOf(shellWith('confirm')('')), ['actions[0].confirm: is empty. Write the question to ask before running, or remove it to run without asking']);
    assert.deepEqual(errorsOf(shellWith('confirm')('x'.repeat(301))), ['actions[0].confirm: is 301 characters long, the limit is 300']);
    // The first draft of the format had `"confirm": true`.
    assert.deepEqual(errorsOf(shellWith('confirm')(true)), ['actions[0].confirm: true is not text']);
    assertRejected(shellWith('confirm'), CONTROL_SAMPLES, `actions[0].confirm: ${ONE_LINE}`);
    assertRejected(shellWith('confirm'), NOT_TEXT, 'actions[0].confirm: ');
});

test('command and windowsCommand: one line of 1 to 300 characters', () => {
    for (const field of ['command', 'windowsCommand']) {
        const read = (value: unknown): unknown => (valueOf(shellWith(field)(value)).actions[0] as unknown as Record<string, unknown>)[field];
        for (const command of ['./gradlew build', 'gradlew.bat build', 'x', 'echo "héllo" && ls -la | wc -l > out.txt', 'x'.repeat(300)]) {
            assert.equal(read(command), command);
        }
        assert.equal(read('   make all  '), 'make all');
        assert.deepEqual(errorsOf(shellWith(field)('x'.repeat(301))), [`actions[0].${field}: is 301 characters long, the limit is 300`]);
        assert.deepEqual(errorsOf(shellWith(field)(5)), [`actions[0].${field}: 5 is not text`]);
        assert.deepEqual(errorsOf(shellWith(field)(['make', 'all'])), [`actions[0].${field}: a list is not text`]);
        // A second line would be a second command, and control characters can do anything to a terminal.
        assert.deepEqual(errorsOf(shellWith(field)('make\nrm -rf ~')), [`actions[0].${field}: ${ONE_LINE}`]);
        assertRejected(shellWith(field), CONTROL_SAMPLES, `actions[0].${field}: ${ONE_LINE}`);
    }
    assert.deepEqual(errorsOf(shellWith('command')('')), ['actions[0].command: is empty. Write the command line to run, like "./gradlew build"']);
    assert.deepEqual(errorsOf(shellWith('command')('   ')), ['actions[0].command: is empty. Write the command line to run, like "./gradlew build"']);
    assert.deepEqual(errorsOf(shellWith('windowsCommand')('')),
        ['actions[0].windowsCommand: is empty. Write the command line to run on Windows, or remove it to use "command" there too']);
    assert.equal('windowsCommand' in valueOf(shellWith('windowsCommand')(undefined)).actions[0], false);
    // `"command": null` is a broken shell action, not a missing one.
    assert.deepEqual(errorsOf(shellWith('command')(NULL)), ['actions[0].command: null is not text']);
});

test('useWpilibJdk: true or false', () => {
    const read = (value: unknown): unknown => (valueOf(shellWith('useWpilibJdk')(value)).actions[0] as unknown as Record<string, unknown>).useWpilibJdk;
    assert.equal(read(true), true);
    assert.equal(read(false), false);
    assert.equal('useWpilibJdk' in valueOf(shellWith('useWpilibJdk')(undefined)).actions[0], false);
    assert.deepEqual(errorsOf(shellWith('useWpilibJdk')('yes')), ['actions[0].useWpilibJdk: "yes" must be true or false']);
    assertRejected(shellWith('useWpilibJdk'), ['true', 'false', 0, 1, NULL, [true], {}], 'actions[0].useWpilibJdk: ');
});

test('unknown fields are ignored with a warning that names them', () => {
    const input = fullManifest({ settings: { 'java.home': '/x' }, templates: [] });
    (input.agent as Record<string, unknown>).model = 'big';
    (input.actions as Array<Record<string, unknown>>)[1].cwd = 'game';
    const { value, warnings } = expectOk(parseBiomeManifest(input));
    assert.deepEqual(value, FULL_MANIFEST_PARSED);
    assert.deepEqual(warnings, [
        'settings: unknown field, ignored',
        'templates: unknown field, ignored',
        'agent.model: unknown field, ignored',
        'actions[1].cwd: unknown field, ignored'
    ]);
});

test('a flood of unknown fields is summed up', () => {
    const extra = Object.fromEntries(repeat(13, index => [`extra${index}`, index]) as Array<[string, number]>);
    const { warnings } = expectOk(parseBiomeManifest(minimalManifest({ ...extra, agent: { ...extra }, actions: [{ id: 'a', label: 'A', godot: 'run', ...extra }] })));
    const listed = (prefix: string): string[] => repeat(10, index => `${prefix}extra${index}: unknown field, ignored`) as string[];
    assert.deepEqual(warnings, [
        ...listed(''), 'file: 3 more unknown fields ignored',
        ...listed('agent.'), 'agent: 3 more unknown fields ignored',
        ...listed('actions[0].'), 'actions[0]: 3 more unknown fields ignored'
    ]);
});

test('reports every problem, not just the first', () => {
    const errors = errorsOf({
        id: 'Bad Id',
        name: '',
        tagline: 5,
        icon: 'rocket',
        color: 'red',
        defaultTheme: 'Pit Lane',
        detect: ['ok.txt', '../up', 7],
        extensions: ['java'],
        agent: { prompt: '../agent.md', tools: ['Bad-Tool'], starterPrompts: [''] },
        actions: [
            { id: 'go', label: 'Go' },
            { id: 'go', label: '', command: 'make', godot: 'fly', useWpilibJdk: 'yes' },
            'nope'
        ],
        unknown: true
    });
    assert.deepEqual(errors, [
        `id: "Bad Id" ${ID_RULE}`,
        'name: is empty. Give the biome a name, like "Godot"',
        'tagline: 5 is not text',
        `icon: "rocket" ${ICON_RULE}`,
        'color: "red" is not a hex color like #7c5cff',
        `defaultTheme: "Pit Lane" ${THEME_RULE}`,
        'detect[1]: "../up" must stay inside the project folder, so it cannot use . or .. as a folder name',
        'detect[2]: 7 is not text',
        `extensions[0]: "java" ${EXTENSION_RULE}`,
        `agent.prompt: "../agent.md" ${PROMPT_RULE}`,
        `agent.tools[0]: "Bad-Tool" ${TOOL_RULE}`,
        'agent.starterPrompts[0]: is empty. Write some text or remove it',
        'actions[0]: needs "command" (a command line to run) or "godot" ("run" or "editor")',
        'actions[1].id: "go" is already used by actions[0]. Every action needs its own id',
        'actions[1].label: is empty. This is the text on the button, like "Build"',
        'actions[1]: has both "command" and "godot". Use only one of them',
        'actions[1].godot: "fly" must be "run" or "editor"',
        'actions[1].useWpilibJdk: "yes" must be true or false',
        `actions[2]: "nope" must be an object, like ${ACTION_EXAMPLE}`
    ]);
    // An empty object is missing exactly the three required fields.
    assert.deepEqual(errorsOf({}), [
        'id: missing. Give the biome a short lowercase id, like "godot"',
        'name: missing. Give the biome a name, like "Godot"',
        'color: missing. Use a hex color like #7c5cff'
    ]);
});

test('messages are safe to show: one printable line each, with bad values quoted and cut short', () => {
    const nasty = 'a\u0007\u001b[31m\u202e\u2066\u200b\ufeff\u0085"\\<script>' + 'x'.repeat(500);
    const errors = errorsOf({
        id: nasty, name: nasty, tagline: nasty, icon: nasty, color: nasty, defaultTheme: nasty, detect: [nasty], extensions: [nasty],
        agent: { prompt: nasty, tools: [nasty], starterPrompts: [nasty] },
        actions: [{ id: nasty, label: nasty, icon: nasty, confirm: nasty, command: nasty, windowsCommand: nasty, useWpilibJdk: nasty, godot: nasty, kind: nasty }],
        [nasty]: 1
    });
    assert.equal(errors.length, 20);
    errors.forEach(assertPrintable);
    assert.equal(errors[0], `id: "a\\u0007\\u001b[31m\\u202e\\u2066\\u200b\\ufeff\\u0085\\"\\\\<script>${'x'.repeat(18)}"... ${ID_RULE}`);

    const { warnings } = expectOk(parseBiomeManifest(minimalManifest({ [nasty]: 1, 'line\nbreak': 2 })));
    warnings.forEach(assertPrintable);
    assert.deepEqual(warnings, [
        `a\\u0007\\u001b[31m\\u202e\\u2066\\u200b\\ufeff\\u0085\\"\\\\<script>${'x'.repeat(10)}...: unknown field, ignored`,
        'line\\nbreak: unknown field, ignored'
    ]);
});

test('showValue quotes text and names everything else', () => {
    assert.equal(showValue('frc'), '"frc"');
    assert.equal(showValue('a"b\\c'), '"a\\"b\\\\c"');
    assert.equal(showValue('x'.repeat(40)), `"${'x'.repeat(40)}"`);
    assert.equal(showValue('x'.repeat(41)), `"${'x'.repeat(40)}"...`);
    assert.equal(showValue('a\u202eb\nc'), '"a\\u202eb\\nc"');
    // Cutting through the middle of an emoji leaves no broken half behind.
    assertPrintable(showValue('x'.repeat(39) + '🤖'));
    assert.doesNotMatch(showValue('x'.repeat(39) + '🤖'), /[\ud800-\udfff]/);
    assert.equal(showValue(12), '12');
    assert.equal(showValue(true), 'true');
    assert.equal(showValue(undefined), 'undefined');
    assert.equal(showValue(NULL), 'null');
    assert.equal(showValue([1, 2]), 'a list');
    assert.equal(showValue({ a: 1 }), 'an object');
});

test('only reads own fields, so a __proto__ key in a file changes nothing', () => {
    // Everything is inherited here, nothing is the object's own.
    assert.deepEqual(errorsOf(Object.create(fullManifest())), [
        'id: missing. Give the biome a short lowercase id, like "godot"',
        'name: missing. Give the biome a name, like "Godot"',
        'color: missing. Use a hex color like #7c5cff'
    ]);
    const text = '{ "__proto__": { "id": "evil", "name": "Evil", "color": "#000", "polluted": true }, "name": "Mini", "color": "#abc", "id": "mini" }';
    const { value, warnings } = expectOk(parseBiomeManifestJson(text));
    assert.equal(value.id, 'mini');
    assert.deepEqual(warnings, ['__proto__: unknown field, ignored']);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    // And a manifest made of nothing but a __proto__ key has no fields at all.
    assert.equal(errorsOf(JSON.parse('{ "__proto__": { "id": "evil", "name": "Evil", "color": "#000" } }')).length, 3);
});

test('parseBiomeManifestJson reads the text of a manifest file', () => {
    const text = JSON.stringify(fullManifest(), undefined, 2);
    assert.deepEqual(parseBiomeManifestJson(text), { ok: true, value: FULL_MANIFEST_PARSED, warnings: [] });
    // Files saved on Windows often start with a byte order mark.
    assert.deepEqual(parseBiomeManifestJson('\ufeff' + text), { ok: true, value: FULL_MANIFEST_PARSED, warnings: [] });
    assert.deepEqual(parseBiomeManifestJson(text.replace('"#336699"', '"blue"')), { ok: false, errors: ['color: "blue" is not a hex color like #7c5cff'] });
});

test('parseBiomeManifestJson reports bad JSON instead of throwing', () => {
    for (const text of ['', ' ', 'not json', '{', '{ "id": }', '{ "id": "a", }', '{ id: "a" }', "{ 'id': 'a' }", '// comment\n{}', '\u202e\u0007{', '['.repeat(50_000)]) {
        const errors = expectErrors(parseBiomeManifestJson(text));
        assert.equal(errors.length, 1);
        assert.ok(errors[0].startsWith('Biome manifest is not valid JSON: '), errors[0]);
        assertPrintable(errors[0]);
    }
    const notObject = 'Biome manifest must be a JSON object like { "id": "my-biome", "name": "My Biome", "color": "#7c5cff" }, not ';
    assert.deepEqual(parseBiomeManifestJson('null'), { ok: false, errors: [notObject + 'null'] });
    assert.deepEqual(parseBiomeManifestJson('[]'), { ok: false, errors: [notObject + 'a list'] });
    assert.deepEqual(parseBiomeManifestJson('"frc"'), { ok: false, errors: [notObject + '"frc"'] });
    assert.deepEqual(parseBiomeManifestJson('5'), { ok: false, errors: [notObject + '5'] });
    assert.deepEqual(parseBiomeManifestJson(undefined as unknown as string), { ok: false, errors: ['Biome manifest is not text'] });
    assert.deepEqual(parseBiomeManifestJson({ id: 'a' } as unknown as string), { ok: false, errors: ['Biome manifest is not text'] });
});

test('parseBiomeManifestJson refuses a file over the size cap', () => {
    const text = JSON.stringify(minimalManifest());
    const atCap = text + ' '.repeat(BIOME_LIMITS.maxFileLength - text.length);
    assert.equal(atCap.length, 64 * 1024);
    assert.equal(parseBiomeManifestJson(atCap).ok, true);
    assert.deepEqual(parseBiomeManifestJson(atCap + ' '), { ok: false, errors: ['Biome manifest is too large (the limit is 64 KB)'] });
    assert.deepEqual(parseBiomeManifestJson('x'.repeat(5_000_000)), { ok: false, errors: ['Biome manifest is too large (the limit is 64 KB)'] });
});

test('project override: both fields are optional', () => {
    assert.deepEqual(parseProjectOverride({}), { ok: true, value: {}, warnings: [] });
    assert.deepEqual(parseProjectOverride({ biome: 'godot' }), { ok: true, value: { biome: 'godot' }, warnings: [] });
    assert.deepEqual(parseProjectOverride({ promptAppend: 'Use tabs.' }), { ok: true, value: { promptAppend: 'Use tabs.' }, warnings: [] });
    assert.deepEqual(parseProjectOverride({ biome: 'frc', promptAppend: 'We are team 9999.' }),
        { ok: true, value: { biome: 'frc', promptAppend: 'We are team 9999.' }, warnings: [] });
    assert.deepEqual(parseProjectOverride({ biome: undefined, promptAppend: undefined }), { ok: true, value: {}, warnings: [] });
});

test('project override: biome has to look like a biome id', () => {
    for (const biome of ['a', 'general', 'my-biome-2', 'a' + 'b'.repeat(31)]) {
        assert.deepEqual(parseProjectOverride({ biome }), { ok: true, value: { biome }, warnings: [] });
    }
    assert.deepEqual(parseProjectOverride({ biome: 'Godot' }), { ok: false, errors: ['biome: "Godot" is not a biome id. Use the id of a biome, like "godot"'] });
    assert.deepEqual(parseProjectOverride({ biome: 5 }), { ok: false, errors: ['biome: 5 is not a biome id. Use the id of a biome, like "godot"'] });
    for (const biome of ['', 'FRC', '1st', '-a', 'a_b', 'a b', '../frc', 'frc\n', 'a' + 'b'.repeat(32), true, NULL, ['godot'], { id: 'godot' }]) {
        const errors = expectErrors(parseProjectOverride({ biome }));
        assert.equal(errors.length, 1, JSON.stringify(biome));
        assert.ok(errors[0].startsWith('biome: '), errors[0]);
        assertPrintable(errors[0]);
    }
});

test('project override: promptAppend is up to 4000 characters and may have several lines', () => {
    const lines = 'Use tabs.\n\tNever touch vendor/.\r\nÜmlauts and 🤖 are fine.';
    assert.deepEqual(parseProjectOverride({ promptAppend: lines }), { ok: true, value: { promptAppend: lines }, warnings: [] });
    assert.deepEqual(parseProjectOverride({ promptAppend: '\n  Trimmed at both ends. \n\n' }), { ok: true, value: { promptAppend: 'Trimmed at both ends.' }, warnings: [] });
    assert.deepEqual(parseProjectOverride({ promptAppend: 'x'.repeat(4000) }), { ok: true, value: { promptAppend: 'x'.repeat(4000) }, warnings: [] });
    assert.deepEqual(parseProjectOverride({ promptAppend: '🤖'.repeat(4000) }).ok, true);
    // Nothing to add is the same as not setting it.
    assert.deepEqual(parseProjectOverride({ promptAppend: '' }), { ok: true, value: {}, warnings: [] });
    assert.deepEqual(parseProjectOverride({ promptAppend: ' \n\t ' }), { ok: true, value: {}, warnings: [] });

    assert.deepEqual(parseProjectOverride({ promptAppend: 'x'.repeat(4001) }), { ok: false, errors: ['promptAppend: is 4001 characters long, the limit is 4000'] });
    assert.deepEqual(parseProjectOverride({ promptAppend: 5 }), { ok: false, errors: ['promptAppend: 5 is not text'] });
    assert.deepEqual(parseProjectOverride({ promptAppend: ['Use tabs.'] }), { ok: false, errors: ['promptAppend: a list is not text'] });
    assert.deepEqual(parseProjectOverride({ promptAppend: NULL }), { ok: false, errors: ['promptAppend: null is not text'] });
    for (const promptAppend of ['a\u0000b', 'a\u0007b', 'a\u001b[2Jb', 'a\u007fb', 'a\u0085b', 'a\u202eb', 'a\u2067b']) {
        assert.deepEqual(parseProjectOverride({ promptAppend }), { ok: false, errors: ['promptAppend: contains control characters. Only line breaks and tabs are allowed'] });
    }
});

test('project override: everything wrong is reported, unknown fields are ignored with a warning', () => {
    assert.deepEqual(parseProjectOverride({ biome: 'Not An Id', promptAppend: 7, theme: 'paper' }), {
        ok: false,
        errors: ['biome: "Not An Id" is not a biome id. Use the id of a biome, like "godot"', 'promptAppend: 7 is not text']
    });
    assert.deepEqual(parseProjectOverride({ biome: 'godot', theme: 'paper', model: 'big' }), {
        ok: true, value: { biome: 'godot' }, warnings: ['theme: unknown field, ignored', 'model: unknown field, ignored']
    });
    for (const [input, shown] of [[undefined, 'undefined'], [NULL, 'null'], ['godot', '"godot"'], [5, '5'], [[], 'a list']] as Array<[unknown, string]>) {
        assert.deepEqual(parseProjectOverride(input), { ok: false, errors: [`Project biome file must be a JSON object like { "biome": "godot" }, not ${shown}`] });
    }
    // Inherited fields are not read here either.
    assert.deepEqual(parseProjectOverride(Object.create({ biome: 'godot' })), { ok: true, value: {}, warnings: [] });
});

test('parseProjectOverrideJson reads the text of the file', () => {
    assert.deepEqual(parseProjectOverrideJson('{ "biome": "godot", "promptAppend": "Line one.\\nLine two." }'),
        { ok: true, value: { biome: 'godot', promptAppend: 'Line one.\nLine two.' }, warnings: [] });
    assert.deepEqual(parseProjectOverrideJson('\ufeff{ "biome": "frc" }'), { ok: true, value: { biome: 'frc' }, warnings: [] });
    assert.deepEqual(parseProjectOverrideJson('{}'), { ok: true, value: {}, warnings: [] });
    for (const text of ['', 'godot', '{ "biome": }', '{ biome: "godot" }']) {
        const errors = expectErrors(parseProjectOverrideJson(text));
        assert.equal(errors.length, 1);
        assert.ok(errors[0].startsWith('Project biome file is not valid JSON: '), errors[0]);
        assertPrintable(errors[0]);
    }
    assert.deepEqual(parseProjectOverrideJson('["godot"]'), { ok: false, errors: ['Project biome file must be a JSON object like { "biome": "godot" }, not a list'] });
    assert.deepEqual(parseProjectOverrideJson(' '.repeat(64 * 1024 + 1)), { ok: false, errors: ['Project biome file is too large (the limit is 64 KB)'] });
    assert.deepEqual(parseProjectOverrideJson(5 as unknown as string), { ok: false, errors: ['Project biome file is not text'] });
});
