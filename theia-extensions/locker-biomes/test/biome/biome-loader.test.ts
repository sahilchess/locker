// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BIOME_LIMITS, BiomeManifest } from '../../src/common/biome-manifest.js';
import { parseBiomeManifest, parseBiomeManifestJson } from '../../src/common/biome-validate.js';
import { detectWorkspaceBiome, loadBuiltinBiomes, loadProjectOverride } from '../../src/node/biome-loader.js';
import { assertPrintable, expectOk, fixtureDir, makeTempDir, minimalManifest, removeTempDirs, shippedBiomesDir, tryLink, writeFiles } from './helpers.js';

after(removeTempDirs);

const OVERRIDE = '.locker/locker-biome.json';
const FRC_MARKER = '.wpilib/wpilib_preferences.json';

/** The text of a small valid manifest for a biome with this id. */
function manifestText(id: string, replace: Record<string, unknown> = {}): string {
    return JSON.stringify(minimalManifest({ id, name: id, ...replace }), undefined, 2);
}

function parsed(text: string): BiomeManifest {
    return expectOk(parseBiomeManifestJson(text)).value;
}

/** A folder to open, holding these files. */
function workspace(files: Record<string, string | Uint8Array> = {}): string {
    const root = makeTempDir();
    writeFiles(root, files);
    return root;
}

// The biomes that ship with Locker, as the app loads them.
const shipped = await loadBuiltinBiomes(shippedBiomesDir());

test('the biomes that ship with Locker load without a single error or warning', () => {
    assert.deepEqual(shipped.problems, []);
    assert.deepEqual(shipped.biomes.map(biome => biome.manifest.id), ['general', 'frc', 'godot']);
    for (const biome of shipped.biomes) {
        const dir = path.join(shippedBiomesDir(), biome.manifest.id);
        assert.equal(biome.dir, dir);
        assert.equal(biome.prompt, fs.readFileSync(path.join(dir, biome.manifest.agent.prompt), 'utf8'));
        assert.ok(biome.prompt.trim().length > 0, biome.manifest.id);
    }
});

test('each shipped manifest is valid as written: nothing in it is ignored or rewritten', () => {
    const folders = fs.readdirSync(shippedBiomesDir(), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
    for (const id of ['frc', 'godot', 'general']) {
        assert.ok(folders.includes(id), id);
    }
    for (const id of folders) {
        const text = fs.readFileSync(path.join(shippedBiomesDir(), id, 'manifest.json'), 'utf8');
        const result = parseBiomeManifestJson(text);
        assert.deepEqual(result.ok ? [] : result.errors, [], `${id} has errors`);
        const { value, warnings } = expectOk(result);
        assert.deepEqual(warnings, [], `${id} has warnings`);
        assert.equal(value.id, id);

        // What the file sets is what comes out, plus the defaults for what it leaves out and the kind of each action.
        const written = JSON.parse(text) as Record<string, unknown> & { agent?: object, actions?: Array<Record<string, unknown>> };
        assert.deepEqual(value, {
            tagline: '',
            icon: 'codicon-globe',
            detect: [],
            extensions: [],
            ...written,
            agent: { prompt: 'agent.md', tools: [], starterPrompts: [], ...written.agent },
            actions: (written.actions ?? []).map(action => ({ kind: 'command' in action ? 'shell' : 'godot', ...action }))
        }, id);
        assert.deepEqual(expectOk(parseBiomeManifest(value)), { ok: true, value, warnings: [] });
    }
});

test('what the app relies on in the shipped biomes', () => {
    const [general, frc, godot] = shipped.biomes.map(biome => biome.manifest);
    // General is the fallback: it is offered when nothing is detected, so it must never be detected itself.
    assert.deepEqual(general.detect, []);
    assert.ok(frc.detect.length > 0 && godot.detect.length > 0);
    for (const manifest of [general, frc, godot]) {
        for (const action of manifest.actions) {
            // Anything that puts code on a robot asks first.
            if (action.kind === 'shell' && /deploy/i.test(`${action.id} ${action.command} ${action.windowsCommand ?? ''}`)) {
                assert.ok(action.confirm, `${manifest.id}: ${action.id} must ask before it runs`);
            }
        }
        assert.equal(new Set(manifest.actions.map(action => action.id)).size, manifest.actions.length);
    }
});

test('loads the good biomes of a folder and explains every broken one', async () => {
    const dir = makeTempDir();
    writeFiles(dir, {
        'good/manifest.json': manifestText('good', { name: 'Beta', detect: ['good.cfg'] }),
        'good/agent.md': 'You are in the good biome.\n',
        // The prompt is the file the manifest names, and a byte order mark at its start is dropped.
        'custom-prompt/manifest.json': manifestText('custom-prompt', { name: 'Zeta', agent: { prompt: 'instructions.md' } }),
        'custom-prompt/instructions.md': '\ufeffRead me first.',
        'custom-prompt/agent.md': 'Not this one.',
        'empty-prompt/manifest.json': manifestText('empty-prompt', { name: 'alpha' }),
        'empty-prompt/agent.md': ' \n',
        'warned/manifest.json': manifestText('warned', { name: 'Gamma', settings: {}, detect: ['a', 'a'] }),
        'warned/agent.md': 'Warned.',
        'bad-json/manifest.json': '{ "id": "bad-json", ',
        'bad-json/agent.md': 'x',
        'bad-fields/manifest.json': JSON.stringify({ id: 'bad-fields', name: '', color: 'red' }),
        'bad-fields/agent.md': 'x',
        'wrong-id/manifest.json': manifestText('other'),
        'wrong-id/agent.md': 'x',
        'no-prompt/manifest.json': manifestText('no-prompt'),
        'no-manifest/agent.md': 'x',
        'big-prompt/manifest.json': manifestText('big-prompt'),
        'big-prompt/agent.md': 'x'.repeat(BIOME_LIMITS.maxPromptBytes + 1),
        'big-manifest/manifest.json': manifestText('big-manifest') + ' '.repeat(BIOME_LIMITS.maxFileLength),
        'big-manifest/agent.md': 'x',
        // UTF-16, as some Windows editors save "Unicode" text.
        'binary-prompt/manifest.json': manifestText('binary-prompt'),
        'binary-prompt/agent.md': new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]),
        'manifest-dir/manifest.json/oops.txt': 'manifest.json is a folder here',
        'Not_An_Id/manifest.json': manifestText('not-an-id'),
        'Not_An_Id/agent.md': 'x',
        // Hidden folders and stray files are not biomes and not worth a message.
        '.hidden/manifest.json': 'ignored',
        'README.md': 'ignored'
    });
    const { biomes, problems } = await loadBuiltinBiomes(dir);

    // Sorted by name, whatever the case.
    assert.deepEqual(biomes.map(biome => biome.manifest.id), ['empty-prompt', 'good', 'warned', 'custom-prompt']);
    assert.deepEqual(biomes[1], {
        manifest: parsed(manifestText('good', { name: 'Beta', detect: ['good.cfg'] })),
        prompt: 'You are in the good biome.\n',
        dir: path.join(dir, 'good')
    });
    assert.equal(biomes[0].prompt, ' \n');
    assert.deepEqual(biomes[2].manifest.detect, ['a']);
    assert.equal(biomes[3].prompt, 'Read me first.');
    assert.equal(biomes[3].manifest.agent.prompt, 'instructions.md');

    problems.forEach(assertPrintable);
    const badJson = problems.findIndex(problem => problem.startsWith('bad-json/manifest.json: Biome manifest is not valid JSON: '));
    assert.equal(badJson, 3, problems.join('\n'));
    assert.deepEqual(problems.filter((_, index) => index !== badJson), [
        '"Not_An_Id": the folder name is not a biome id. Use a lowercase letter, then lowercase letters, digits and dashes (up to 32 characters)',
        'bad-fields/manifest.json: name: is empty. Give the biome a name, like "Godot"',
        'bad-fields/manifest.json: color: "red" is not a hex color like #7c5cff',
        'big-manifest/manifest.json: is too large (the limit is 64 KB)',
        'big-prompt/agent.md: is too large (the limit is 64 KB)',
        'binary-prompt/agent.md: is not UTF-8 text',
        'empty-prompt/agent.md: is empty, so this biome tells the agent nothing',
        'manifest-dir/manifest.json: is not a file',
        'no-manifest/manifest.json: not found',
        'no-prompt/agent.md: not found',
        'warned/manifest.json: settings: unknown field, ignored',
        'warned/manifest.json: detect[1]: "a" is listed twice, ignored',
        'wrong-id/manifest.json: id: "other" must be the same as the name of its folder, "wrong-id"'
    ]);
});

test('a prompt or manifest at exactly the size cap still loads', async () => {
    const dir = makeTempDir();
    const manifest = manifestText('full');
    writeFiles(dir, {
        'full/manifest.json': manifest + ' '.repeat(BIOME_LIMITS.maxFileLength - manifest.length),
        'full/agent.md': 'x'.repeat(BIOME_LIMITS.maxPromptBytes)
    });
    assert.equal(fs.statSync(path.join(dir, 'full', 'manifest.json')).size, 64 * 1024);
    const { biomes, problems } = await loadBuiltinBiomes(dir);
    assert.deepEqual(problems, []);
    assert.equal(biomes.length, 1);
    assert.equal(biomes[0].prompt.length, 64 * 1024);
});

test('links are not followed: not for a biome folder, its manifest or its prompt', async t => {
    const dir = makeTempDir();
    const elsewhere = makeTempDir();
    writeFiles(elsewhere, { 'secret.md': 'A file from somewhere else on the machine.', 'manifest.json': manifestText('linked-manifest') });
    writeFiles(dir, {
        'good/manifest.json': manifestText('good'),
        'good/agent.md': 'Good.',
        'linked-prompt/manifest.json': manifestText('linked-prompt'),
        'linked-manifest/agent.md': 'x'
    });
    if (!tryLink(path.join(elsewhere, 'secret.md'), path.join(dir, 'linked-prompt', 'agent.md'))) {
        t.skip('this system does not allow making links');
        return;
    }
    assert.ok(tryLink(path.join(elsewhere, 'manifest.json'), path.join(dir, 'linked-manifest', 'manifest.json')));
    assert.ok(tryLink(path.join(dir, 'good'), path.join(dir, 'linked')));
    assert.ok(tryLink(path.join(dir, 'nowhere'), path.join(dir, 'dangling')));

    const { biomes, problems } = await loadBuiltinBiomes(dir);
    assert.deepEqual(biomes.map(biome => biome.manifest.id), ['good']);
    assert.deepEqual(problems, [
        '"dangling": is not a folder (links are not followed), so it is not loaded as a biome',
        '"linked": is not a folder (links are not followed), so it is not loaded as a biome',
        'linked-manifest/manifest.json: is a link, which is not read',
        'linked-prompt/agent.md: is a link, which is not read'
    ]);
    assert.ok(!JSON.stringify({ biomes, problems }).includes('somewhere else'));
});

test('a folder name that cannot be a biome id is reported in a printable way', async () => {
    const dir = makeTempDir();
    const names = ['Has Space', 'UPPER', '9lives', 'under_score', 'a'.repeat(33), 'bad\u202ename'];
    for (const name of names) {
        writeFiles(dir, { [`${name}/manifest.json`]: manifestText('whatever'), [`${name}/agent.md`]: 'x' });
    }
    const { biomes, problems } = await loadBuiltinBiomes(dir);
    assert.deepEqual(biomes, []);
    assert.equal(problems.length, names.length);
    problems.forEach(assertPrintable);
    assert.ok(problems.every(problem => problem.includes(': the folder name is not a biome id. ')), problems.join('\n'));
    assert.ok(problems.some(problem => problem.startsWith('"bad\\u202ename": ')), problems.join('\n'));
});

test('General comes first, then the others by name and, for the same name, by id', async () => {
    const dir = makeTempDir();
    const names: Record<string, string> = { zeta: 'Aardvark', general: 'The General One', alpha: 'zebra', beta: 'Mango', 'same-b': 'Twin', 'same-a': 'twin' };
    for (const [id, name] of Object.entries(names)) {
        writeFiles(dir, { [`${id}/manifest.json`]: manifestText(id, { name }), [`${id}/agent.md`]: `Prompt of ${id}.` });
    }
    const { biomes, problems } = await loadBuiltinBiomes(dir);
    assert.deepEqual(problems, []);
    assert.deepEqual(biomes.map(biome => biome.manifest.id), ['general', 'zeta', 'beta', 'same-a', 'same-b', 'alpha']);
    assert.deepEqual(biomes.map(biome => biome.prompt), ['general', 'zeta', 'beta', 'same-a', 'same-b', 'alpha'].map(id => `Prompt of ${id}.`));
});

test('a biomes folder that is missing, empty or not a folder', async () => {
    const dir = makeTempDir();
    writeFiles(dir, { 'file.txt': 'x' });
    assert.deepEqual(await loadBuiltinBiomes(path.join(dir, 'does-not-exist')), { biomes: [], problems: ['Biomes folder not found'] });
    assert.deepEqual(await loadBuiltinBiomes(path.join(dir, 'file.txt')), { biomes: [], problems: ['Biomes folder not found'] });
    assert.deepEqual(await loadBuiltinBiomes(''), { biomes: [], problems: ['Biomes folder not found'] });
    assert.deepEqual(await loadBuiltinBiomes(makeTempDir()), { biomes: [], problems: [] });
});

test('a biomes folder that cannot be read', async t => {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
        t.skip('needs a system and a user for which chmod 000 makes a folder unreadable');
        return;
    }
    const dir = makeTempDir();
    writeFiles(dir, { 'good/manifest.json': manifestText('good'), 'good/agent.md': 'Good.', 'locked/manifest.json': manifestText('locked'), 'locked/agent.md': 'x' });
    fs.chmodSync(path.join(dir, 'locked'), 0o000);
    try {
        const { biomes, problems } = await loadBuiltinBiomes(dir);
        assert.deepEqual(biomes.map(biome => biome.manifest.id), ['good']);
        assert.deepEqual(problems, ['locked/manifest.json: cannot be read (permission denied)']);
    } finally {
        fs.chmodSync(path.join(dir, 'locked'), 0o700);
    }
    fs.chmodSync(dir, 0o000);
    try {
        assert.deepEqual(await loadBuiltinBiomes(dir), { biomes: [], problems: ['Biomes folder cannot be read (permission denied)'] });
    } finally {
        fs.chmodSync(dir, 0o700);
    }
});

test('project override: a project without the file has none, and that is not a problem', async () => {
    assert.deepEqual(await loadProjectOverride(workspace()), { problems: [] });
    assert.deepEqual(await loadProjectOverride(workspace({ '.locker/other.json': '{}' })), { problems: [] });
    // `.locker` is a file here, not a folder.
    assert.deepEqual(await loadProjectOverride(workspace({ '.locker': 'x' })), { problems: [] });
    assert.deepEqual(await loadProjectOverride(path.join(makeTempDir(), 'does-not-exist')), { problems: [] });
    // The name `biome.json` belongs to another tool and is never read.
    assert.deepEqual(await loadProjectOverride(workspace({ 'biome.json': '{ "biome": "godot" }', '.locker/biome.json': '{ "biome": "godot" }' })), { problems: [] });
});

test('project override: an empty path is not the current folder', async () => {
    const before = process.cwd();
    process.chdir(workspace({ [OVERRIDE]: '{ "biome": "godot" }' }));
    try {
        assert.deepEqual(await loadProjectOverride(''), { problems: [] });
        assert.deepEqual(await loadProjectOverride(undefined as unknown as string), { problems: [] });
        // A real relative path still means what it says.
        assert.deepEqual(await loadProjectOverride('.'), { override: { biome: 'godot' }, problems: [] });
    } finally {
        process.chdir(before);
    }
});

test('project override: a valid file is read', async () => {
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '{ "biome": "godot", "promptAppend": "We use tabs.\\nNever edit addons/." }' })),
        { override: { biome: 'godot', promptAppend: 'We use tabs.\nNever edit addons/.' }, problems: [] });
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '\ufeff{ "biome": "frc" }\r\n' })), { override: { biome: 'frc' }, problems: [] });
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '{}' })), { override: {}, problems: [] });
    // Something unknown is ignored and reported; the rest still counts.
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '{ "biome": "frc", "theme": "paper" }' })),
        { override: { biome: 'frc' }, problems: ['.locker/locker-biome.json: theme: unknown field, ignored'] });
});

test('project override: a file that is not JSON gives a problem and no override', async () => {
    for (const text of ['', 'godot', '{ "biome": "godot"', '{ biome: "godot" }']) {
        const result = await loadProjectOverride(workspace({ [OVERRIDE]: text }));
        assert.equal('override' in result, false);
        assert.equal(result.problems.length, 1);
        assert.ok(result.problems[0].startsWith('.locker/locker-biome.json: Project biome file is not valid JSON: '), result.problems[0]);
        assertPrintable(result.problems[0]);
    }
});

test('project override: wrong types give a problem per field and no override', async () => {
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '{ "biome": 7, "promptAppend": ["a"] }' })), {
        problems: [
            '.locker/locker-biome.json: biome: 7 is not a biome id. Use the id of a biome, like "godot"',
            '.locker/locker-biome.json: promptAppend: a list is not text'
        ]
    });
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '{ "biome": "Godot Engine" }' })),
        { problems: ['.locker/locker-biome.json: biome: "Godot Engine" is not a biome id. Use the id of a biome, like "godot"'] });
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '["godot"]' })),
        { problems: ['.locker/locker-biome.json: Project biome file must be a JSON object like { "biome": "godot" }, not a list'] });
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: 'null' })),
        { problems: ['.locker/locker-biome.json: Project biome file must be a JSON object like { "biome": "godot" }, not null'] });
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: JSON.stringify({ promptAppend: 'x'.repeat(4001) }) })),
        { problems: ['.locker/locker-biome.json: promptAppend: is 4001 characters long, the limit is 4000'] });
});

test('project override: a file that is too large, not text, or not a file', async () => {
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: '{}' + ' '.repeat(BIOME_LIMITS.maxFileLength) })),
        { problems: ['.locker/locker-biome.json: is too large (the limit is 64 KB)'] });
    assert.deepEqual(await loadProjectOverride(workspace({ [OVERRIDE]: new Uint8Array([0x7b, 0xff, 0x7d]) })),
        { problems: ['.locker/locker-biome.json: is not UTF-8 text'] });
    assert.deepEqual(await loadProjectOverride(workspace({ [`${OVERRIDE}/inside.txt`]: 'x' })), { problems: ['.locker/locker-biome.json: is not a file'] });
});

test('project override: a link is not followed', async t => {
    const elsewhere = workspace({ 'settings.json': '{ "biome": "godot", "promptAppend": "From somewhere else." }' });
    const root = workspace({ '.locker/keep.txt': '' });
    if (!tryLink(path.join(elsewhere, 'settings.json'), path.join(root, '.locker', 'locker-biome.json'))) {
        t.skip('this system does not allow making links');
        return;
    }
    assert.deepEqual(await loadProjectOverride(root), { problems: ['.locker/locker-biome.json: is a link, which is not read'] });

    // The same when it is the .locker folder that is a link, although the file in it is a real one.
    const other = workspace({ 'config/locker-biome.json': '{ "biome": "godot", "promptAppend": "From somewhere else." }' });
    const linkedFolder = workspace();
    assert.ok(tryLink(path.join(other, 'config'), path.join(linkedFolder, '.locker')));
    assert.deepEqual(await loadProjectOverride(linkedFolder), { problems: ['.locker: is a link, which is not followed'] });
    // A link that leads nowhere is refused the same way: a project is not supposed to have one there.
    const dangling = workspace();
    assert.ok(tryLink(path.join(dangling, 'nowhere'), path.join(dangling, '.locker')));
    assert.deepEqual(await loadProjectOverride(dangling), { problems: ['.locker: is a link, which is not followed'] });
    // A .locker that is a file is simply a project without the override.
    assert.deepEqual(await loadProjectOverride(workspace({ '.locker': 'not a folder' })), { problems: [] });
});

test('detection: the robot fixture is an FRC project', async () => {
    assert.deepEqual(await detectWorkspaceBiome(fixtureDir('robot-2027'), shipped.biomes), [{ id: 'frc', matchedPath: FRC_MARKER, depth: 2 }]);
});

test('detection: the Godot fixture is a Godot project', async () => {
    assert.deepEqual(await detectWorkspaceBiome(fixtureDir('godot-4.7'), shipped.biomes), [{ id: 'godot', matchedPath: 'project.godot', depth: 1 }]);
});

test('detection: nothing matches an empty folder, a folder of other things, or a missing folder', async () => {
    assert.deepEqual(await detectWorkspaceBiome(workspace(), shipped.biomes), []);
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'README.md': '', 'src/main.py': '', 'package.json': '{}' }), shipped.biomes), []);
    assert.deepEqual(await detectWorkspaceBiome(path.join(makeTempDir(), 'does-not-exist'), shipped.biomes), []);
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'project.godot': '' }), []), []);
});

test('detection: a project one folder down is found', async () => {
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'README.md': '', 'sub/project.godot': '' }), shipped.biomes),
        [{ id: 'godot', matchedPath: 'sub/project.godot', depth: 2 }]);
    assert.deepEqual(await detectWorkspaceBiome(workspace({ [`robot/${FRC_MARKER}`]: '{}', 'docs/notes.md': '' }), shipped.biomes),
        [{ id: 'frc', matchedPath: `robot/${FRC_MARKER}`, depth: 3 }]);
    // The project at the top wins over the same kind of project further down.
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'project.godot': '', 'a/project.godot': '', 'b/project.godot': '' }), shipped.biomes),
        [{ id: 'godot', matchedPath: 'project.godot', depth: 1 }]);
});

test('detection: with two kinds of project, the shallower marker comes first', async () => {
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'project.godot': '', [FRC_MARKER]: '{}' }), shipped.biomes), [
        { id: 'godot', matchedPath: 'project.godot', depth: 1 },
        { id: 'frc', matchedPath: FRC_MARKER, depth: 2 }
    ]);
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'project.godot': '', [`robot/${FRC_MARKER}`]: '{}' }), shipped.biomes), [
        { id: 'godot', matchedPath: 'project.godot', depth: 1 },
        { id: 'frc', matchedPath: `robot/${FRC_MARKER}`, depth: 3 }
    ]);
    // Equally deep: the order of the biomes decides, and FRC is listed before Godot.
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'game/project.godot': '', [FRC_MARKER]: '{}' }), shipped.biomes), [
        { id: 'frc', matchedPath: FRC_MARKER, depth: 2 },
        { id: 'godot', matchedPath: 'game/project.godot', depth: 2 }
    ]);
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'game/project.godot': '', [FRC_MARKER]: '{}' }), [...shipped.biomes].reverse()), [
        { id: 'godot', matchedPath: 'game/project.godot', depth: 2 },
        { id: 'frc', matchedPath: FRC_MARKER, depth: 2 }
    ]);
});

test('detection: markers that are too deep or inside build output do not count', async () => {
    assert.deepEqual(await detectWorkspaceBiome(workspace({ 'a/b/project.godot': '', [`a/b/${FRC_MARKER}`]: '{}' }), shipped.biomes), []);
    assert.deepEqual(await detectWorkspaceBiome(workspace({
        'build/project.godot': '', 'node_modules/project.godot': '', 'dist/project.godot': '', [`out/${FRC_MARKER}`]: '{}', [`bin/${FRC_MARKER}`]: '{}'
    }), shipped.biomes), []);
});

test('detection: the scan options are passed on', async () => {
    const root = workspace({ 'a.txt': '', 'sub/project.godot': '' });
    assert.deepEqual(await detectWorkspaceBiome(root, shipped.biomes, { maxDepth: 1 }), []);
    assert.deepEqual(await detectWorkspaceBiome(root, shipped.biomes, { maxDepth: 2 }), [{ id: 'godot', matchedPath: 'sub/project.godot', depth: 2 }]);
    assert.deepEqual(await detectWorkspaceBiome(root, shipped.biomes, { maxEntries: 2 }), []);
    await assert.rejects(detectWorkspaceBiome(root, shipped.biomes, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});
