// SPDX-License-Identifier: MIT

/**
 * Reader for Godot's text formats (`project.godot`, `.tscn`, `.tres`): `[section]` headers
 * followed by `key = value` lines, where a value is a Godot literal that may span lines.
 * Values are kept as raw text; only the pieces the tools need are decoded.
 */

export interface GodotSection {
    /** Header without the brackets, e.g. `application` or `node name="Player" type="Node2D"`. Empty for lines before the first header. */
    header: string;
    /** `key = value` entries in file order. */
    entries: Array<[key: string, value: string]>;
}

const OPENERS = '([{';
const CLOSERS = ')]}';

/** Index just past the string literal whose opening quote is at `start`. */
function skipString(text: string, start: number): number {
    let i = start + 1;
    while (i < text.length) {
        if (text[i] === '\\') {
            i += 2;
        } else if (text[i] === '"') {
            return i + 1;
        } else {
            i++;
        }
    }
    return text.length;
}

/**
 * Index where the literal starting at `start` ends: the first character outside any string
 * or bracket for which `isEnd` is true, or an unmatched closing bracket.
 */
function scanValue(text: string, start: number, isEnd: (ch: string) => boolean): number {
    let depth = 0;
    let i = start;
    while (i < text.length) {
        const ch = text[i];
        if (ch === '"') {
            i = skipString(text, i);
            continue;
        }
        if (OPENERS.includes(ch)) {
            depth++;
        } else if (CLOSERS.includes(ch)) {
            if (depth === 0) {
                break;
            }
            depth--;
        } else if (depth === 0 && isEnd(ch)) {
            break;
        }
        i++;
    }
    return i;
}

const isNewline = (ch: string): boolean => ch === '\n';
const isSpace = (ch: string): boolean => ch === ' ' || ch === '\t' || ch === '\n';

export function parseGodotSections(source: string): GodotSection[] {
    const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const sections: GodotSection[] = [];
    let current: GodotSection = { header: '', entries: [] };
    let i = 0;
    while (i < text.length) {
        let lineEnd = text.indexOf('\n', i);
        if (lineEnd < 0) {
            lineEnd = text.length;
        }
        const first = text.slice(i, lineEnd).trimStart()[0];
        if (first === undefined || first === ';') {
            i = lineEnd + 1;
        } else if (first === '[') {
            const open = text.indexOf('[', i);
            // Headers are single-line; a missing `]` must not swallow the rest of the file.
            const close = Math.min(scanValue(text, open + 1, () => false), lineEnd);
            if (current.header !== '' || current.entries.length > 0) {
                sections.push(current);
            }
            current = { header: text.slice(open + 1, close).trim(), entries: [] };
            i = lineEnd + 1;
        } else {
            const equals = text.indexOf('=', i);
            if (equals < 0 || equals > lineEnd) {
                // Not a `key = value` line: skip it rather than fail on an odd file.
                i = lineEnd + 1;
                continue;
            }
            const valueEnd = scanValue(text, equals + 1, isNewline);
            current.entries.push([text.slice(i, equals).trim(), text.slice(equals + 1, valueEnd).trim()]);
            // An unmatched closing bracket stops the scan mid-line; drop the rest of that line.
            const next = text.indexOf('\n', valueEnd);
            i = next < 0 ? text.length : next + 1;
        }
    }
    if (current.header !== '' || current.entries.length > 0) {
        sections.push(current);
    }
    return sections;
}

/** Splits a header such as `node name="A" parent="." groups=["x"]` into its tag and raw attribute values. */
export function parseHeader(header: string): { tag: string; attributes: Record<string, string> } {
    const tagMatch = /^\s*([^\s=]+)/.exec(header);
    const tag = tagMatch ? tagMatch[1] : '';
    const attributes: Record<string, string> = {};
    let i = tagMatch ? tagMatch[0].length : 0;
    while (i < header.length) {
        const equals = header.indexOf('=', i);
        if (equals < 0) {
            break;
        }
        const key = header.slice(i, equals).trim();
        let valueStart = equals + 1;
        while (valueStart < header.length && isSpace(header[valueStart])) {
            valueStart++;
        }
        const valueEnd = scanValue(header, valueStart, isSpace);
        if (key) {
            attributes[key] = header.slice(valueStart, valueEnd);
        }
        i = Math.max(valueEnd, valueStart + 1);
    }
    return { tag, attributes };
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '\'': '\'' };

function decodeString(body: string): string {
    return body.replace(/\\(u[0-9a-fA-F]{4}|.)/gs, (_all, code: string) =>
        code.length === 5 ? String.fromCharCode(parseInt(code.slice(1), 16)) : ESCAPES[code] ?? code);
}

/** Decodes a string literal (`"text"`, `&"name"`, `^"path"`). Returns undefined for any other value. */
export function parseStringLiteral(raw: string | undefined): string | undefined {
    const match = raw === undefined ? undefined : /^[&^]?"((?:[^"\\]|\\.)*)"$/s.exec(raw.trim());
    return match ? decodeString(match[1]) : undefined;
}

/** Every string literal inside a value, e.g. the items of `PackedStringArray("4.7", "Mobile")` or `["a", "b"]`. */
export function parseStringList(raw: string | undefined): string[] {
    const items: string[] = [];
    for (const match of (raw ?? '').matchAll(/"((?:[^"\\]|\\.)*)"/gs)) {
        items.push(decodeString(match[1]));
    }
    return items;
}

/** The id inside `ExtResource("1_abc")` / `SubResource("x")` (Godot 3 writes the id without quotes). */
export function parseResourceRef(raw: string | undefined): { kind: 'ExtResource' | 'SubResource'; id: string } | undefined {
    const match = raw === undefined ? undefined : /^(ExtResource|SubResource)\(\s*"?([^")\s]+)"?\s*\)$/.exec(raw.trim());
    return match ? { kind: match[1] as 'ExtResource' | 'SubResource', id: match[2] } : undefined;
}
