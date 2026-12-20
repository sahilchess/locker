// SPDX-License-Identifier: MIT

import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LockerThemeService } from './locker-theme-service.js';

/** The longest the start of the window waits for the user's own themes. */
const STARTUP_WAIT_MS = 2000;

/**
 * Gets the themes going when the window starts. The built-in themes are registered the moment `LockerThemeService`
 * is created, which is when the application collects its contributions, before any of them runs. What is left is to
 * hold `onStart` until the user's own themes are registered as well: `onStart` of every contribution finishes
 * before the window is revealed, so the selected theme is on screen first and there is no flash of another one.
 * The wait is bounded and nothing here throws, so a problem with themes can never keep the window from opening.
 */
@injectable()
export class LockerThemeStartup implements FrontendApplicationContribution {

    @inject(LockerThemeService)
    protected readonly themes: LockerThemeService;

    async onStart(): Promise<void> {
        try {
            await Promise.race([this.themes.ready, new Promise<void>(resolve => setTimeout(resolve, STARTUP_WAIT_MS))]);
        } catch (error) {
            console.error('Locker themes: start-up did not finish cleanly.', error);
        }
    }

    onStop(): void {
        try {
            this.themes.stop();
        } catch (error) {
            console.error('Locker themes: the preview could not be ended on close.', error);
        }
    }
}
