// SPDX-License-Identifier: MIT

/** Shape of the cached API index built from the installed Godot's class reference. */

export interface ApiParam {
    name: string;
    type: string;
    default?: string;
}

export interface ApiMethod {
    name: string;
    returnType: string;
    /** Space-separated doc qualifiers: `const`, `static`, `virtual`, `vararg`. */
    qualifiers?: string;
    params: ApiParam[];
    description?: string;
}

export interface ApiProperty {
    name: string;
    type: string;
    default?: string;
    setter?: string;
    getter?: string;
    description?: string;
}

export interface ApiSignal {
    name: string;
    params: ApiParam[];
    description?: string;
}

export interface ApiConstant {
    name: string;
    value: string;
    /** Enum the constant belongs to, if any. */
    enum?: string;
    description?: string;
}

export interface ApiClass {
    name: string;
    inherits?: string;
    brief?: string;
    description?: string;
    methods: ApiMethod[];
    /** Only built-in value types such as `Vector2` have these. */
    constructors: ApiMethod[];
    properties: ApiProperty[];
    signals: ApiSignal[];
    constants: ApiConstant[];
    /** GDScript annotations (`@export`...), only on the `@GDScript` pseudo-class. */
    annotations: ApiMethod[];
}

export interface ApiIndexData {
    /** Bumped whenever the shape or the text conversion changes, so old caches are rebuilt. */
    format: number;
    /** Raw `--version` output of the Godot the index was exported from. */
    godotVersion: string;
    /** False when only signatures could be exported (descriptions need `--dump-extension-api-with-docs`). */
    hasDescriptions: boolean;
    classes: ApiClass[];
}

export const API_INDEX_FORMAT = 1;
