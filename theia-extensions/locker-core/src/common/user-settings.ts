/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/**
 * Settings that guard the user (what the agent may do without asking, what it may spend, whether its commands
 * see API keys) must not be changeable by a file inside the project: a cloned project could ship that file,
 * and the agent could write it. These helpers work out a setting's value from the places only the user controls.
 */

/** A setting's value in each place it can be set, the way Theia's preference service reports it. */
export interface ScopedSettingValues<T = unknown> {
    defaultValue?: T;
    /** From the user's own settings. */
    globalValue?: T;
    /** From the project: its settings files or its workspace file. */
    workspaceValue?: T;
    workspaceFolderValue?: T;
    /** Given on the command line when the app was started. */
    sessionValue?: T;
}

/**
 * What a setting is worth when the project has no say: the product's default, then the user's own settings,
 * then what the app was started with. Values that are lists of named entries are combined entry by entry,
 * the later place winning, like the preference service does; any other value is taken from the last place
 * that sets it.
 */
export function userLevelValue<T>(values: ScopedSettingValues<T> | undefined): T | undefined {
    return combine(userSettingsValue(values), values?.sessionValue);
}

/** The same without the command line: what is, or should be, in the user's settings file. */
export function userSettingsValue<T>(values: ScopedSettingValues<T> | undefined): T | undefined {
    return combine(values?.defaultValue, values?.globalValue);
}

/** A copy of the values in which the project sets nothing. */
export function withoutProjectValues<V extends ScopedSettingValues>(values: V): V {
    return { ...values, workspaceValue: undefined, workspaceFolderValue: undefined };
}

function combine<T>(lower: T | undefined, higher: T | undefined): T | undefined {
    if (higher === undefined) {
        return lower;
    }
    if (!isRecord(lower) || !isRecord(higher)) {
        return higher;
    }
    const combined: Record<string, unknown> = {};
    for (const [key, value] of [...Object.entries(lower), ...Object.entries(higher)]) {
        // Settings are plain data: a name that would reach into the object itself is not one of them.
        if (!RESERVED_NAMES.has(key)) {
            combined[key] = combine(combined[key], value);
        }
    }
    return combined as T;
}

const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
