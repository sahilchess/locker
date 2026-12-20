// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    API_INDEX_FORMAT, API_OUTPUT_LIMIT, ApiClass, GodotApiIndex, applyExtensionApiDocs, docToPlainText, loadApiIndex, parseClassXml, queryApi
} from '../../src/node/godot/index.js';
import { docsCacheDir, godot, needsGodot } from './helpers.js';

// Shaped like the files `godot --doctool` writes, with the descriptions a source checkout would have.
const BODY_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<class name="Body2D" inherits="Thing2D" api_type="core" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
	<brief_description>
		A body that moves.
	</brief_description>
	<description>
		Moves with [method slide]. See also [Thing2D] and [member speed].
		[codeblocks]
		[gdscript]
		func _physics_process(delta):
			if items[0] &lt; 2:
				slide()
		[/gdscript]
		[csharp]
		public override void _PhysicsProcess(double delta) { Slide(); }
		[/csharp]
		[/codeblocks]
	</description>
	<tutorials>
	</tutorials>
	<methods>
		<method name="slide">
			<return type="bool" />
			<description>
				Slides. Returns [code]true[/code] on collision.
			</description>
		</method>
		<method name="push" qualifiers="vararg">
			<return type="int" enum="Error" />
			<param index="1" name="mode" type="int" enum="Body2D.Mode" default="0" />
			<param index="0" name="label" type="String" default="&quot;&quot;" />
			<description>
			</description>
		</method>
		<method name="_integrate" qualifiers="virtual">
			<return type="void" />
			<description>
			</description>
		</method>
	</methods>
	<members>
		<member name="speed" type="float" setter="set_speed" getter="get_speed" default="1.0">
			Units per second.
		</member>
		<member name="visible" type="bool" setter="set_visible" getter="is_visible" overrides="Thing2D" default="false" />
	</members>
	<signals>
		<signal name="bumped">
			<param index="0" name="other" type="Node" />
			<description>
				Emitted on contact.
			</description>
		</signal>
	</signals>
	<constants>
		<constant name="MODE_SOFT" value="0" enum="Mode">
			Soft pushes.
		</constant>
		<constant name="MODE_HARD" value="1" enum="Mode">
		</constant>
		<constant name="MAX_PUSH" value="64">
		</constant>
	</constants>
</class>
`;

function emptyClass(name: string, inherits?: string): ApiClass {
    return { name, inherits, methods: [], constructors: [], properties: [], signals: [], constants: [], annotations: [] };
}

function sampleIndex(extra: ApiClass[] = []): GodotApiIndex {
    const thing = emptyClass('Thing2D', 'Object');
    thing.properties.push({ name: 'position', type: 'Vector2', default: 'Vector2(0, 0)', setter: 'set_position', getter: 'get_position', description: 'Where it is.' });
    thing.signals.push({ name: 'moved', params: [], description: 'Emitted after a move.' });
    const other = emptyClass('Rocket', 'Object');
    other.methods.push({ name: 'slide', returnType: 'void', params: [], description: 'Rockets slide too.' });
    return new GodotApiIndex({
        format: API_INDEX_FORMAT,
        godotVersion: '4.7.2.stable.test',
        hasDescriptions: true,
        classes: [parseClassXml(BODY_XML)!, thing, emptyClass('Object'), other, ...extra]
    });
}

test('parses a class reference XML file', () => {
    const body = parseClassXml(BODY_XML);
    assert.ok(body);
    assert.equal(body.name, 'Body2D');
    assert.equal(body.inherits, 'Thing2D');
    assert.equal(body.brief, 'A body that moves.');
    assert.equal(body.description, [
        'Moves with `slide()`. See also Thing2D and `speed`.',
        '',
        '```gdscript',
        'func _physics_process(delta):',
        '\tif items[0] < 2:',
        '\t\tslide()',
        '```'
    ].join('\n'));
    assert.deepEqual(body.methods.map(method => method.name), ['slide', 'push', '_integrate']);
    assert.equal(body.methods[0].description, 'Slides. Returns `true` on collision.');
    // Parameters are ordered by index, enum types win over `int`, entities are decoded.
    assert.deepEqual(body.methods[1].params, [
        { name: 'label', type: 'String', default: '""' },
        { name: 'mode', type: 'Body2D.Mode', default: '0' }
    ]);
    assert.equal(body.methods[1].returnType, 'Error');
    assert.deepEqual(body.properties.map(property => property.name), ['speed'], 'overrides entries are skipped');
    assert.equal(body.properties[0].description, 'Units per second.');
    assert.deepEqual(body.signals, [{ name: 'bumped', params: [{ name: 'other', type: 'Node', default: undefined }], description: 'Emitted on contact.' }]);
    assert.deepEqual(body.constants.map(constant => [constant.name, constant.value, constant.enum]), [
        ['MODE_SOFT', '0', 'Mode'], ['MODE_HARD', '1', 'Mode'], ['MAX_PUSH', '64', undefined]
    ]);

    assert.equal(parseClassXml('not xml at all'), undefined);
    assert.equal(parseClassXml('<other name="x"></other>'), undefined);
});

test('converts doc markup to plain text', () => {
    assert.equal(
        docToPlainText('Call [method Node.add_child] with [param node], or set [member owner]. Emits [signal ready]; see [constant Vector2.UP], [enum Mode] and [annotation @GDScript.@export].'),
        'Call `Node.add_child()` with `node`, or set `owner`. Emits `ready`; see `Vector2.UP`, `Mode` and `@GDScript.@export`.');
    assert.equal(docToPlainText('[b]Note:[/b] [i]Only[/i] for [Node2D], [float] and [@GlobalScope].[br]Press [kbd]Ctrl + S[/kbd].'),
        'Note: Only for Node2D, float and @GlobalScope.\nPress Ctrl + S.');
    assert.equal(docToPlainText('See [url=$DOCS_URL/tutorials/a.html]the manual[/url] or [url]https://example.org[/url].'),
        'See the manual (https://docs.godotengine.org/en/stable/tutorials/a.html) or https://example.org.');
    assert.equal(docToPlainText('Index with [code]arr[0][/code], not [code skip-lint]arr[lb]0[rb][/code].'), 'Index with `arr[0]`, not `arr[0]`.');
    assert.equal(docToPlainText('Before.\n[codeblock lang=text]\na[0] = [Node]\n[/codeblock]\nAfter.'), 'Before.\n\n```text\na[0] = [Node]\n```\n\nAfter.');
    assert.equal(docToPlainText(undefined), '');
});

test('copies descriptions from an extension_api.json dump onto XML-derived classes', () => {
    const body = parseClassXml(BODY_XML.replace(/Slides\. Returns \[code\]true\[\/code\] on collision\./, ''))!;
    assert.equal(body.methods[0].description, undefined);
    const vector = emptyClass('Vec');
    vector.constructors.push({ name: 'Vec', returnType: 'Vec', params: [] }, { name: 'Vec', returnType: 'Vec', params: [{ name: 'x', type: 'float' }] });
    vector.properties.push({ name: 'x', type: 'float' });
    const globals = emptyClass('@GlobalScope');
    globals.methods.push({ name: 'lerp', returnType: 'Variant', params: [] });
    globals.constants.push({ name: 'KEY_SPACE', value: '32', enum: 'Key' });
    const classes = new Map([body, vector, globals].map(entry => [entry.name, entry]));

    const applied = applyExtensionApiDocs(classes, {
        classes: [{
            name: 'Body2D',
            brief_description: 'Ignored: the XML already has one.',
            methods: [{ name: 'slide', description: 'Slides along [Thing2D].' }, { name: 'unknown_method', description: 'x' }],
            enums: [{ name: 'Mode', values: [{ name: 'MODE_HARD', description: 'Hard pushes.' }] }]
        }, { name: 'NotInXml', methods: [{ name: 'a', description: 'b' }] }],
        builtin_classes: [{
            name: 'Vec',
            members: [{ name: 'x', description: 'The X part.' }],
            constructors: [{ index: 0, description: 'Zero.' }, { index: 1, arguments: [{ name: 'x', type: 'float' }], description: 'From a float.' }]
        }],
        utility_functions: [{ name: 'lerp', description: 'Interpolates.' }],
        global_enums: [{ name: 'Key', values: [{ name: 'KEY_SPACE', description: 'Space key.' }] }]
    });
    assert.equal(applied, 7);
    assert.equal(body.brief, 'A body that moves.');
    assert.equal(body.methods[0].description, 'Slides along Thing2D.');
    assert.equal(body.constants[1].description, 'Hard pushes.');
    assert.equal(vector.properties[0].description, 'The X part.');
    assert.deepEqual(vector.constructors.map(constructor => constructor.description), ['Zero.', 'From a float.']);
    assert.equal(globals.methods[0].description, 'Interpolates.');
    assert.equal(globals.constants[0].description, 'Space key.');
    assert.equal(applyExtensionApiDocs(classes, 'garbage'), 0);
});

test('answers class, member, inherited member and bare-name queries', () => {
    const index = sampleIndex();

    const overview = queryApi(index, 'Body2D');
    assert.match(overview, /^\[Godot 4\.7\.2 class reference\]\nclass Body2D {2}\(inherits Thing2D < Object\)\nA body that moves\./);
    assert.match(overview, /^ {2}push\(label: String = "", mode: Body2D\.Mode = 0, \.\.\.\) -> Error$/m);
    assert.match(overview, /^ {2}_integrate\(\) -> void \[virtual\]$/m);
    assert.match(overview, /^ {2}speed: float = 1\.0$/m);
    assert.match(overview, /^ {2}bumped\(other: Node\)$/m);
    assert.match(overview, /^ {2}enum Mode \{ MODE_SOFT = 0, MODE_HARD = 1 \}$/m);
    assert.match(overview, /^ {2}MAX_PUSH = 64$/m);
    assert.equal(queryApi(index, 'body2d'), overview, 'class names match without regard to case');

    const member = queryApi(index, 'Body2D.slide');
    assert.match(member, /Body2D\.slide {2}\(method\)\n {2}slide\(\) -> bool\nSlides\. Returns `true` on collision\./);
    assert.doesNotMatch(member, /Rocket/);
    for (const variant of ['Body2D.slide()', 'Body2D::slide', 'Body2D slide', '`Body2D.slide`', 'Body2D.slide(a, b)']) {
        assert.equal(queryApi(index, variant), member, variant);
    }

    const inherited = queryApi(index, 'Body2D.position');
    assert.match(inherited, /Thing2D\.position {2}\(property, inherited by Body2D\)\n {2}position: Vector2 = Vector2\(0, 0\)\nWhere it is\./);
    assert.match(queryApi(index, 'Body2D.moved'), /Thing2D\.moved {2}\(signal, inherited by Body2D\)/);
    assert.match(queryApi(index, 'Body2D.get_position'), /get_position\(\) is the getter of this property/);
    assert.match(queryApi(index, 'Body2D.Mode'), /Body2D\.Mode {2}\(enum\)\n {2}enum Mode \{ MODE_SOFT = 0, MODE_HARD = 1 \}\nMODE_SOFT: Soft pushes\./);

    const bare = queryApi(index, 'slide');
    assert.match(bare, /Body2D\.slide {2}\(method\)/);
    assert.match(bare, /Rocket\.slide {2}\(method\)/);
    assert.match(queryApi(index, 'bumped'), /Body2D\.bumped {2}\(signal\)\n {2}bumped\(other: Node\)\nEmitted on contact\./);
    assert.match(queryApi(index, 'MODE_HARD'), /MODE_HARD = 1 {2}\(enum Mode\)/);
});

test('explains misses and suggests near names', () => {
    const index = sampleIndex();
    const noMember = queryApi(index, 'Body2D.slide_and_push');
    assert.match(noMember, /Body2D has no member named "slide_and_push" in Godot 4\.7\.2 \(ancestors checked: Thing2D, Object\)/);
    assert.match(noMember, /Similar members of Body2D: .*\bslide\b/);

    const noClass = queryApi(index, 'Body3D.slide');
    assert.match(noClass, /There is no class named "Body3D" in Godot 4\.7\.2\./);
    assert.match(noClass, /Similar classes: Body2D/);
    assert.match(noClass, /Rocket\.slide/);

    assert.match(queryApi(index, 'KinematicThing2D'), /Nothing in Godot 4\.7\.2 is named "KinematicThing2D".*\nSimilar classes: Thing2D/);
    assert.match(queryApi(index, '   '), /Give a class/);
});

test('caps long answers and says so', () => {
    const huge = emptyClass('Huge', 'Object');
    for (let i = 0; i < 900; i++) {
        huge.methods.push({ name: `method_number_${i}`, returnType: 'void', params: [{ name: 'value', type: 'int' }], description: 'Does something. '.repeat(40) });
        huge.constants.push({ name: `CONSTANT_NUMBER_${i}`, value: String(i) });
    }
    const holders = Array.from({ length: 60 }, (_unused, i) => {
        const holder = emptyClass(`Holder${i}`, 'Object');
        holder.methods.push({ name: 'shared_name', returnType: 'void', params: [], description: 'Shared. '.repeat(100) });
        return holder;
    });
    const index = sampleIndex([huge, ...holders]);

    const overview = queryApi(index, 'Huge');
    assert.ok(overview.length <= API_OUTPUT_LIMIT, `overview is ${overview.length} characters`);
    assert.match(overview, /Methods \(900\): method_number_0, .*\(\d+ more\)/);

    const shared = queryApi(index, 'shared_name');
    assert.ok(shared.length <= API_OUTPUT_LIMIT, `member list is ${shared.length} characters`);
    assert.match(shared, /Also defined on: Holder/);

    const tiny = queryApi(index, 'Body2D', 300);
    assert.ok(tiny.length <= 300, `tiny answer is ${tiny.length} characters`);
    assert.match(tiny, /\[truncated at \d+ characters\. /);
});

test('looks up the installed Godot: CharacterBody2D.move_and_slide and an inherited member', { skip: needsGodot, timeout: 300_000 }, async () => {
    const index = await loadApiIndex({ executable: godot!, cacheDir: docsCacheDir });
    assert.ok(index.classes.size > 500, `only ${index.classes.size} classes`);
    assert.equal(index.data.hasDescriptions, true);
    assert.equal(await loadApiIndex({ executable: godot!, cacheDir: docsCacheDir }), index, 'the loaded index is reused');

    const slide = queryApi(index, 'CharacterBody2D.move_and_slide');
    assert.match(slide, /CharacterBody2D\.move_and_slide {2}\(method\)\n {2}move_and_slide\(\) -> bool\n\S/);
    assert.match(slide, /velocity/);

    const position = queryApi(index, 'CharacterBody2D.position');
    assert.match(position, /Node2D\.position {2}\(property, inherited by CharacterBody2D\)\n {2}position: Vector2 = Vector2\(0, 0\)/);

    assert.match(queryApi(index, 'CharacterBody2D.is_on_floor'), /is_on_floor\(\) -> bool/);
    assert.match(queryApi(index, 'is_on_floor'), /CharacterBody2D\.is_on_floor {2}\(method\)[\s\S]*CharacterBody3D\.is_on_floor/);
    assert.match(queryApi(index, 'body_entered'), /Area2D\.body_entered {2}\(signal\)\n {2}body_entered\(body: Node2D\)/);
    assert.match(queryApi(index, 'Input.is_action_just_pressed'), /is_action_just_pressed\(action: StringName, exact_match: bool = false\) -> bool/);
    assert.match(queryApi(index, '@export_range'), /@GDScript\.@export_range {2}\(annotation\)/);
    assert.match(queryApi(index, 'KinematicBody2D'), /Nothing in Godot \d+\.\d+(\.\d+)? is named "KinematicBody2D"[\s\S]*CharacterBody2D/);

    const overview = queryApi(index, 'CharacterBody2D');
    assert.match(overview, /class CharacterBody2D {2}\(inherits PhysicsBody2D < CollisionObject2D < Node2D < CanvasItem < Node < Object\)/);
    assert.match(overview, /^ {2}velocity: Vector2 = Vector2\(0, 0\)$/m);
    for (const big of ['Node', 'Control', '@GlobalScope', 'position', 'name']) {
        const answer = queryApi(index, big);
        assert.ok(answer.length <= API_OUTPUT_LIMIT, `${big}: ${answer.length} characters`);
    }
});
