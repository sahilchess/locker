// SPDX-License-Identifier: MIT

/**
 * A pragmatic, brace-aware scan of Java source text: enough to list the public types of a file and
 * their members with signatures and Javadoc. It is not a Java parser; odd formatting may be skipped.
 */

export type JavaTypeKind = 'class' | 'interface' | 'enum' | 'record' | 'annotation';
export type JavaMemberKind = 'constructor' | 'method' | 'field' | 'constant' | 'component' | 'type';

export interface JavaMember {
    /** `constant` is an enum constant, `component` a record component, `type` a nested type. */
    kind: JavaMemberKind;
    name: string;
    /** Declaration without annotations, comments or body. */
    signature: string;
    /** Raw Javadoc comment, if any. */
    javadoc?: string;
    deprecated: boolean;
}

export interface JavaType {
    kind: JavaTypeKind;
    name: string;
    /** `Outer.Inner` for nested types. */
    path: string;
    signature: string;
    javadoc?: string;
    deprecated: boolean;
    /** Names after `extends` / `implements`, without generics. */
    supertypes: string[];
    /** False for private or package-private types (and anything nested in one). */
    isPublicApi: boolean;
    /** Public and protected members only. */
    members: JavaMember[];
}

export interface JavaFile {
    packageName?: string;
    /** Non-static imports, e.g. `org.wpilib.math.util.MathUtil` or `java.util.*`. */
    imports: string[];
    /** Top-level and nested types in source order. */
    types: JavaType[];
}

interface Range {
    start: number;
    end: number;
}

interface MaskedSource {
    /** Source with comments and string/char literals blanked out, so braces and keywords can be trusted. */
    code: string;
    /** Source with only comments blanked out. Same length as `code`, so offsets line up. */
    noComments: string;
    javadocs: Range[];
}

// Character codes, so the scan can compare numbers instead of allocating one-character strings.
const SLASH = 47;
const STAR = 42;
const QUOTE = 34;
const APOSTROPHE = 39;
const BACKSLASH = 92;
const NEWLINE = 10;
const OPEN_PAREN = 40;
const CLOSE_PAREN = 41;
const OPEN_BRACE = 123;
const CLOSE_BRACE = 125;
const SEMICOLON = 59;

function blank(text: string): string {
    return text.replace(/[^\n]/g, ' ');
}

function maskSource(text: string): MaskedSource {
    const code: string[] = [];
    const noComments: string[] = [];
    const javadocs: Range[] = [];
    const length = text.length;
    let copiedUpTo = 0;
    let i = 0;
    const emit = (end: number, isComment: boolean): void => {
        const plain = text.slice(copiedUpTo, i);
        const hidden = blank(text.slice(i, end));
        code.push(plain, hidden);
        noComments.push(plain, isComment ? hidden : text.slice(i, end));
        copiedUpTo = i = end;
    };
    // Finds the end of a quoted literal that starts at `i`; an unterminated one stops at the line end.
    const literalEnd = (quote: number): number => {
        let end = i + 1;
        while (end < length) {
            const ch = text.charCodeAt(end);
            if (ch === BACKSLASH) {
                end += 2;
            } else if (ch === quote) {
                return end + 1;
            } else if (ch === NEWLINE) {
                return end;
            } else {
                end++;
            }
        }
        return length;
    };
    while (i < length) {
        const ch = text.charCodeAt(i);
        const next = text.charCodeAt(i + 1);
        if (ch === SLASH && next === SLASH) {
            const lineEnd = text.indexOf('\n', i);
            emit(lineEnd === -1 ? length : lineEnd, true);
        } else if (ch === SLASH && next === STAR) {
            const close = text.indexOf('*/', i + 2);
            const end = close === -1 ? length : close + 2;
            // "/**/" is an empty comment, not Javadoc.
            if (text.charCodeAt(i + 2) === STAR && end - i > 4) {
                javadocs.push({ start: i, end });
            }
            emit(end, true);
        } else if (ch === QUOTE && text.startsWith('"""', i)) {
            const close = text.indexOf('"""', i + 3);
            emit(close === -1 ? length : close + 3, false);
        } else if (ch === QUOTE || ch === APOSTROPHE) {
            emit(literalEnd(ch), false);
        } else {
            i++;
        }
    }
    code.push(text.slice(copiedUpTo));
    noComments.push(text.slice(copiedUpTo));
    return { code: code.join(''), noComments: noComments.join(''), javadocs };
}

function collapse(text: string): string {
    // Also closes the gaps that wrapped parameter lists leave: "foo( int a, int b )" -> "foo(int a, int b)".
    return text.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')').trim();
}

interface Annotation extends Range {
    name: string;
}

/** Finds `@Name` and `@Name(...)` in masked code. `@interface` is a declaration keyword, not an annotation. */
function findAnnotations(code: string): Annotation[] {
    const annotations: Annotation[] = [];
    const pattern = /@\s*([A-Za-z_$][\w$.]*)/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(code))) {
        if (match[1] === 'interface') {
            continue;
        }
        let end = pattern.lastIndex;
        let argsStart = end;
        while (argsStart < code.length && /\s/.test(code[argsStart])) {
            argsStart++;
        }
        if (code[argsStart] === '(') {
            let depth = 0;
            for (end = argsStart; end < code.length; end++) {
                if (code[end] === '(') {
                    depth++;
                } else if (code[end] === ')' && --depth === 0) {
                    end++;
                    break;
                }
            }
        }
        annotations.push({ start: match.index, end, name: match[1] });
        pattern.lastIndex = end;
    }
    return annotations;
}

function removeRanges(text: string, ranges: Range[]): string {
    let result = '';
    let position = 0;
    for (const range of ranges) {
        result += text.slice(position, range.start) + ' ';
        position = range.end;
    }
    return result + text.slice(position);
}

/** Splits on commas that are not nested in brackets. Angle brackets only count when `generics` is set. */
function splitTopLevel(text: string, generics: boolean): Range[] {
    const parts: Range[] = [];
    let depth = 0;
    let angle = 0;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '(' || ch === '[' || ch === '{') {
            depth++;
        } else if (ch === ')' || ch === ']' || ch === '}') {
            depth--;
        } else if (generics && ch === '<') {
            angle++;
        } else if (generics && ch === '>') {
            angle--;
        } else if (ch === ',' && depth === 0 && angle === 0) {
            parts.push({ start, end: i });
            start = i + 1;
        }
    }
    parts.push({ start, end: text.length });
    return parts;
}

function stripGenerics(text: string): string {
    let current = text;
    for (let previous = ''; previous !== current;) {
        previous = current;
        current = current.replace(/<[^<>]*>/g, ' ');
    }
    return current;
}

function typeNames(list: string | undefined): string[] {
    return list ? list.split(',').map(name => name.trim()).filter(Boolean) : [];
}

/** True for `int x = ...` style text: an `=` that comes before any parenthesis. */
function hasInitializer(bare: string): boolean {
    const equals = bare.indexOf('=');
    const paren = bare.indexOf('(');
    return equals !== -1 && (paren === -1 || equals < paren);
}

interface Declaration {
    /** Masked code without annotations. */
    bare: string;
    signature: string;
    javadoc?: string;
    deprecated: boolean;
}

interface Scope {
    type: JavaType;
    /** True while still inside the constant list at the top of an enum body. */
    inEnumConstants: boolean;
}

const TYPE_HEADER = /(?:^|\s)(class|interface|enum|record|@\s*interface)\s+([A-Za-z_$][\w$]*)/;
const IDENTIFIER_BEFORE_PAREN = /([A-Za-z_$][\w$]*)\s*\(/;
const TRAILING_IDENTIFIER = /([A-Za-z_$][\w$]*)\s*(?:\[\s*\]\s*)*$/;
const MAX_FIELD_INITIALIZER = 80;

export function scanJavaSource(text: string): JavaFile {
    const { code, noComments, javadocs } = maskSource(text);
    const file: JavaFile = { imports: [], types: [] };
    const stack: Scope[] = [];

    const describe = (from: number, to: number): Declaration => {
        let start = from;
        while (start < to && code.charCodeAt(start) <= 32) {
            start++;
        }
        const annotations = findAnnotations(code.slice(start, to));
        let javadoc: Range | undefined;
        for (const candidate of javadocs) {
            if (candidate.start >= start) {
                break;
            }
            if (candidate.start >= from) {
                javadoc = candidate;
            }
        }
        return {
            bare: removeRanges(code.slice(start, to), annotations),
            signature: collapse(removeRanges(noComments.slice(start, to), annotations)),
            javadoc: javadoc ? text.slice(javadoc.start, javadoc.end) : undefined,
            deprecated: annotations.some(annotation => /(^|\.)Deprecated$/.test(annotation.name))
        };
    };

    const isVisible = (modifiers: string, owner: JavaType): boolean => {
        if (!owner.isPublicApi) {
            return false;
        }
        const implicitlyPublic = owner.kind === 'interface' || owner.kind === 'annotation';
        return /\b(public|protected)\b/.test(modifiers) || (implicitlyPublic && !/\bprivate\b/.test(modifiers));
    };

    const addMember = (owner: JavaType, kind: JavaMemberKind, name: string, declaration: Declaration, signature = declaration.signature): void => {
        owner.members.push({ kind, name, signature, javadoc: declaration.javadoc, deprecated: declaration.deprecated });
    };

    const openType = (declaration: Declaration, parent: JavaType | undefined): JavaType | undefined => {
        const header = TYPE_HEADER.exec(declaration.bare);
        // Only modifiers may come before the keyword; anything else means this is not a type declaration.
        if (!header || !/^[a-z\s-]*$/.test(declaration.bare.slice(0, header.index))) {
            return undefined;
        }
        const keyword = header[1].replace(/\s+/g, '');
        const kind: JavaTypeKind = keyword === '@interface' ? 'annotation' : keyword as JavaTypeKind;
        const name = header[2];
        const modifiers = declaration.bare.slice(0, header.index);
        const nestedInInterface = parent !== undefined && (parent.kind === 'interface' || parent.kind === 'annotation');
        const tail = stripGenerics(declaration.bare.slice(header.index + header[0].length));
        const componentsEnd = kind === 'record' ? tail.indexOf(')') : -1;
        const clauses = collapse(tail.slice(componentsEnd + 1));
        const extended = /\bextends\s+([\w$.,\s]+?)(?=\s+(?:implements|permits)\b|$)/.exec(clauses);
        const implemented = /\bimplements\s+([\w$.,\s]+?)(?=\s+permits\b|$)/.exec(clauses);
        const type: JavaType = {
            kind,
            name,
            path: parent ? `${parent.path}.${name}` : name,
            signature: declaration.signature,
            javadoc: declaration.javadoc,
            deprecated: declaration.deprecated,
            supertypes: [...typeNames(extended ? extended[1] : undefined), ...typeNames(implemented ? implemented[1] : undefined)],
            isPublicApi: (parent ? parent.isPublicApi : true) && (/\b(public|protected)\b/.test(modifiers) || (nestedInInterface && !/\bprivate\b/.test(modifiers))),
            members: []
        };
        file.types.push(type);
        if (parent && type.isPublicApi) {
            addMember(parent, 'type', name, declaration);
        }
        if (kind === 'record' && type.isPublicApi) {
            // Record components become public accessor methods: `record Gains(double kp)` has `kp()`.
            const open = declaration.bare.indexOf('(', header.index);
            const close = declaration.bare.indexOf(')', open);
            if (open !== -1 && close !== -1) {
                const components = declaration.bare.slice(open + 1, close);
                for (const part of splitTopLevel(components, true)) {
                    const component = collapse(components.slice(part.start, part.end));
                    const componentName = TRAILING_IDENTIFIER.exec(component);
                    if (componentName) {
                        const signature = `${component} (record component, read with ${componentName[1]}())`;
                        type.members.push({ kind: 'component', name: componentName[1], signature, deprecated: false });
                    }
                }
            }
        }
        return type;
    };

    const addCallable = (owner: JavaType, declaration: Declaration): void => {
        const name = IDENTIFIER_BEFORE_PAREN.exec(declaration.bare);
        if (name && isVisible(declaration.bare.slice(0, name.index), owner)) {
            addMember(owner, name[1] === owner.name ? 'constructor' : 'method', name[1], declaration);
        }
    };

    const addField = (owner: JavaType, declaration: Declaration): void => {
        const equals = declaration.bare.indexOf('=');
        const beforeInitializer = equals === -1 ? declaration.bare : declaration.bare.slice(0, equals);
        const name = TRAILING_IDENTIFIER.exec(beforeInitializer.trimEnd());
        if (!name || !isVisible(beforeInitializer, owner)) {
            return;
        }
        let signature = declaration.signature;
        const signatureEquals = signature.indexOf('=');
        // Keep short constant values; elide long ones and anything with a body (array, lambda, anonymous class).
        // The masked text is checked for the brace so that a "{" inside a string literal does not count.
        if (signatureEquals !== -1 && (signature.length - signatureEquals > MAX_FIELD_INITIALIZER || declaration.bare.includes('{', equals))) {
            signature = `${signature.slice(0, signatureEquals + 1)} ...`;
        }
        addMember(owner, 'field', name[1], declaration, signature);
    };

    const addStatementMember = (owner: JavaType, from: number, to: number): void => {
        const declaration = describe(from, to);
        if (!declaration.bare.trim()) {
            return;
        }
        if (hasInitializer(declaration.bare) || !declaration.bare.includes('(')) {
            addField(owner, declaration);
        } else {
            addCallable(owner, declaration);
        }
    };

    const addEnumConstants = (owner: JavaType, from: number, to: number): void => {
        if (!owner.isPublicApi) {
            return;
        }
        for (const part of splitTopLevel(code.slice(from, to), false)) {
            const declaration = describe(from + part.start, from + part.end);
            const name = /^\s*([A-Za-z_$][\w$]*)/.exec(declaration.bare);
            if (name) {
                addMember(owner, 'constant', name[1], declaration, name[1]);
            }
        }
    };

    const readTopLevelStatement = (from: number, to: number): void => {
        const statement = collapse(code.slice(from, to));
        const packageMatch = /^package\s+([\w$.]+)$/.exec(statement);
        const importMatch = /^import\s+([\w$.]+(?:\.\*)?)$/.exec(statement);
        if (packageMatch) {
            file.packageName = packageMatch[1];
        } else if (importMatch) {
            file.imports.push(importMatch[1]);
        }
    };

    const closingBrace = (open: number): number => {
        let depth = 0;
        for (let i = open; i < code.length; i++) {
            const ch = code.charCodeAt(i);
            if (ch === OPEN_BRACE) {
                depth++;
            } else if (ch === CLOSE_BRACE && --depth === 0) {
                return i;
            }
        }
        return code.length - 1;
    };

    let statementStart = 0;
    let parenDepth = 0;
    for (let i = 0; i < code.length; i++) {
        const ch = code.charCodeAt(i);
        if (ch === OPEN_PAREN) {
            parenDepth++;
        } else if (ch === CLOSE_PAREN) {
            parenDepth = Math.max(0, parenDepth - 1);
        }
        // Braces and semicolons inside parentheses belong to annotation values or lambdas, not to the type body.
        if (parenDepth > 0 || (ch !== SEMICOLON && ch !== OPEN_BRACE && ch !== CLOSE_BRACE)) {
            continue;
        }
        const scope = stack.length > 0 ? stack[stack.length - 1] : undefined;
        if (ch === SEMICOLON) {
            if (!scope) {
                readTopLevelStatement(statementStart, i);
            } else if (scope.inEnumConstants) {
                addEnumConstants(scope.type, statementStart, i);
                scope.inEnumConstants = false;
            } else {
                addStatementMember(scope.type, statementStart, i);
            }
        } else if (ch === OPEN_BRACE) {
            if (scope && scope.inEnumConstants) {
                // Body of an enum constant: skip it, the constant list continues after it.
                i = closingBrace(i);
                continue;
            }
            const declaration = describe(statementStart, i);
            const type = openType(declaration, scope ? scope.type : undefined);
            if (type) {
                stack.push({ type, inEnumConstants: type.kind === 'enum' });
            } else if (scope && hasInitializer(declaration.bare)) {
                // Array initializer, lambda or anonymous class in a field: skip it, the field ends at its `;`.
                i = closingBrace(i);
                continue;
            } else {
                if (scope && declaration.bare.includes('(')) {
                    addCallable(scope.type, declaration);
                }
                i = closingBrace(i);
            }
        } else {
            if (scope && scope.inEnumConstants) {
                addEnumConstants(scope.type, statementStart, i);
            }
            stack.pop();
        }
        statementStart = i + 1;
        parenDepth = 0;
    }
    return file;
}
