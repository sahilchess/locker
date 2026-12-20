/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ShellExecutionRequest, ShellExecutionResult, ShellExecutionServer } from '@theia/ai-terminal/lib/common/shell-execution-server';
import { OS, PreferenceService } from '@theia/core';
import { COMMANDS_SEE_PROVIDER_KEYS_PREFERENCE, withoutProviderKeys } from '../../common/provider-env.js';

/**
 * Stands between the agent's shell tool and the backend that runs the command, and takes the AI provider
 * keys out of the command's environment unless the user has allowed them. The approval card still shows the
 * command exactly as the agent wrote it.
 */
export class LockerShellGuard implements ShellExecutionServer {

    constructor(
        protected readonly remote: ShellExecutionServer,
        protected readonly preferences: PreferenceService
    ) { }

    execute(request: ShellExecutionRequest): Promise<ShellExecutionResult> {
        const keepKeys = this.preferences.get<boolean>(COMMANDS_SEE_PROVIDER_KEYS_PREFERENCE, false) === true;
        // The rewrite is for a POSIX shell. Locker's beta is Linux only, so other shells are left alone for now.
        if (keepKeys || OS.backend.isWindows) {
            return this.remote.execute(request);
        }
        return this.remote.execute({ ...request, command: withoutProviderKeys(request.command) });
    }

    cancel(executionId: string): Promise<boolean> {
        return this.remote.cancel(executionId);
    }
}
