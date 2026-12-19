/********************************************************************************
 * Copyright (C) 2020 EclipseSource and others.
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ABOUT_CONTENT_CLASS, AboutDialog, AboutDialogProps } from '@theia/core/lib/browser/about-dialog';
import { inject, injectable } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { LOCKER_DISCLAIMER, LOCKER_NAME, LOCKER_REPO_URL, LOCKER_TAGLINE } from 'locker-core-ext/lib/common';

const THEIA_URL = 'https://theia-ide.org';

@injectable()
export class LockerAboutDialog extends AboutDialog {

    constructor(
        @inject(AboutDialogProps) protected override readonly props: AboutDialogProps
    ) {
        super(props);
    }

    protected override render(): React.ReactNode {
        return <div className={ABOUT_CONTENT_CLASS}>
            <div className='locker-about'>
                <div className='locker-about-header'>
                    <div className='locker-logo locker-about-logo' />
                    <div>
                        <h1>{LOCKER_NAME}</h1>
                        <p className='locker-about-version'>Version {this.applicationInfo?.version ?? '-'}</p>
                        <p>{LOCKER_TAGLINE}.</p>
                    </div>
                </div>
                <p>
                    {LOCKER_NAME} is free and open source under the MIT license. The {this.renderLink('source code', LOCKER_REPO_URL)} is
                    on GitHub. It is built on {this.renderLink('Eclipse Theia', THEIA_URL)}, an open platform for building IDEs,
                    and runs extensions from the Open VSX registry.
                </p>
                <p>
                    You bring your own API key. Your messages and code go straight from this computer to the AI provider you
                    choose; {LOCKER_NAME} has no servers and collects no usage data.
                </p>
                <p className='locker-about-small'>{LOCKER_DISCLAIMER}</p>
                <details className='locker-about-extensions'>
                    <summary>Included components</summary>
                    {this.renderExtensions()}
                </details>
            </div>
        </div>;
    }

    protected renderLink(text: string, url: string): React.ReactNode {
        const open = (): void => { this.windowService.openNewWindow(url, { external: true }); };
        return <a role='button' tabIndex={0} onClick={open} onKeyDown={event => { if (event.key === 'Enter') { open(); } }}>{text}</a>;
    }
}
