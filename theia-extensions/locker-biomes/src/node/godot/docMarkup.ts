// SPDX-License-Identifier: MIT

/**
 * Converts the BBCode-like markup of Godot's class reference into plain text a model can
 * read: `[code]x[/code]` becomes `x` in backticks, `[method foo]` becomes `foo()`, and so on.
 */

const DOCS_URL = 'https://docs.godotengine.org/en/stable';

// [tag name] references. The value says whether to add call parentheses.
const REFERENCE_TAGS: Record<string, boolean> = {
    method: true, constructor: true,
    member: false, signal: false, constant: false, enum: false, param: false,
    annotation: false, theme_item: false, operator: false
};

function dedent(code: string): string {
    const lines = code.replace(/^\n+|\s+$/g, '').split('\n');
    const indents = lines.filter(line => line.trim() !== '').map(line => /^\t*/.exec(line)![0].length);
    const common = indents.length > 0 ? Math.min(...indents) : 0;
    return lines.map(line => line.slice(common)).join('\n');
}

export function docToPlainText(markup: string | undefined): string {
    if (!markup) {
        return '';
    }
    let text = markup.replace(/\r\n?/g, '\n').trim();

    // Code is lifted out first so that `array[0]` inside it is never read as markup.
    const blocks: string[] = [];
    const stash = (rendered: string): string => `\u0000${blocks.push(rendered) - 1}\u0000`;
    const fence = (code: string, language: string): string => stash(`\n\`\`\`${language}\n${dedent(code)}\n\`\`\`\n`);

    text = text.replace(/\[codeblocks\]([\s\S]*?)\[\/codeblocks\]/g, (_all, inner: string) => {
        // Only the GDScript variant is kept; the C# one says the same thing twice as long.
        const gdscript = /\[gdscript[^\]]*\]([\s\S]*?)\[\/gdscript\]/.exec(inner);
        return gdscript ? fence(gdscript[1], 'gdscript') : '';
    });
    text = text.replace(/\[codeblock([^\]]*)\]([\s\S]*?)\[\/codeblock\]/g, (_all, options: string, code: string) =>
        fence(code, /lang=(\w+)/.exec(options)?.[1] ?? 'gdscript'));
    // [lb] and [rb] are how the docs write literal brackets, also inside code spans.
    text = text.replace(/\[code[^\]]*\]([\s\S]*?)\[\/code\]/g, (_all, code: string) =>
        stash(`\`${code.replace(/\[lb\]/g, '[').replace(/\[rb\]/g, ']')}\``));

    text = text
        .replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/g, '$2 ($1)')
        .replace(/\[\/?url\]/g, '')
        .replace(/\$DOCS_URL/g, DOCS_URL)
        .replace(/\[([a-z_]+) ([^\]]+)\]/g, (all, tag: string, name: string) =>
            tag in REFERENCE_TAGS ? `\`${name}${REFERENCE_TAGS[tag] ? '()' : ''}\`` : all)
        .replace(/\[br\]/g, '\n')
        .replace(/\[lb\]/g, '[')
        .replace(/\[rb\]/g, ']')
        .replace(/\[\/?(?:b|i|u|s|kbd|center|color|font|img)(?:[ =][^\]]*)?\]/g, '')
        // What is left in brackets is a type link: [Node2D], [@GlobalScope], [float].
        .replace(/\[([A-Z@][A-Za-z0-9_@.]*|float|int|bool)\]/g, '$1');

    text = text.replace(/\u0000(\d+)\u0000/g, (_all, index: string) => blocks[Number(index)]);
    return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Cuts text to at most `max` characters, preferring the end of a sentence or line, and marks the cut. */
export function trimText(text: string, max: number): string {
    if (text.length <= max) {
        return text;
    }
    const slice = text.slice(0, max);
    const boundary = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('.\n'), slice.lastIndexOf('\n'));
    const cut = boundary > max * 0.5 ? slice.slice(0, boundary + 1) : slice;
    // Never leave a code fence open.
    const fences = cut.match(/```/g)?.length ?? 0;
    return `${cut.trimEnd()}${fences % 2 === 1 ? '\n```' : ''} [...]`;
}

/** First sentence of a description, for one-line summaries. */
export function firstSentence(text: string, max = 160): string {
    const line = text.split('\n', 1)[0];
    const end = line.search(/\.(\s|$)/);
    const sentence = end >= 0 ? line.slice(0, end + 1) : line;
    return sentence.length > max ? `${sentence.slice(0, max - 3).trimEnd()}...` : sentence;
}
