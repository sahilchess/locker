// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folderName, indefiniteArticle } from '../../src/common/biome-text.js';

test('the article fits how the name is said', () => {
    assert.equal(indefiniteArticle('FRC'), 'an');
    assert.equal(indefiniteArticle('Godot'), 'a');
    assert.equal(indefiniteArticle('General'), 'a');
    assert.equal(indefiniteArticle('Arduino'), 'an');
    assert.equal(indefiniteArticle('Unity'), 'an', 'a simple rule: vowels take "an"');
    assert.equal(indefiniteArticle('ROS 2'), 'an');
    assert.equal(indefiniteArticle('VEX'), 'a');
    assert.equal(indefiniteArticle('Flutter'), 'a');
    assert.equal(indefiniteArticle(''), 'a');
});

test('the folder name is the last name of the path', () => {
    assert.equal(folderName('/home/me/robot-2027'), 'robot-2027');
    assert.equal(folderName('/home/me/robot-2027/'), 'robot-2027');
    assert.equal(folderName('C:\\Users\\me\\My Game'), 'My Game');
    assert.equal(folderName('/'), '/');
    assert.equal(folderName(''), '');
});
