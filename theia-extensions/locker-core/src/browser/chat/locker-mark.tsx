/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import * as React from '@theia/core/shared/react';

export interface LockerMarkProps {
    /** Width and height in px. */
    size?: number;
    className?: string;
}

/**
 * Locker's mark: a locker door with vents, a handle and a spark. The same shapes as the app icon
 * (`scripts/make-icon.py`), drawn with flat fills so it can sit on any background and follow the accent color.
 */
export function LockerMark(props: LockerMarkProps): React.ReactElement {
    const size = props.size ?? 64;
    return <svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512' width={size} height={size} className={props.className} role='img' aria-label='Locker'>
        <rect width='512' height='512' rx='112' fill='#141b33' />
        <rect x='148' y='84' width='216' height='344' rx='26' fill='var(--locker-accent, #3dd6ab)' />
        <g fill='#141b33'>
            <rect x='184' y='128' width='144' height='14' rx='7' />
            <rect x='184' y='158' width='144' height='14' rx='7' />
            <rect x='184' y='188' width='144' height='14' rx='7' />
            <rect x='306' y='262' width='20' height='64' rx='10' />
            <path d='M214 296 L223.6 326.4 L254 336 L223.6 345.6 L214 376 L204.4 345.6 L174 336 L204.4 326.4 Z' />
        </g>
    </svg>;
}
