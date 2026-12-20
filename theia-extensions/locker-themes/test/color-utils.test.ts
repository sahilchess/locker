// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    blend, contrastRatio, darken, ensureContrast, formatHex, isHexColor, lighten, mix, normalizeHex, parseHex, readableOn, relativeLuminance, withAlpha
} from '../src/common/color-utils.js';

function close(actual: number, expected: number, tolerance: number = 0.005): void {
    assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

test('isHexColor accepts #rgb, #rrggbb and #rrggbbaa only', () => {
    for (const color of ['#abc', '#ABC', '#a1b2c3', '#A1B2C3', '#a1b2c3d4']) {
        assert.equal(isHexColor(color), true, color);
    }
    for (const color of ['', '#', '#ab', '#abcd', '#abcde', '#abcdefg', '#abcdefabc', 'abc', 'red', 'rgb(0,0,0)', '#ggg', ' #abc', '#abc ', '#abc\n', 7, undefined, {}]) {
        assert.equal(isHexColor(color), false, String(color));
    }
});

test('parseHex reads short, long and alpha forms', () => {
    assert.deepEqual(parseHex('#abc'), { r: 170, g: 187, b: 204, a: 1 });
    assert.deepEqual(parseHex('#0A141E'), { r: 10, g: 20, b: 30, a: 1 });
    assert.deepEqual(parseHex('#ff000000'), { r: 255, g: 0, b: 0, a: 0 });
    close(parseHex('#11223380')!.a, 0.502);
    assert.equal(parseHex('red'), undefined);
    assert.equal(parseHex('#abcd'), undefined);
});

test('formatHex writes lowercase hex and drops a full alpha', () => {
    assert.equal(formatHex({ r: 255, g: 0, b: 170, a: 1 }), '#ff00aa');
    assert.equal(formatHex({ r: 255, g: 0, b: 170, a: 0.5 }), '#ff00aa80');
    assert.equal(formatHex({ r: 300, g: -5, b: 12.4, a: 2 }), '#ff000c');
    for (const color of ['#000000', '#ffffff', '#7c5cff', '#7c5cff55', '#01020304']) {
        assert.equal(formatHex(parseHex(color)!), color);
    }
});

test('normalizeHex gives one spelling per color', () => {
    assert.equal(normalizeHex('#ABC'), '#aabbcc');
    assert.equal(normalizeHex('#AABBCCFF'), '#aabbcc');
    assert.equal(normalizeHex('#AABBCC0F'), '#aabbcc0f');
    assert.equal(normalizeHex('blue'), undefined);
});

test('blend composites a see-through color over a background', () => {
    assert.equal(blend('#00000080', '#ffffff'), '#7f7f7f');
    assert.equal(blend('#ff0000', '#00ff00'), '#ff0000');
    assert.equal(blend('#ff000000', '#00ff00'), '#00ff00');
    assert.equal(blend('#ffffff80', '#00000080'), '#aaaaaac0');
});

test('mix, lighten, darken and withAlpha', () => {
    assert.equal(mix('#000000', '#ffffff', 0), '#000000');
    assert.equal(mix('#000000', '#ffffff', 1), '#ffffff');
    assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
    assert.equal(mix('#000000', '#ffffff', 7), '#ffffff');
    assert.equal(lighten('#000000', 0.5), '#808080');
    assert.equal(darken('#ffffff', 0.5), '#808080');
    assert.equal(lighten('#00000080', 1), '#ffffff80');
    assert.equal(withAlpha('#ff0000', 0.5), '#ff000080');
    assert.equal(withAlpha('#ff000080', 1), '#ff0000');
});

test('color helpers throw on anything that is not a hex color', () => {
    assert.throws(() => mix('red', '#ffffff', 0.5), TypeError);
    assert.throws(() => blend('#fff', 'url(javascript:alert(1))'), TypeError);
    assert.throws(() => contrastRatio('#fff', ''), TypeError);
});

test('relativeLuminance matches the WCAG reference values', () => {
    assert.equal(relativeLuminance('#000000'), 0);
    close(relativeLuminance('#ffffff'), 1, 1e-9);
    close(relativeLuminance('#ff0000'), 0.2126, 1e-4);
    close(relativeLuminance('#00ff00'), 0.7152, 1e-4);
    close(relativeLuminance('#0000ff'), 0.0722, 1e-4);
    close(relativeLuminance('#808080'), 0.2159, 1e-4);
});

test('contrastRatio matches known WCAG ratios', () => {
    close(contrastRatio('#000000', '#ffffff'), 21, 1e-9);
    close(contrastRatio('#ffffff', '#000000'), 21, 1e-9);
    close(contrastRatio('#fff', '#000'), 21, 1e-9);
    assert.equal(contrastRatio('#3a7bd5', '#3a7bd5'), 1);
    close(contrastRatio('#ff0000', '#ffffff'), 4.0);
    close(contrastRatio('#0000ff', '#ffffff'), 8.59);
    // The classic AA boundary: #767676 on white passes 4.5:1, #777777 does not.
    close(contrastRatio('#767676', '#ffffff'), 4.54);
    close(contrastRatio('#777777', '#ffffff'), 4.48);
    assert.ok(contrastRatio('#767676', '#ffffff') >= 4.5);
    assert.ok(contrastRatio('#777777', '#ffffff') < 4.5);
});

test('contrastRatio measures a see-through foreground as it is drawn', () => {
    assert.equal(contrastRatio('#00000080', '#ffffff'), contrastRatio(blend('#00000080', '#ffffff'), '#ffffff'));
    assert.equal(contrastRatio('#ffffff00', '#ffffff'), 1);
});

test('readableOn picks a label color that reaches AA', () => {
    assert.equal(readableOn('#000000'), '#ffffff');
    assert.equal(readableOn('#1f4e9c'), '#ffffff');
    assert.equal(readableOn('#ffff00'), '#000000');
    assert.equal(readableOn('#2f8fff', ['#ffffff', '#0a1424']), '#0a1424');
    for (const fill of ['#000000', '#ffffff', '#777777', '#7c5cff', '#2f8fff', '#6cc24a', '#ff8a1f', '#808080']) {
        assert.ok(contrastRatio(readableOn(fill), fill) >= 4.5, fill);
    }
});

test('ensureContrast leaves a readable color alone and fixes an unreadable one', () => {
    assert.equal(ensureContrast('#e6e6f0', '#0e0f14', 4.5), '#e6e6f0');
    const backgrounds = ['#000000', '#0e0f14', '#333333', '#777777', '#999999', '#fbf7ee', '#ffffff'];
    const colors = ['#000000', '#222222', '#676e95', '#7c5cff', '#808080', '#d29922', '#ffffff', '#7c5cff40'];
    for (const background of backgrounds) {
        for (const color of colors) {
            for (const ratio of [3, 4.5]) {
                const fixed = ensureContrast(color, background, ratio);
                assert.match(fixed, /^#[0-9a-f]{6}$/);
                assert.ok(contrastRatio(fixed, background) >= ratio, `${color} on ${background} at ${ratio} gave ${fixed}`);
            }
        }
    }
});
