// SPDX-License-Identifier: MIT

import { ApiClass } from './apiModel.js';
import { docToPlainText } from './docMarkup.js';

/**
 * `--doctool` run against an installed Godot writes signatures but empty descriptions (the
 * text only exists in Godot's source tree). The descriptions the editor ships with can be
 * dumped separately as `extension_api.json`; this copies them onto the XML-derived classes.
 */

type Json = Record<string, unknown>;

function list(value: unknown): Json[] {
    return Array.isArray(value) ? value.filter((item): item is Json => typeof item === 'object' && Boolean(item)) : [];
}

function text(value: unknown): string | undefined {
    const plain = typeof value === 'string' ? docToPlainText(value) : '';
    return plain === '' ? undefined : plain;
}

interface Describable {
    name: string;
    description?: string;
}

function describe(targets: Describable[], sources: Json[]): number {
    const byName = new Map(targets.map(target => [target.name, target]));
    let applied = 0;
    for (const source of sources) {
        const target = typeof source.name === 'string' ? byName.get(source.name) : undefined;
        const description = text(source.description);
        if (target && description && !target.description) {
            target.description = description;
            applied++;
        }
    }
    return applied;
}

const enumValues = (enums: unknown): Json[] => list(enums).flatMap(entry => list(entry.values));

/** Fills in missing descriptions from a parsed `extension_api.json`. Returns how many were added. */
export function applyExtensionApiDocs(classes: Map<string, ApiClass>, api: unknown): number {
    if (typeof api !== 'object' || !api) {
        return 0;
    }
    const root = api as Json;
    let applied = 0;

    for (const source of [...list(root.classes), ...list(root.builtin_classes)]) {
        const target = typeof source.name === 'string' ? classes.get(source.name) : undefined;
        if (!target) {
            continue;
        }
        target.brief ??= text(source.brief_description);
        target.description ??= text(source.description);
        applied += describe(target.methods, list(source.methods));
        // Engine classes call them properties, built-in types call them members.
        applied += describe(target.properties, [...list(source.properties), ...list(source.members)]);
        applied += describe(target.signals, list(source.signals));
        applied += describe(target.constants, [...list(source.constants), ...enumValues(source.enums)]);

        // Constructors all share the class name, so match them by their argument types.
        const bySignature = new Map(list(source.constructors).map(constructor =>
            [list(constructor.arguments).map(argument => String(argument.type)).join(','), constructor]));
        for (const constructor of target.constructors) {
            const description = text(bySignature.get(constructor.params.map(param => param.type).join(','))?.description);
            if (description && !constructor.description) {
                constructor.description = description;
                applied++;
            }
        }
    }

    const globals = classes.get('@GlobalScope');
    if (globals) {
        applied += describe(globals.methods, list(root.utility_functions));
        applied += describe(globals.constants, [...list(root.global_constants), ...enumValues(root.global_enums)]);
    }
    return applied;
}
