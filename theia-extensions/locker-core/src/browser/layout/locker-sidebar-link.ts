/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

export const LockerSidebarLink = Symbol('LockerSidebarLink');

/**
 * One entry in the list of links at the bottom of Locker's sidebar (Providers & keys, Themes, Settings…).
 * Any extension can add one by binding an implementation to `LockerSidebarLink`.
 */
export interface LockerSidebarLink {
    readonly id: string;
    readonly label: string;
    /** CSS classes of the icon, usually `codicon('name')`. */
    readonly iconClass: string;
    /** The command the link runs. The link is hidden while that command is not registered or not enabled. */
    readonly commandId: string;
    /** Lower numbers come first. */
    readonly order: number;
    /** A longer explanation shown as a tooltip. */
    readonly tooltip?: string;
}
