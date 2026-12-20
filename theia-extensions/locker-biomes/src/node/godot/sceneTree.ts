// SPDX-License-Identifier: MIT

import { parseGodotSections, parseHeader, parseResourceRef, parseStringList, parseStringLiteral } from './godotText.js';

export interface SceneNode {
    name: string;
    /** Node class. Undefined when the node comes from another scene (instanced or inherited). */
    type?: string;
    /** Parent path exactly as written in the file (`.` is the root). Undefined for the root node. */
    parent?: string;
    /** Path from the scene root, as used by `get_node()`; `.` for the root itself. */
    path: string;
    /** `res://` path of the attached script, or `(built-in script)`. */
    script?: string;
    /** `res://` path of the scene this node is an instance of. */
    instance?: string;
    groups: string[];
    /** True when the node can be reached as `%Name` (`unique_name_in_owner`). */
    uniqueName: boolean;
    /** True when this file only refers to the node; it is declared inside an instanced scene. */
    external: boolean;
    /** Remaining properties as raw Godot literals. */
    properties: Record<string, string>;
    children: SceneNode[];
}

export interface SceneConnection {
    signal: string;
    /** Node paths relative to the scene root. */
    from: string;
    to: string;
    method: string;
}

export interface ParsedScene {
    uid?: string;
    root?: SceneNode;
    /** Every node in file order, including placeholders for nodes of instanced scenes. */
    nodes: SceneNode[];
    connections: SceneConnection[];
}

interface ExternalResource {
    type?: string;
    path?: string;
}

function newNode(name: string, path: string, parent: string | undefined, external: boolean): SceneNode {
    return { name, path, parent, groups: [], uniqueName: false, external, properties: {}, children: [] };
}

/** Parses the text of a `.tscn` file. Never throws; sections it does not understand are skipped. */
export function parseScene(text: string): ParsedScene {
    const scene: ParsedScene = { nodes: [], connections: [] };
    const resources = new Map<string, ExternalResource>();
    const byPath = new Map<string, SceneNode>();
    const resourcePath = (raw: string | undefined): string | undefined => {
        const ref = parseResourceRef(raw);
        return ref?.kind === 'ExtResource' ? resources.get(ref.id)?.path : undefined;
    };

    /** Finds a node by path, creating placeholders for nodes that live in an instanced scene. */
    const nodeAt = (nodePath: string): SceneNode | undefined => {
        if (nodePath === '.') {
            return scene.root;
        }
        const existing = byPath.get(nodePath);
        if (existing || !scene.root) {
            return existing;
        }
        const slash = nodePath.lastIndexOf('/');
        const parentPath = slash < 0 ? '.' : nodePath.slice(0, slash);
        const placeholder = newNode(nodePath.slice(slash + 1), nodePath, parentPath, true);
        nodeAt(parentPath)?.children.push(placeholder);
        byPath.set(nodePath, placeholder);
        scene.nodes.push(placeholder);
        return placeholder;
    };

    for (const section of parseGodotSections(text)) {
        const { tag, attributes } = parseHeader(section.header);
        const attribute = (name: string): string | undefined => parseStringLiteral(attributes[name]);

        if (tag === 'gd_scene') {
            scene.uid = attribute('uid');
        } else if (tag === 'ext_resource') {
            // Godot 3 writes `id=1`, Godot 4 writes `id="1_abc"`.
            const id = attribute('id') ?? attributes.id;
            if (id !== undefined) {
                resources.set(id, { type: attribute('type'), path: attribute('path') });
            }
        } else if (tag === 'node') {
            const name = attribute('name');
            const parent = attribute('parent');
            // Skip what Godot itself would reject: a node without a name, or a second root.
            if (name === undefined || (parent === undefined && scene.root)) {
                continue;
            }
            const nodePath = parent === undefined ? '.' : parent === '.' ? name : `${parent}/${name}`;
            // A placeholder exists already if an earlier section used this node as a parent.
            const placeholder = byPath.get(nodePath);
            const node = placeholder ?? newNode(name, nodePath, parent, false);
            node.type = attribute('type');
            node.instance = resourcePath(attributes.instance) ?? attribute('instance_placeholder');
            // No type and no instance: the section only overrides a node of an instanced scene.
            node.external = node.type === undefined && node.instance === undefined;
            node.groups = parseStringList(attributes.groups);
            for (const [key, value] of section.entries) {
                if (key === 'script') {
                    node.script = resourcePath(value) ?? (parseResourceRef(value) ? '(built-in script)' : undefined);
                } else if (key === 'unique_name_in_owner') {
                    node.uniqueName = value === 'true';
                } else {
                    node.properties[key] = value;
                }
            }
            if (placeholder) {
                continue;
            }
            if (parent === undefined) {
                scene.root = node;
            } else {
                nodeAt(parent)?.children.push(node);
                byPath.set(nodePath, node);
            }
            scene.nodes.push(node);
        } else if (tag === 'connection') {
            scene.connections.push({
                signal: attribute('signal') ?? '?',
                from: attribute('from') ?? '.',
                to: attribute('to') ?? '.',
                method: attribute('method') ?? '?'
            });
        }
    }
    return scene;
}

function describeNode(node: SceneNode): string {
    const kind = node.instance
        ? `instance of ${node.instance}`
        : node.type ?? 'defined in the instanced scene';
    const extras: string[] = [];
    if (node.script) {
        extras.push(`script: ${node.script}`);
    }
    if (node.groups.length > 0) {
        extras.push(`groups: ${node.groups.join(', ')}`);
    }
    return `${node.uniqueName ? '%' : ''}${node.name} (${kind})${extras.length > 0 ? `  [${extras.join('; ')}]` : ''}`;
}

/**
 * Renders the node tree as indented text, one node per line, followed by the signal
 * connections saved in the scene. Output is cut at `maxChars` with a note.
 */
export function renderSceneTree(scene: ParsedScene, maxChars = 6000): string {
    if (!scene.root) {
        return 'No nodes found: this does not look like a Godot scene (.tscn) file.';
    }
    const rootName = scene.root.name;
    const lines: string[] = [];
    const visit = (node: SceneNode, depth: number): void => {
        lines.push(`${'  '.repeat(depth)}${describeNode(node)}`);
        node.children.forEach(child => visit(child, depth + 1));
    };
    visit(scene.root, 0);

    if (scene.connections.length > 0) {
        const label = (nodePath: string): string => (nodePath === '.' ? rootName : nodePath);
        lines.push('', 'Signal connections:');
        for (const connection of scene.connections) {
            lines.push(`  ${label(connection.from)}.${connection.signal} -> ${label(connection.to)}.${connection.method}()`);
        }
    }

    // Room is kept for the truncation note so the result never exceeds maxChars.
    let used = 100;
    const kept: string[] = [];
    for (const line of lines) {
        if (used + line.length + 1 > maxChars) {
            kept.push(`[truncated: ${lines.length - kept.length} more lines; the scene has ${scene.nodes.length} nodes]`);
            break;
        }
        kept.push(line);
        used += line.length + 1;
    }
    return kept.join('\n');
}
