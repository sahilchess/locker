/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { Event } from '@theia/core';
import * as React from '@theia/core/shared/react';

export const LockerStartSection = Symbol('LockerStartSection');

/**
 * A block on Locker's start screen, between the main buttons and the recent projects. Extensions add one by
 * binding an implementation to `LockerStartSection` (the biome picker is one).
 */
export interface LockerStartSection {
    readonly id: string;
    /** Lower numbers come first. */
    readonly order: number;
    /** Fires when the section should be drawn again. */
    readonly onDidChange?: Event<void>;
    render(): React.ReactNode;
}
