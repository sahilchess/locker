// SPDX-License-Identifier: MIT

import { ApiClass, ApiConstant, ApiMethod, ApiParam, ApiProperty, ApiSignal } from './apiModel.js';
import { docToPlainText } from './docMarkup.js';
import { XmlElement, childOf, childrenOf, parseXml } from './xmlScan.js';

/** Descriptions sit indented inside the XML; remove the indentation shared by all lines. */
function dedentDoc(text: string): string {
    const lines = text.split('\n');
    const indents = lines.filter(line => line.trim() !== '').map(line => /^\t*/.exec(line)![0].length);
    const common = indents.length > 0 ? Math.min(...indents) : 0;
    return lines.map(line => line.slice(common)).join('\n').trim();
}

function description(element: XmlElement | undefined): string | undefined {
    const text = element ? docToPlainText(dedentDoc(element.text)) : '';
    return text === '' ? undefined : text;
}

/** GDScript spells enum-typed values by the enum's name, so prefer it over the underlying `int`. */
function typeOf(element: XmlElement | undefined): string {
    return element?.attributes.enum ?? element?.attributes.type ?? 'void';
}

function paramsOf(element: XmlElement): ApiParam[] {
    // Godot 3 calls them <argument>.
    return [...childrenOf(element, 'param'), ...childrenOf(element, 'argument')]
        .sort((a, b) => Number(a.attributes.index ?? 0) - Number(b.attributes.index ?? 0))
        .map(param => ({ name: param.attributes.name ?? '', type: typeOf(param), default: param.attributes.default }));
}

function methodOf(element: XmlElement): ApiMethod {
    return {
        name: element.attributes.name ?? '',
        returnType: typeOf(childOf(element, 'return')),
        qualifiers: element.attributes.qualifiers,
        params: paramsOf(element),
        description: description(childOf(element, 'description'))
    };
}

function propertyOf(element: XmlElement): ApiProperty {
    return {
        name: element.attributes.name ?? '',
        type: typeOf(element),
        default: element.attributes.default,
        setter: element.attributes.setter || undefined,
        getter: element.attributes.getter || undefined,
        description: description(element)
    };
}

function signalOf(element: XmlElement): ApiSignal {
    return {
        name: element.attributes.name ?? '',
        params: paramsOf(element),
        description: description(childOf(element, 'description'))
    };
}

function constantOf(element: XmlElement): ApiConstant {
    return {
        name: element.attributes.name ?? '',
        value: element.attributes.value ?? '',
        enum: element.attributes.enum,
        description: description(element)
    };
}

/** Reads one class reference file (`doc/classes/Node.xml`). Undefined if it is not a `<class>` document. */
export function parseClassXml(xml: string): ApiClass | undefined {
    const root = parseXml(xml);
    if (!root || root.tag !== 'class' || !root.attributes.name) {
        return undefined;
    }
    const list = (group: string, item: string): XmlElement[] => childrenOf(childOf(root, group), item);
    return {
        name: root.attributes.name,
        inherits: root.attributes.inherits || undefined,
        brief: description(childOf(root, 'brief_description')),
        description: description(childOf(root, 'description')),
        methods: list('methods', 'method').map(methodOf),
        constructors: list('constructors', 'constructor').map(methodOf),
        // `overrides` entries only restate an inherited property with another default.
        properties: list('members', 'member').filter(member => !member.attributes.overrides).map(propertyOf),
        signals: list('signals', 'signal').map(signalOf),
        constants: list('constants', 'constant').map(constantOf),
        annotations: list('annotations', 'annotation').map(methodOf)
    };
}
