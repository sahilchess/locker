// SPDX-License-Identifier: MIT

// Turns raw Javadoc comments into plain text the model can read cheaply.

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
    return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
        if (code[0] !== '#') {
            return ENTITIES[code.toLowerCase()] ?? whole;
        }
        const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    });
}

function inlineTags(text: string): string {
    return text
        // {@link Foo#bar(int) label} -> label, {@link Foo#bar} -> Foo.bar
        .replace(/\{@(?:link|linkplain)\s+([^\s}]+)\s*([^}]*)\}/g, (_whole, target: string, label: string) =>
            label.trim() || target.replace(/^#/, '').replace(/#/g, '.'))
        .replace(/\{@(?:code|literal|value)\s*([^}]*)\}/g, '$1')
        .replace(/\{@inheritDoc\}/g, '(same as the overridden method)');
}

function plainText(text: string): string {
    const withoutHtml = inlineTags(text)
        .replace(/<\/?(?:p|br|ul|ol|pre|blockquote|h\d|table|tr)\b[^>]*>/gi, '\n')
        .replace(/<li\b[^>]*>/gi, '\n- ')
        .replace(/<\/?[a-z][^>]*>/gi, '');
    return decodeEntities(withoutHtml);
}

function collapse(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
}

interface ParsedJavadoc {
    description: string;
    /** Block tags such as `@param kp The proportional coefficient.`, one per entry. */
    tags: string[];
}

function parseJavadoc(raw: string): ParsedJavadoc {
    const body = raw
        .replace(/^\s*\/\*+/, '')
        .replace(/\*+\/\s*$/, '')
        .split(/\r?\n/)
        .map(line => line.replace(/^\s*\*+ ?/, ''))
        .join('\n');
    // Block tags start a line with "@"; everything before the first one is the description.
    const parts = body.split(/\n(?=\s*@[a-zA-Z])/);
    const startsWithTag = /^\s*@[a-zA-Z]/.test(parts[0]);
    const description = startsWithTag ? '' : parts[0];
    return {
        description: plainText(description).split(/\n\s*\n|\n(?=- )/).map(collapse).filter(Boolean).join('\n'),
        tags: (startsWithTag ? parts : parts.slice(1)).map(tag => collapse(plainText(tag))).filter(Boolean)
    };
}

function clip(text: string, maxChars: number): string {
    return text.length <= maxChars ? text : `${text.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

/** First sentence of the description, for one-line class summaries. */
export function javadocSummary(raw: string | undefined, maxChars = 240): string {
    if (!raw) {
        return '';
    }
    const { description } = parseJavadoc(raw);
    const firstParagraph = description.split('\n')[0] ?? '';
    const sentence = /^[\s\S]*?[.!?](?=\s|$)/.exec(firstParagraph);
    return clip(sentence ? sentence[0] : firstParagraph, maxChars);
}

/** Description plus `@param` / `@return` / `@throws` / `@deprecated` lines, clipped to `maxChars`. */
export function javadocText(raw: string | undefined, maxChars = 700): string {
    if (!raw) {
        return '';
    }
    const { description, tags } = parseJavadoc(raw);
    const kept = tags.filter(tag => /^@(param|return|returns|throws|exception|deprecated|see)\b/.test(tag));
    return clip([description, ...kept].filter(Boolean).join('\n'), maxChars);
}
