// SPDX-License-Identifier: MIT

import { blend } from './color-utils.js';
import { LockerTheme } from './theme-types.js';

/** One TextMate rule, as in the `tokenColors` of a VS Code color theme. */
export interface TokenColorRule {
    name?: string;
    scope: string | string[];
    settings: {
        foreground?: string;
        fontStyle?: string;
    };
}

/**
 * Syntax colors as TextMate rules. Only the theme's own colors are used: the seven `code` colors, plus `ui.text`,
 * `ui.muted` and the status colors where no code color fits. Colors are flattened onto the background, because
 * Monaco ignores alpha in token colors.
 *
 * The most specific scope wins, whatever the order of the rules. Bare `meta.*` wrappers are avoided on purpose: they
 * span whole expressions, so a color or font style on them leaks into everything inside.
 */
export function toTokenColors(theme: LockerTheme): TokenColorRule[] {
    const background = blend(theme.ui.background, theme.base === 'light' ? '#ffffff' : '#000000');
    const solid = (color: string): string => blend(color, background);
    const { code, ui } = theme;
    const keyword = solid(code.keyword);
    const string = solid(code.string);
    const comment = solid(code.comment);
    const fn = solid(code.function);
    const type = solid(code.type);
    const number = solid(code.number);
    const variable = solid(code.variable);
    const text = solid(ui.text);
    const muted = solid(ui.muted);

    return [
        {
            name: 'Variables',
            scope: ['variable', 'support.variable', 'entity.name.variable', 'meta.definition.variable.name'],
            settings: { foreground: variable }
        },
        {
            name: 'Parameters',
            scope: ['variable.parameter', 'entity.name.variable.parameter'],
            settings: { foreground: variable, fontStyle: 'italic' }
        },
        {
            name: 'Properties and object keys',
            scope: ['variable.other.property', 'variable.other.object.property', 'variable.other.member', 'support.variable.property', 'meta.object-literal.key'],
            settings: { foreground: variable }
        },
        {
            name: 'Punctuation: separators, brackets and braces',
            scope: [
                'punctuation.separator', 'punctuation.terminator', 'punctuation.accessor', 'punctuation.section', 'punctuation.definition.block',
                'punctuation.definition.parameters', 'punctuation.definition.arguments', 'punctuation.definition.typeparameters', 'meta.brace'
            ],
            settings: { foreground: text }
        },
        {
            name: 'Comments and docstrings',
            scope: ['comment', 'punctuation.definition.comment', 'string.quoted.docstring', 'string.quoted.docstring punctuation.definition.string'],
            settings: { foreground: comment, fontStyle: 'italic' }
        },
        {
            name: 'Strings',
            scope: ['string', 'punctuation.definition.string', 'meta.preprocessor.string'],
            settings: { foreground: string }
        },
        {
            name: 'Code embedded in strings and in Markdown code blocks',
            scope: ['meta.embedded', 'meta.template.expression', 'meta.interpolation'],
            settings: { foreground: text }
        },
        {
            name: 'Escapes, placeholders and regular expressions',
            scope: ['constant.character.escape', 'constant.other.placeholder', 'constant.character.format.placeholder', 'string.regexp'],
            settings: { foreground: number }
        },
        {
            name: 'Numbers and constants',
            scope: [
                'constant.numeric', 'constant.language', 'constant.character', 'constant.other', 'support.constant',
                'variable.other.enummember', 'keyword.other.unit', 'meta.preprocessor.numeric'
            ],
            settings: { foreground: number }
        },
        {
            name: 'Keywords, storage and operators',
            scope: [
                'keyword', 'keyword.control', 'keyword.operator', 'storage', 'storage.type', 'storage.modifier',
                'punctuation.definition.template-expression', 'punctuation.section.embedded', 'meta.preprocessor', 'entity.name.function.preprocessor'
            ],
            settings: { foreground: keyword }
        },
        {
            name: 'Language variables: this, self, super',
            scope: ['variable.language'],
            settings: { foreground: keyword, fontStyle: 'italic' }
        },
        {
            name: 'Java import and package paths',
            scope: ['storage.modifier.import.java', 'storage.modifier.package.java', 'variable.language.wildcard.java'],
            settings: { foreground: text }
        },
        {
            name: 'Functions and methods',
            scope: ['entity.name.function', 'entity.name.method', 'entity.name.command', 'support.function', 'variable.function', 'meta.function-call.generic'],
            settings: { foreground: fn }
        },
        {
            name: 'Types, classes and namespaces',
            scope: [
                'entity.name.type', 'entity.name.class', 'entity.name.namespace', 'entity.name.scope-resolution', 'entity.other.inherited-class',
                'support.type', 'support.class', 'support.other.namespace', 'storage.type.primitive', 'storage.type.built-in',
                // The Java, C#, Groovy and Go grammars mark type names as storage, which would otherwise read as keywords.
                'storage.type.java', 'storage.type.generic.java', 'storage.type.object.array.java', 'storage.type.primitive.java',
                'storage.type.primitive.array.java', 'storage.type.token.java', 'storage.type.cs', 'storage.type.generic.cs',
                'storage.type.groovy', 'storage.type.generic.groovy', 'storage.type.primitive.groovy',
                'storage.type.numeric.go', 'storage.type.boolean.go', 'storage.type.string.go', 'storage.type.byte.go', 'storage.type.error.go'
            ],
            settings: { foreground: type }
        },
        {
            name: 'Decorators and annotations',
            scope: [
                'entity.name.function.decorator', 'punctuation.decorator', 'punctuation.definition.decorator', 'meta.decorator variable.other.readwrite',
                'meta.decorator entity.name.function', 'storage.type.annotation', 'punctuation.definition.annotation'
            ],
            settings: { foreground: type }
        },
        {
            name: 'Property names in JSON, YAML, TOML and CSS',
            scope: ['support.type.property-name', 'support.type.vendored.property-name', 'entity.name.tag.yaml'],
            settings: { foreground: fn }
        },
        {
            name: 'HTML and XML tags',
            scope: ['entity.name.tag'],
            settings: { foreground: keyword }
        },
        {
            name: 'Tag brackets',
            scope: ['punctuation.definition.tag', 'meta.tag punctuation.separator.key-value'],
            settings: { foreground: muted }
        },
        {
            name: 'HTML and XML attributes, CSS classes and ids',
            scope: ['entity.other.attribute-name'],
            settings: { foreground: type, fontStyle: 'italic' }
        },
        {
            name: 'Markdown headings',
            scope: ['markup.heading', 'entity.name.section', 'punctuation.definition.heading'],
            settings: { foreground: fn, fontStyle: 'bold' }
        },
        {
            name: 'Markdown bold',
            scope: ['markup.bold', 'punctuation.definition.bold'],
            settings: { foreground: number, fontStyle: 'bold' }
        },
        {
            name: 'Markdown italic',
            scope: ['markup.italic', 'punctuation.definition.italic'],
            settings: { foreground: keyword, fontStyle: 'italic' }
        },
        {
            name: 'Markdown strikethrough',
            scope: ['markup.strikethrough'],
            settings: { fontStyle: 'strikethrough' }
        },
        {
            name: 'Markdown code',
            scope: ['markup.inline.raw', 'markup.raw', 'markup.fenced_code.block'],
            settings: { foreground: string }
        },
        {
            name: 'Markdown quotes',
            scope: ['markup.quote', 'punctuation.definition.quote.begin'],
            settings: { foreground: comment, fontStyle: 'italic' }
        },
        {
            name: 'Markdown links',
            scope: ['markup.underline.link', 'string.other.link', 'constant.other.reference.link'],
            settings: { foreground: fn }
        },
        {
            name: 'Markdown list markers',
            scope: ['punctuation.definition.list.begin'],
            settings: { foreground: keyword }
        },
        {
            name: 'Markdown horizontal rules',
            scope: ['meta.separator'],
            settings: { foreground: muted }
        },
        {
            name: 'Diff: added',
            scope: ['markup.inserted', 'punctuation.definition.inserted'],
            settings: { foreground: solid(ui.success) }
        },
        {
            name: 'Diff: removed',
            scope: ['markup.deleted', 'punctuation.definition.deleted'],
            settings: { foreground: solid(ui.error) }
        },
        {
            name: 'Diff: changed',
            scope: ['markup.changed', 'punctuation.definition.changed'],
            settings: { foreground: solid(ui.warning) }
        },
        {
            name: 'Diff: file and range headers',
            scope: ['meta.diff.header', 'meta.diff.range', 'meta.diff.index'],
            settings: { foreground: fn }
        },
        {
            name: 'Invalid',
            scope: ['invalid', 'invalid.illegal'],
            settings: { foreground: solid(ui.error) }
        },
        {
            name: 'Deprecated',
            scope: ['invalid.deprecated'],
            settings: { foreground: muted, fontStyle: 'strikethrough' }
        }
    ];
}
