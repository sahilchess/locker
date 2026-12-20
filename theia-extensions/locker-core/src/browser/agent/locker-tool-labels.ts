/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { Disposable } from '@theia/core';
import { injectable } from '@theia/core/shared/inversify';
import { describeToolCall, hasToolLabel, ToolLabel, ToolLabelSpec } from '../../common/tool-labels.js';

/**
 * The plain-language names of the agent's steps: "Read src/main.ts" instead of "Ran getFileContent(…)".
 * Biomes register names for their own tools here.
 */
@injectable()
export class LockerToolLabels {

    protected readonly extra = new Map<string, ToolLabelSpec>();

    register(toolName: string, spec: ToolLabelSpec): Disposable {
        this.extra.set(toolName, spec);
        return Disposable.create(() => {
            if (this.extra.get(toolName) === spec) {
                this.extra.delete(toolName);
            }
        });
    }

    /** Whether Locker has its own way of naming this tool. Other tools keep Theia's rendering. */
    knows(toolName: string | undefined): boolean {
        return hasToolLabel(toolName, this.extra);
    }

    describe(toolName: string | undefined, argString: string | undefined): ToolLabel {
        return describeToolCall(toolName, argString, this.extra);
    }
}
