// SPDX-License-Identifier: MIT

/**
 * Minimal XML reader for Godot's class reference files, which are machine-written and
 * regular: elements, double-quoted attributes, text, the five standard entities. No CDATA,
 * namespaces or DTDs. Not a general XML parser.
 */

export interface XmlElement {
    tag: string;
    attributes: Record<string, string>;
    children: XmlElement[];
    /** Text directly inside this element, entities decoded, not trimmed. */
    text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: '\'' };

export function decodeXmlEntities(text: string): string {
    if (!text.includes('&')) {
        return text;
    }
    return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (all, name: string) => {
        if (name.startsWith('#x')) {
            return String.fromCodePoint(parseInt(name.slice(2), 16));
        }
        if (name.startsWith('#')) {
            return String.fromCodePoint(Number(name.slice(1)));
        }
        return ENTITIES[name] ?? all;
    });
}

// Comment | processing instruction | tag (closing slash, name, attributes, self-closing slash).
const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
const ATTRIBUTE = /([^\s=]+)\s*=\s*"([^"]*)"/g;

/** Returns the root element, or undefined if the text has none. */
export function parseXml(xml: string): XmlElement | undefined {
    const top: XmlElement = { tag: '', attributes: {}, children: [], text: '' };
    const stack: XmlElement[] = [top];
    let last = 0;
    for (const token of xml.matchAll(TOKEN)) {
        const current = stack[stack.length - 1];
        if (token.index > last) {
            current.text += decodeXmlEntities(xml.slice(last, token.index));
        }
        last = token.index + token[0].length;
        const [, closing, tag, rawAttributes, selfClosing] = token;
        if (tag === undefined) {
            continue;
        }
        if (closing) {
            // Tolerate a stray closing tag instead of popping the synthetic top element.
            if (stack.length > 1) {
                stack.pop();
            }
            continue;
        }
        const element: XmlElement = { tag, attributes: {}, children: [], text: '' };
        for (const attribute of rawAttributes.matchAll(ATTRIBUTE)) {
            element.attributes[attribute[1]] = decodeXmlEntities(attribute[2]);
        }
        current.children.push(element);
        if (!selfClosing) {
            stack.push(element);
        }
    }
    return top.children[0];
}

export function childrenOf(element: XmlElement | undefined, tag: string): XmlElement[] {
    return element ? element.children.filter(child => child.tag === tag) : [];
}

export function childOf(element: XmlElement | undefined, tag: string): XmlElement | undefined {
    return element?.children.find(child => child.tag === tag);
}
