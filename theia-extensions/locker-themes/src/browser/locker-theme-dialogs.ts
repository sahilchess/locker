// SPDX-License-Identifier: MIT

import { AbstractDialog, ConfirmDialog } from '@theia/core/lib/browser';

/** A message with a list of problems below it and one button. Everything is inserted as text, never as markup. */
export class LockerThemeProblemsDialog extends AbstractDialog<boolean> {

    constructor(title: string, intro: string, problems: readonly string[]) {
        super({ title, maxWidth: 560, wordWrap: 'break-word' });
        const ownerDocument = this.node.ownerDocument;
        const introNode = ownerDocument.createElement('p');
        introNode.className = 'locker-theme-problems-intro';
        introNode.textContent = intro;
        const list = ownerDocument.createElement('ul');
        list.className = 'locker-theme-problems';
        for (const problem of problems) {
            const item = ownerDocument.createElement('li');
            item.textContent = problem;
            list.appendChild(item);
        }
        this.contentNode.appendChild(introNode);
        this.contentNode.appendChild(list);
        this.appendAcceptButton('OK');
    }

    get value(): boolean {
        return true;
    }
}

/** Asks a yes/no question. Closing the dialog any other way counts as no. */
export async function confirmThemeAction(title: string, message: string, ok: string, cancel: string = 'Cancel'): Promise<boolean> {
    const confirmed = await new ConfirmDialog({ title, msg: message, ok, cancel, maxWidth: 480, wordWrap: 'break-word' }).open();
    return confirmed === true;
}
