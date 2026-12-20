/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { Event } from '@theia/core';

export const LockerChatStarters = Symbol('LockerChatStarters');

/**
 * Example requests offered in an empty chat. Other Locker extensions add theirs by binding an implementation
 * to `LockerChatStarters` (the biome the user is in is one).
 */
export interface LockerChatStarters {
    /** Fires when the examples have changed. */
    readonly onDidChange?: Event<void>;
    /** A few short requests, most useful first. They are put into the chat input, not sent. */
    getStarters(): readonly string[];
}
