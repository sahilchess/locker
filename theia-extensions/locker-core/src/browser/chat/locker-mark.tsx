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
 * Locker's mark: a locker door with vents and a handle, the shapes of the app icon (`scripts/make-icon.py`)
 * drawn as a single-color line glyph. It takes the color of the text around it, so it sits quietly in any theme.
 */
export function LockerMark(props: LockerMarkProps): React.ReactElement {
    const size = props.size ?? 64;
    return <svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512' width={size} height={size} className={props.className} role='img' aria-label='Locker'>
        <rect x='148' y='84' width='216' height='344' rx='30' fill='none' stroke='currentColor' strokeWidth='26' />
        <g fill='currentColor'>
            <rect x='190' y='136' width='132' height='14' rx='7' />
            <rect x='190' y='166' width='132' height='14' rx='7' />
            <rect x='190' y='196' width='132' height='14' rx='7' />
            <rect x='300' y='262' width='20' height='64' rx='10' />
        </g>
    </svg>;
}
