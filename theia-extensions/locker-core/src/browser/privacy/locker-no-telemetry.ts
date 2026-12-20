/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ILogger, PreferenceScope, PreferenceService } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable, named } from '@theia/core/shared/inversify';

/** The setting of Red Hat's extensions (Java support is one) for sending usage data. */
export const RED_HAT_TELEMETRY_PREFERENCE = 'redhat.telemetry.enabled';

/**
 * Locker sends no telemetry, and that includes the extensions it ships with.
 *
 * Red Hat's extensions ask "Help Red Hat improve its extensions…" for as long as the user's own settings say
 * nothing about it; a default of "off" does not count as an answer. So the answer "no" is written into the
 * user's settings once. Someone who turns it on later has answered too, and is left alone.
 */
@injectable()
export class LockerNoTelemetryContribution implements FrontendApplicationContribution {

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(ILogger) @named('locker:privacy')
    protected readonly logger: ILogger;

    onStart(): void {
        // Not awaited: the window does not have to wait for a settings file to be written.
        this.declineRedHatTelemetry().catch(error => this.logger.warn(`Could not turn off ${RED_HAT_TELEMETRY_PREFERENCE} in the user settings.`, error));
    }

    protected async declineRedHatTelemetry(): Promise<void> {
        // Only once the user's settings file has been read is it known whether they have answered.
        await this.preferences.ready;
        // The user's settings are read and written by name, so this works before the extension has registered its setting.
        if (this.preferences.inspect<boolean>(RED_HAT_TELEMETRY_PREFERENCE)?.globalValue === undefined) {
            await this.preferences.set(RED_HAT_TELEMETRY_PREFERENCE, false, PreferenceScope.User);
        }
    }
}
