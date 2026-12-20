// SPDX-License-Identifier: MIT

import type { GodotApiIndex } from './apiIndex.js';
import { ApiClass, ApiMethod, ApiParam } from './apiModel.js';
import { firstSentence, trimText } from './docMarkup.js';
import { parseGodotVersion } from './godotExecutable.js';

export const API_OUTPUT_LIMIT = 6000;

type MemberKind = 'method' | 'constructor' | 'property' | 'signal' | 'constant' | 'enum' | 'annotation';

interface Member {
    owner: ApiClass;
    kind: MemberKind;
    name: string;
    signature: string;
    description?: string;
    /** Extra line, e.g. that the name is really a property's setter. */
    note?: string;
}

function formatParams(params: ApiParam[], vararg: boolean): string {
    const parts = params.map(param => `${param.name}: ${param.type}${param.default === undefined ? '' : ` = ${param.default}`}`);
    if (vararg) {
        parts.push('...');
    }
    return parts.join(', ');
}

/** GDScript-style signature, e.g. `add_child(node: Node, force_readable_name: bool = false) -> void`. */
export function methodSignature(method: ApiMethod, withReturn = true): string {
    const qualifiers = (method.qualifiers ?? '').split(' ');
    const flags = qualifiers.filter(qualifier => qualifier === 'static' || qualifier === 'virtual');
    return `${method.name}(${formatParams(method.params, qualifiers.includes('vararg'))})`
        + (withReturn ? ` -> ${method.returnType}` : '')
        + (flags.length > 0 ? ` [${flags.join(', ')}]` : '');
}

function enumNames(owner: ApiClass): string[] {
    return [...new Set(owner.constants.map(constant => constant.enum).filter((name): name is string => name !== undefined))];
}

function enumMember(owner: ApiClass, enumName: string): Member {
    const values = owner.constants.filter(constant => constant.enum === enumName);
    return {
        owner,
        kind: 'enum',
        name: enumName.slice(enumName.lastIndexOf('.') + 1),
        signature: `enum ${enumName} { ${values.map(value => `${value.name} = ${value.value}`).join(', ')} }`,
        description: values.filter(value => value.description)
            .map(value => `${value.name}: ${firstSentence(value.description!, 240)}`).join('\n') || undefined
    };
}

/** Everything a class declares itself, plus one entry per property accessor (`get_x`/`set_x`). */
function membersOf(owner: ApiClass): Member[] {
    const members: Member[] = [];
    for (const method of owner.methods) {
        members.push({ owner, kind: 'method', name: method.name, signature: methodSignature(method), description: method.description });
    }
    for (const constructor of owner.constructors) {
        members.push({ owner, kind: 'constructor', name: constructor.name, signature: methodSignature(constructor, false), description: constructor.description });
    }
    for (const property of owner.properties) {
        const signature = `${property.name}: ${property.type}${property.default === undefined ? '' : ` = ${property.default}`}`;
        members.push({ owner, kind: 'property', name: property.name, signature, description: property.description });
        for (const accessor of [property.setter, property.getter]) {
            if (accessor) {
                const role = accessor === property.setter ? 'setter' : 'getter';
                const note = `${accessor}() is the ${role} of this property. GDScript normally reads and assigns \`${property.name}\` directly.`;
                members.push({ owner, kind: 'property', name: accessor, signature, description: property.description, note });
            }
        }
    }
    for (const signal of owner.signals) {
        members.push({ owner, kind: 'signal', name: signal.name, signature: `${signal.name}(${formatParams(signal.params, false)})`, description: signal.description });
    }
    for (const constant of owner.constants) {
        const signature = `${constant.name} = ${constant.value}${constant.enum ? `  (enum ${constant.enum})` : ''}`;
        members.push({ owner, kind: 'constant', name: constant.name, signature, description: constant.description });
    }
    for (const name of enumNames(owner)) {
        members.push(enumMember(owner, name));
    }
    for (const annotation of owner.annotations) {
        members.push({ owner, kind: 'annotation', name: annotation.name, signature: methodSignature(annotation, false), description: annotation.description });
    }
    return members;
}

const memberTables = new WeakMap<GodotApiIndex, Map<string, Member[]>>();

/** Every member of every class by name; built on the first search that needs it. */
function allMembers(index: GodotApiIndex): Map<string, Member[]> {
    let table = memberTables.get(index);
    if (!table) {
        table = new Map();
        for (const owner of index.classes.values()) {
            for (const member of membersOf(owner)) {
                const sameName = table.get(member.name);
                if (sameName) {
                    sameName.push(member);
                } else {
                    table.set(member.name, [member]);
                }
            }
        }
        memberTables.set(index, table);
    }
    return table;
}

/** `KinematicBody2D` -> kinematic, body, 2d; `is_on_floor` -> is, on, floor. */
function words(name: string): string[] {
    return (name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+[A-Za-z]?/g) ?? []).map(word => word.toLowerCase());
}

/** Names sharing the most words with the query, best first. Short words (`is`, `on`, `2d`) count half. */
function similarNames(query: string, candidates: Iterable<string>, limit: number): string[] {
    const wanted = words(query);
    const needle = query.toLowerCase();
    const scored: Array<{ name: string; score: number }> = [];
    for (const name of candidates) {
        const have = new Set(words(name));
        let score = wanted.reduce((sum, word) => sum + (have.has(word) ? (word.length > 2 ? 1 : 0.5) : 0), 0);
        if (needle.length >= 3 && name.toLowerCase().includes(needle)) {
            score += wanted.length;
        }
        if (score >= 1) {
            scored.push({ name, score });
        }
    }
    return scored
        .sort((a, b) => b.score - a.score || a.name.length - b.name.length || (a.name < b.name ? -1 : 1))
        .slice(0, limit)
        .map(entry => entry.name);
}

/** Cuts at a line boundary and says so, so the model knows the answer is incomplete. */
export function capText(text: string, maxChars: number, hint: string): string {
    if (text.length <= maxChars) {
        return text;
    }
    const notice = `\n[truncated at ${maxChars} characters. ${hint}]`;
    const room = Math.max(0, maxChars - notice.length);
    const lineEnd = text.lastIndexOf('\n', room);
    const cut = text.slice(0, lineEnd > room * 0.6 ? lineEnd : room);
    const openFence = (cut.match(/```/g)?.length ?? 0) % 2 === 1;
    return `${openFence ? cut.slice(0, cut.length - 4) + '\n```' : cut}${notice}`;
}

function renderMember(member: Member, descriptionBudget: number, requested?: ApiClass): string {
    const inherited = requested && requested !== member.owner ? `, inherited by ${requested.name}` : '';
    const lines = [`${member.owner.name}.${member.name}  (${member.kind}${inherited})`, `  ${member.signature}`];
    if (member.note) {
        lines.push(member.note);
    }
    if (member.description) {
        lines.push(trimText(member.description, descriptionBudget));
    }
    return lines.join('\n');
}

function renderMembers(members: Member[], maxChars: number, requested?: ApiClass): string {
    const detailed = members.slice(0, 12);
    const budget = Math.max(200, Math.min(2800, Math.floor((maxChars - 400) / detailed.length) - 160));
    const blocks = detailed.map(member => renderMember(member, budget, requested));
    if (members.length > detailed.length) {
        const rest = members.slice(detailed.length).map(member => `${member.owner.name}.${member.name}`);
        blocks.push(`Also defined on: ${rest.slice(0, 40).join(', ')}${rest.length > 40 ? `, ... (${rest.length - 40} more)` : ''}`);
    }
    return blocks.join('\n\n');
}

/** One line of names, cut at `budget` characters with a count of what was left out. */
function nameList(title: string, names: string[], budget: number): string {
    const shown: string[] = [];
    let used = 0;
    for (const name of names) {
        if (used + name.length + 2 > budget) {
            break;
        }
        shown.push(name);
        used += name.length + 2;
    }
    const more = names.length - shown.length;
    return `${title} (${names.length}): ${shown.join(', ')}${more > 0 ? `, ... (${more} more)` : ''}`;
}

function renderClass(index: GodotApiIndex, entry: ApiClass, maxChars: number): string {
    const ancestors = index.chain(entry).slice(1).map(ancestor => ancestor.name);
    const head = [`class ${entry.name}${ancestors.length > 0 ? `  (inherits ${ancestors.join(' < ')})` : ''}`];
    if (entry.brief) {
        head.push(entry.brief);
    }
    if (entry.description && entry.description !== entry.brief) {
        head.push('', trimText(entry.description, 700));
    }
    const foot = ['', `For one member's full documentation query "${entry.name}.<member>"`
        + (ancestors.length > 0 ? `; that also finds members inherited from ${ancestors[0]} and above, which are not listed here.` : '.')];

    const property = (item: { name: string; type: string; default?: string }): string =>
        `${item.name}: ${item.type}${item.default === undefined ? '' : ` = ${item.default}`}`;
    const enums = enumNames(entry);
    const plainConstants = entry.constants.filter(constant => !constant.enum);
    // Each group: title, full lines, bare names.
    const groups: Array<[string, string[], string[]]> = [
        ['Constructors', entry.constructors.map(constructor => methodSignature(constructor, false)), []],
        ['Methods', entry.methods.map(method => methodSignature(method)), entry.methods.map(method => method.name)],
        ['Properties', entry.properties.map(property), entry.properties.map(item => item.name)],
        ['Signals', entry.signals.map(signal => `${signal.name}(${formatParams(signal.params, false)})`), entry.signals.map(signal => signal.name)],
        ['Enums', enums.map(enumName => enumMember(entry, enumName).signature), enums],
        ['Constants', plainConstants.map(constant => `${constant.name} = ${constant.value}`), plainConstants.map(constant => constant.name)],
        ['Annotations', entry.annotations.map(annotation => methodSignature(annotation, false)), entry.annotations.map(annotation => annotation.name)]
    ];

    const full = [
        ...head,
        ...groups.filter(([, lines]) => lines.length > 0).flatMap(([title, lines]) => ['', `${title} (${lines.length}):`, ...lines.map(line => `  ${line}`)]),
        ...foot
    ].join('\n');
    if (full.length <= maxChars) {
        return full;
    }

    // Big classes (Node, Control) do not fit with full signatures: list names only. Short
    // groups are sized first so the room they leave goes to the long ones.
    const compact = groups.filter(([, , names]) => names.length > 0);
    let room = maxChars - [...head, ...foot].join('\n').length - 100;
    const budgets = new Map<string, number>();
    [...compact]
        .sort((a, b) => a[2].join(', ').length - b[2].join(', ').length)
        .forEach(([title, , names], position, sorted) => {
            const budget = Math.max(0, Math.min(names.join(', ').length + 2, Math.floor(room / (sorted.length - position)) - 60));
            budgets.set(title, budget);
            room -= budget + 60;
        });
    const text = [...head, ...compact.flatMap(([title, , names]) => ['', nameList(title, names, budgets.get(title) ?? 0)]), ...foot].join('\n');
    return capText(text, maxChars, `Query "${entry.name}.<member>" for details.`);
}

function normalizeQuery(raw: string): string {
    return raw.trim()
        .replace(/^[`'"]+|[`'"]+$/g, '')
        .replace(/\(.*\)\s*$/s, '')
        .replace(/::|#/g, '.')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Scene nodes first (what game scripts touch most), then alphabetical so the order is stable. */
function byRelevance(index: GodotApiIndex, members: Member[]): Member[] {
    const rank = (member: Member): number => (index.chain(member.owner).some(ancestor => ancestor.name === 'Node') ? 0 : 1);
    return [...members].sort((a, b) => rank(a) - rank(b) || (a.owner.name < b.owner.name ? -1 : a.owner.name > b.owner.name ? 1 : 0));
}

function findInChain(index: GodotApiIndex, entry: ApiClass, memberName: string): Member[] {
    const all = index.chain(entry).flatMap(membersOf);
    const exact = all.filter(member => member.name === memberName);
    return exact.length > 0 ? exact : all.filter(member => member.name.toLowerCase() === memberName.toLowerCase());
}

/**
 * Answers an API question from the index. Accepted forms: `Class`, `Class.member` (ancestors
 * are searched too), a bare member name (`is_on_floor`, `body_entered`), or loose words.
 * The result is plain text capped at `maxChars`.
 */
export function queryApi(index: GodotApiIndex, rawQuery: string, maxChars = API_OUTPUT_LIMIT): string {
    const version = `Godot ${parseGodotVersion(index.data.godotVersion)?.label ?? index.data.godotVersion}`;
    const preface = index.data.hasDescriptions ? `[${version} class reference]` : `[${version} class reference, signatures only]`;
    const hint = 'Narrow the query (e.g. "Class.member") for full details.';
    const answer = (body: string): string => capText(`${preface}\n${body}`, maxChars, hint);
    const classAnswer = (entry: ApiClass): string => `${preface}\n${renderClass(index, entry, maxChars - preface.length - 1)}`;

    let query = normalizeQuery(rawQuery);
    if (query === '') {
        return 'Give a class ("CharacterBody2D"), a member ("CharacterBody2D.move_and_slide") or a bare name ("is_on_floor").';
    }
    const parts = query.split(' ');
    if (parts.length === 2 && !query.includes('.') && index.findClass(parts[0])) {
        query = parts.join('.');
    }

    if (query.includes('.') && !query.includes(' ')) {
        const className = query.slice(0, query.indexOf('.'));
        const memberName = query.slice(query.lastIndexOf('.') + 1);
        const entry = index.findClass(className);
        if (entry && memberName !== '') {
            const found = findInChain(index, entry, memberName);
            if (found.length > 0) {
                return answer(renderMembers(found, maxChars, entry));
            }
            const chain = index.chain(entry);
            const similar = similarNames(memberName, new Set(chain.flatMap(membersOf).map(member => member.name)), 10);
            const elsewhere = byRelevance(index, allMembers(index).get(memberName) ?? []).slice(0, 8);
            return answer([
                `${entry.name} has no member named "${memberName}" in ${version}`
                + (chain.length > 1 ? ` (ancestors checked: ${chain.slice(1).map(ancestor => ancestor.name).join(', ')}).` : '.'),
                similar.length > 0 ? `Similar members of ${entry.name}: ${similar.join(', ')}` : '',
                elsewhere.length > 0 ? `"${memberName}" exists on: ${elsewhere.map(member => member.owner.name).join(', ')}` : ''
            ].filter(Boolean).join('\n'));
        }
        if (!entry) {
            const similar = similarNames(className, index.classes.keys(), 8);
            const elsewhere = byRelevance(index, allMembers(index).get(memberName) ?? []);
            return answer([
                `There is no class named "${className}" in ${version}.`,
                similar.length > 0 ? `Similar classes: ${similar.join(', ')}` : '',
                elsewhere.length > 0 ? `\n"${memberName}" exists on other classes:\n\n${renderMembers(elsewhere, maxChars - 600)}` : ''
            ].filter(Boolean).join('\n'));
        }
        query = className;
    }

    const exactClass = index.classes.get(query);
    if (exactClass) {
        return classAnswer(exactClass);
    }
    const members = allMembers(index);
    const exactMembers = members.get(query);
    const looseClass = index.findClass(query);
    if (exactMembers) {
        const also = looseClass ? `\n\n(${looseClass.name} is also a class: query "${looseClass.name}" for it.)` : '';
        return answer(renderMembers(byRelevance(index, exactMembers), maxChars - also.length) + also);
    }
    if (looseClass) {
        return classAnswer(looseClass);
    }
    const lower = query.toLowerCase();
    const looseMembers = [...members.entries()].filter(([name]) => name.toLowerCase() === lower).flatMap(([, found]) => found);
    if (looseMembers.length > 0) {
        return answer(renderMembers(byRelevance(index, looseMembers), maxChars));
    }

    const similarClasses = similarNames(query, index.classes.keys(), 10);
    const similarMembers = similarNames(query, members.keys(), 12)
        .map(name => `${byRelevance(index, members.get(name)!)[0].owner.name}.${name}`);
    return answer([
        `Nothing in ${version} is named "${query}". It may be from another Godot version, or misspelled.`,
        similarClasses.length > 0 ? `Similar classes: ${similarClasses.join(', ')}` : '',
        similarMembers.length > 0 ? `Similar members: ${similarMembers.join(', ')}` : ''
    ].filter(Boolean).join('\n'));
}
