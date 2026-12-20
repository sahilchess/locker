// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { parseScene, renderSceneTree } from '../../src/node/godot/index.js';
import { fixtureDir } from './helpers.js';

const readScene = (name: string): Promise<string> => fs.readFile(path.join(fixtureDir, 'scenes', name), 'utf8');

test('parses the fixture player scene', async () => {
    const scene = parseScene(await readScene('player.tscn'));
    assert.ok(scene.root);
    assert.equal(scene.root.name, 'Player');
    assert.equal(scene.root.type, 'CharacterBody2D');
    assert.equal(scene.root.parent, undefined);
    assert.equal(scene.root.script, 'res://scripts/player.gd');
    assert.deepEqual(scene.nodes.map(node => [node.path, node.type, node.parent]), [
        ['.', 'CharacterBody2D', undefined],
        ['Body', 'Polygon2D', '.'],
        ['Body/Eye', 'Polygon2D', 'Body'],
        ['CollisionShape2D', 'CollisionShape2D', '.'],
        ['Camera2D', 'Camera2D', '.']
    ]);
    assert.equal(scene.nodes[2].properties.position, 'Vector2(7, -10)');
    assert.equal(scene.nodes[3].properties.shape, 'SubResource("RectangleShape2D_body")');

    assert.equal(renderSceneTree(scene), [
        'Player (CharacterBody2D)  [script: res://scripts/player.gd]',
        '  Body (Polygon2D)',
        '    Eye (Polygon2D)',
        '  CollisionShape2D (CollisionShape2D)',
        '  Camera2D (Camera2D)'
    ].join('\n'));
});

test('parses instances, groups and signal connections in the fixture main scene', async () => {
    const scene = parseScene(await readScene('main.tscn'));
    const byPath = new Map(scene.nodes.map(node => [node.path, node]));
    assert.equal(scene.nodes.length, 14);
    assert.equal(byPath.get('Player')?.instance, 'res://scenes/player.tscn');
    assert.equal(byPath.get('Player')?.type, undefined);
    assert.deepEqual(byPath.get('Ledge')?.groups, ['platforms']);
    assert.equal(byPath.get('HUD/ScoreLabel')?.properties.text, '"Coins: 0"');
    assert.deepEqual(scene.connections, [{ signal: 'body_entered', from: 'Coin', to: '.', method: '_on_coin_body_entered' }]);

    const text = renderSceneTree(scene);
    assert.match(text, /^Main \(Node2D\) {2}\[script: res:\/\/scripts\/main\.gd\]$/m);
    assert.match(text, /^ {2}Player \(instance of res:\/\/scenes\/player\.tscn\)$/m);
    assert.match(text, /^ {2}Ledge \(StaticBody2D\) {2}\[groups: platforms\]$/m);
    assert.match(text, /^ {4}ScoreLabel \(Label\)$/m);
    assert.match(text, /Coin\.body_entered -> Main\._on_coin_body_entered\(\)/);
});

test('handles inherited scenes, overrides inside instances and unique names', () => {
    const scene = parseScene([
        '[gd_scene load_steps=3 format=3 uid="uid://cenemyfast01"]',
        '',
        '[ext_resource type="PackedScene" uid="uid://cbase" path="res://enemies/enemy.tscn" id="1_base"]',
        '[ext_resource type="PackedScene" path="res://weapons/gun.tscn" id="2_gun"]',
        '',
        '[node name="FastEnemy" instance=ExtResource("1_base")]',
        'speed = 400.0',
        '',
        '[node name="Sprite" parent="." index="0"]',
        'modulate = Color(1, 0, 0, 1)',
        '',
        '[node name="Gun" parent="Arm/Hand" instance=ExtResource("2_gun")]',
        '',
        '[node name="Health Bar" type="ProgressBar" parent="."]',
        'unique_name_in_owner = true',
        '',
        '[editable path="Arm"]'
    ].join('\n'));
    assert.equal(scene.uid, 'uid://cenemyfast01');
    assert.equal(scene.root?.instance, 'res://enemies/enemy.tscn');
    const byPath = new Map(scene.nodes.map(node => [node.path, node]));
    assert.equal(byPath.get('Sprite')?.external, true);
    assert.equal(byPath.get('Arm')?.external, true);
    assert.equal(byPath.get('Arm/Hand')?.external, true);
    assert.equal(byPath.get('Arm/Hand/Gun')?.instance, 'res://weapons/gun.tscn');
    assert.equal(byPath.get('Health Bar')?.uniqueName, true);

    assert.equal(renderSceneTree(scene), [
        'FastEnemy (instance of res://enemies/enemy.tscn)',
        '  Sprite (defined in the instanced scene)',
        '  Arm (defined in the instanced scene)',
        '    Hand (defined in the instanced scene)',
        '      Gun (instance of res://weapons/gun.tscn)',
        '  %Health Bar (ProgressBar)'
    ].join('\n'));
});

test('reads Godot 3 scenes, where resource ids are bare numbers', () => {
    const scene = parseScene([
        '[gd_scene load_steps=2 format=2]',
        '[ext_resource path="res://Player.gd" type="Script" id=1]',
        '[sub_resource type="GDScript" id=2]',
        'script/source = "extends Node',
        'func _ready():',
        '    print(\\"[node name=fake]\\")',
        '"',
        '[node name="Player" type="KinematicBody2D"]',
        'script = ExtResource( 1 )',
        '[node name="Helper" type="Node" parent="."]',
        'script = SubResource( 2 )'
    ].join('\n'));
    assert.equal(scene.nodes.length, 2);
    assert.equal(scene.root?.script, 'res://Player.gd');
    assert.equal(scene.nodes[1].script, '(built-in script)');
});

test('does not throw on files that are not scenes', () => {
    for (const text of ['', 'just some text', '[node', '[node name="A" parent="Missing/Parent"]', '\u0000\u0001\u0002']) {
        assert.match(renderSceneTree(parseScene(text)), /No nodes found/);
    }
});

test('caps the rendering of a huge scene', () => {
    const lines = ['[gd_scene format=3]', '[node name="Root" type="Node"]'];
    for (let i = 0; i < 3000; i++) {
        lines.push(`[node name="Child${i}" type="Node2D" parent="."]`);
    }
    const scene = parseScene(lines.join('\n'));
    assert.equal(scene.nodes.length, 3001);
    const text = renderSceneTree(scene);
    assert.ok(text.length <= 6000, `length ${text.length}`);
    assert.match(text, /\[truncated: \d+ more lines; the scene has 3001 nodes\]$/);
});
