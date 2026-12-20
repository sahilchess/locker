// SPDX-License-Identifier: MIT

import { Disposable, Emitter, Event, MessageService } from '@theia/core';
import { codicon, Message, ReactWidget, Saveable, SaveableSource } from '@theia/core/lib/browser';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { LOCKER_NAME } from 'locker-core-ext/lib/common';
import {
    applyPickedColor, CHAT_COLOR_FIELDS, checkContrast, cloneTheme, CODE_COLOR_FIELDS, colorPickerValue, createDraft, DEFAULT_THEME_ID, describeContrastPair,
    draftFieldText, hasDraftErrors, isDraftChanged, isThemeDraftField, LockerTheme, numberFieldRange, setDraftField, settleDraftField, stepNumberField,
    THEME_DENSITIES, THEME_FIELD_LABELS, THEME_LIMITS, ThemeColorField, ThemeDraft, ThemeDraftField, themeFieldValue, ThemeFontField, ThemeNumberField, toCssVariables,
    UI_COLOR_FIELDS
} from '../common/index.js';
import { confirmThemeAction } from './locker-theme-dialogs.js';
import { LockerThemeEntry, LockerThemeService } from './locker-theme-service.js';

export const LOCKER_THEMES_WIDGET_ID = 'locker-themes';
export const LOCKER_THEMES_WIDGET_LABEL = 'Themes';

/** While the user edits, the whole app is repainted at most this often. */
const PREVIEW_INTERVAL_MS = 80;
/** On a slow computer the repaints are spaced further apart, but never further than this. */
const PREVIEW_MAX_INTERVAL_MS = 1000;
const NEW_THEME_NAME = 'My theme';
const EDITOR_TITLE_ID = 'locker-theme-editor-title';

/** One theme open in the editor. Replaced, never changed in place, on every edit. */
interface EditorSession {
    /** The stored theme that is being edited, or `undefined` for a new theme that has not been saved yet. */
    readonly id: string | undefined;
    /** What "Discard changes" goes back to: the theme as stored, or the starting point of a new theme. */
    readonly baseline: LockerTheme;
    readonly draft: ThemeDraft;
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function fieldId(field: ThemeDraftField): string {
    return 'locker-theme-field-' + field.replace('.', '-');
}

/**
 * Lets the workbench treat the theme in the editor like an unsaved document: a dot on the tab, Save in the File
 * menu and on its shortcut, and "save, don't save or cancel" when the tab or the window is closed with changes.
 */
class ThemeDraftSaveable implements Saveable {

    /** Saving a theme also selects it, so it only happens when the user asks for it. */
    readonly autosaveable = false;

    protected readonly onDirtyChangedEmitter = new Emitter<void>();
    protected readonly onContentChangedEmitter = new Emitter<void>();
    readonly onDirtyChanged: Event<void> = this.onDirtyChangedEmitter.event;
    readonly onContentChanged: Event<void> = this.onContentChangedEmitter.event;

    protected isDirty = false;

    constructor(protected readonly doSave: () => Promise<void>, protected readonly doRevert: () => Promise<void>) { }

    get dirty(): boolean {
        return this.isDirty;
    }

    setDirty(dirty: boolean): void {
        if (dirty !== this.isDirty) {
            this.isDirty = dirty;
            this.onDirtyChangedEmitter.fire();
        }
    }

    contentChanged(): void {
        this.onContentChangedEmitter.fire();
    }

    save(): Promise<void> {
        return this.doSave();
    }

    revert(): Promise<void> {
        return this.doRevert();
    }

    dispose(): void {
        this.onDirtyChangedEmitter.dispose();
        this.onContentChangedEmitter.dispose();
    }
}

@injectable()
export class LockerThemesWidget extends ReactWidget implements SaveableSource {

    static readonly ID = LOCKER_THEMES_WIDGET_ID;
    static readonly LABEL = LOCKER_THEMES_WIDGET_LABEL;

    @inject(LockerThemeService)
    protected readonly themes: LockerThemeService;

    @inject(MessageService)
    protected readonly messages: MessageService;

    readonly saveable = new ThemeDraftSaveable(() => this.saveSession(), () => this.revertSession());

    /** The theme in the editor. Lives as long as the widget, so switching tabs and coming back keeps the draft. */
    protected session: EditorSession | undefined;
    protected busy = false;
    protected previewTimer: number | undefined;
    /** How long the last repaint of the whole app for a preview took, in milliseconds. */
    protected previewCost = 0;
    /** Set when the editor is about to appear: once it is on the page, the page scrolls to it and the cursor goes to the name. */
    protected revealEditor = false;

    @postConstruct()
    protected init(): void {
        this.id = LockerThemesWidget.ID;
        this.title.label = LockerThemesWidget.LABEL;
        this.title.caption = LockerThemesWidget.LABEL;
        this.title.closable = true;
        this.title.iconClass = codicon('symbol-color');
        this.addClass('locker-page');
        this.addClass('locker-themes-page');
        this.node.tabIndex = 0;
        // The page changes height when the editor opens, so it scrolls natively (`.locker-page` has `overflow-y: auto`).
        this.scrollOptions = undefined;
        this.toDispose.push(this.themes.onDidChange(() => this.handleThemesChanged()));
        this.toDispose.push(this.onDidChangeVisibility(visible => this.handleVisibility(visible)));
        // Closing the tab ends the preview, whatever state the editor is in.
        this.toDispose.push(Disposable.create(() => this.stopPreview()));
        this.toDispose.push(this.saveable);
        this.update();
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    // --- preview -------------------------------------------------------------------------------------------

    /**
     * Shows the draft in the whole app soon. Calls are collected: however fast the edits come (dragging in a color
     * picker sends dozens a second), the app is repainted at most once per interval, with the latest draft.
     * Where a repaint takes longer than the interval, the wait grows with it, so that typing and dragging stay
     * smooth and only the preview falls behind.
     */
    protected schedulePreview(): void {
        if (this.previewTimer !== undefined) {
            return;
        }
        const wait = Math.min(PREVIEW_MAX_INTERVAL_MS, Math.max(PREVIEW_INTERVAL_MS, this.previewCost * 1.5));
        this.previewTimer = window.setTimeout(() => {
            this.previewTimer = undefined;
            if (this.session && this.isVisible && !this.isDisposed) {
                const started = performance.now();
                this.themes.preview(this.session.draft.theme);
                // Read after the next paint, so the time covers repainting the window and not only the script.
                window.requestAnimationFrame(() => window.setTimeout(() => {
                    this.previewCost = performance.now() - started;
                }));
            }
        }, wait);
    }

    protected stopPreview(): void {
        if (this.previewTimer !== undefined) {
            window.clearTimeout(this.previewTimer);
            this.previewTimer = undefined;
        }
        this.themes.endPreview();
    }

    /** Leaving the page (another tab comes to the front) ends the preview; coming back with a draft resumes it. */
    protected handleVisibility(visible: boolean): void {
        if (!visible) {
            this.stopPreview();
        } else if (this.session) {
            this.schedulePreview();
        }
    }

    // --- the editor session --------------------------------------------------------------------------------

    protected isChanged(session: EditorSession): boolean {
        return isDraftChanged(session.draft, session.baseline);
    }

    protected syncDirty(): void {
        this.saveable.setDirty(!!this.session && this.isChanged(this.session));
    }

    protected openSession(id: string | undefined, theme: LockerTheme): void {
        this.session = { id, baseline: cloneTheme(theme), draft: createDraft(theme) };
        this.revealEditor = true;
        this.syncDirty();
        this.schedulePreview();
        this.update();
    }

    protected closeSession(): void {
        this.session = undefined;
        this.stopPreview();
        this.syncDirty();
        this.update();
    }

    /** Asks before unsaved changes are thrown away. Returns whether the editor is closed now. */
    protected async leaveEditor(): Promise<boolean> {
        const session = this.session;
        if (!session) {
            return true;
        }
        if (this.isChanged(session) && !(await this.confirmDiscard(session))) {
            return false;
        }
        this.closeSession();
        return true;
    }

    protected confirmDiscard(session: EditorSession): Promise<boolean> {
        return confirmThemeAction('Discard changes?', `Your changes to "${session.draft.theme.name}" have not been saved and will be lost.`, 'Discard changes', 'Keep editing');
    }

    /** Keeps the editor in step with changes made elsewhere, for example in the settings file. */
    protected handleThemesChanged(): void {
        const session = this.session;
        if (session && session.id !== undefined && !this.busy) {
            const stored = this.themes.getTheme(session.id);
            if (!stored) {
                // The theme is gone. The draft stays, as a new theme that has not been saved yet.
                this.session = { id: undefined, baseline: session.baseline, draft: session.draft };
            } else if (!this.isChanged(session) && isDraftChanged(session.draft, stored.theme)) {
                this.session = { id: session.id, baseline: cloneTheme(stored.theme), draft: createDraft(stored.theme) };
                this.schedulePreview();
            }
            this.syncDirty();
        }
        this.update();
    }

    protected changeField = (field: ThemeDraftField, input: string | boolean): void => {
        const session = this.session;
        if (!session) {
            return;
        }
        const draft = setDraftField(session.draft, field, input);
        this.session = { id: session.id, baseline: session.baseline, draft };
        this.saveable.contentChanged();
        this.syncDirty();
        if (draft.theme !== session.draft.theme) {
            this.schedulePreview();
        }
        this.renderNow();
    };

    protected settleField = (field: ThemeDraftField): void => {
        const session = this.session;
        if (!session) {
            return;
        }
        const draft = settleDraftField(session.draft, field);
        if (draft !== session.draft) {
            this.session = { id: session.id, baseline: session.baseline, draft };
            this.renderNow();
        }
    };

    /**
     * Renders in this very event instead of on the next frame, which is when `update()` gets to it. The text fields
     * are controlled by the draft, and React puts the caret at the end of a field whose new value arrives late.
     */
    protected renderNow(): void {
        if (!this.isDisposed) {
            this.nodeRoot.render(<React.Fragment>{this.render()}</React.Fragment>);
        }
    }

    /**
     * Stores the draft and makes it the selected theme. Also what the workbench calls for Save and for "Save" in the
     * question it asks when the tab is closed with changes: if the draft cannot be saved it stays unsaved, and the
     * tab stays open.
     */
    protected async saveSession(): Promise<void> {
        const session = this.session;
        if (!session || this.busy) {
            return;
        }
        if (hasDraftErrors(session.draft)) {
            this.messages.warn('This theme cannot be saved yet. Fix the fields marked in red first.');
            return;
        }
        this.busy = true;
        this.update();
        try {
            const id = await this.themes.saveCustom(session.draft.theme, session.id);
            const saved = this.themes.getTheme(id)?.theme ?? session.draft.theme;
            const latest = this.session;
            if (latest) {
                // Anything typed while the theme was being stored is kept, as a change on top of what was saved.
                this.session = { id, baseline: cloneTheme(saved), draft: latest === session ? createDraft(saved) : latest.draft };
            }
            this.syncDirty();
            await this.themes.select(id);
        } catch (error) {
            this.messages.error(`The theme could not be saved. ${messageOf(error)}`);
        } finally {
            this.busy = false;
            this.syncDirty();
            if (this.session && this.isChanged(this.session) && this.isVisible) {
                // Selecting the saved theme ended the preview, and the draft has moved on since: show the draft again.
                this.schedulePreview();
            }
            this.update();
        }
    }

    /** What the workbench calls for "Don't Save" when the tab is closed with changes. */
    protected async revertSession(): Promise<void> {
        this.closeSession();
    }

    // --- what the buttons do -------------------------------------------------------------------------------

    /** Runs one action at a time and turns anything that goes wrong into a message. */
    protected async run(action: () => Promise<void>): Promise<void> {
        if (this.busy) {
            return;
        }
        this.busy = true;
        this.update();
        try {
            await action();
        } catch (error) {
            this.messages.error(`That did not work. ${messageOf(error)}`);
        } finally {
            this.busy = false;
            this.update();
        }
    }

    protected selectTheme = (id: string): void => {
        this.run(async () => {
            if (await this.leaveEditor()) {
                await this.themes.select(id);
            }
        });
    };

    protected editTheme = (id: string): void => {
        this.run(async () => {
            if (this.session?.id === id) {
                // Already open: just go there.
                const editor = this.node.querySelector<HTMLElement>('.locker-theme-editor');
                if (editor) {
                    this.showEditor(editor);
                }
                return;
            }
            const entry = this.themes.getTheme(id);
            if (entry && !entry.builtin && await this.leaveEditor()) {
                this.openSession(entry.id, entry.theme);
            }
        });
    };

    /** A built-in theme cannot be changed, so this makes a copy of it and opens the copy. */
    protected customizeTheme = (id: string): void => {
        this.run(async () => {
            if (!(await this.leaveEditor())) {
                return;
            }
            const copy = this.themes.getTheme(await this.themes.duplicate(id));
            if (copy) {
                this.openSession(copy.id, copy.theme);
            }
        });
    };

    protected duplicateTheme = (id: string): void => {
        this.run(async () => {
            await this.themes.duplicate(id);
        });
    };

    protected exportStoredTheme = (id: string): void => {
        this.run(() => this.themes.exportToFile(id));
    };

    protected deleteTheme = (id: string): void => {
        this.run(async () => {
            const entry = this.themes.getTheme(id);
            if (!entry || entry.builtin) {
                return;
            }
            const current = this.themes.getCurrentId() === id ? ` It is the theme in use right now, so ${LOCKER_NAME} switches to a built-in one.` : '';
            if (!(await confirmThemeAction('Delete theme?', `"${entry.theme.name}" will be deleted for good.${current}`, 'Delete'))) {
                return;
            }
            if (this.session?.id === id) {
                this.closeSession();
            }
            await this.themes.deleteCustom(id);
        });
    };

    protected newTheme = (): void => {
        this.run(async () => {
            if (!(await this.leaveEditor())) {
                return;
            }
            const start = this.themes.getTheme(this.themes.getCurrentId() ?? DEFAULT_THEME_ID) ?? this.themes.getThemes()[0];
            const theme = cloneTheme(start.theme);
            theme.name = this.themes.suggestName(NEW_THEME_NAME);
            this.openSession(undefined, theme);
        });
    };

    protected importTheme = (): void => {
        this.run(async () => {
            const id = await this.themes.importFromFile();
            // An imported theme is shown right away, unless that would pull the rug from under a theme being edited.
            if (id !== undefined && !this.session) {
                await this.themes.select(id);
            }
        });
    };

    protected saveDraft = (): void => {
        this.saveSession();
    };

    protected discardDraft = (): void => {
        this.run(async () => {
            const session = this.session;
            if (session && this.isChanged(session) && await this.confirmDiscard(session)) {
                this.session = { id: session.id, baseline: session.baseline, draft: createDraft(session.baseline) };
                this.syncDirty();
                this.schedulePreview();
            }
        });
    };

    protected exportDraft = (): void => {
        this.run(async () => {
            if (this.session) {
                await this.themes.exportThemeToFile(this.session.draft.theme);
            }
        });
    };

    protected closeEditor = (): void => {
        this.run(async () => {
            await this.leaveEditor();
        });
    };

    /** Goes to the editor once, right after it was opened. */
    protected attachEditor = (node: HTMLElement | null): void => {
        if (node && this.revealEditor) {
            this.revealEditor = false;
            this.showEditor(node);
        }
    };

    /** Scrolls to the editor and puts the cursor in the name field. */
    protected showEditor(editor: HTMLElement): void {
        editor.scrollIntoView({ block: 'start' });
        editor.querySelector<HTMLInputElement>('#' + fieldId('name'))?.focus({ preventScroll: true });
    }

    // --- rendering -----------------------------------------------------------------------------------------

    protected render(): React.ReactNode {
        const entries = this.themes.getThemes();
        const currentId = this.themes.getCurrentId();
        const otherTheme = this.themes.getOtherThemeLabel();
        const session = this.session;
        const custom = entries.filter(entry => !entry.builtin);
        const card = (entry: LockerThemeEntry): React.JSX.Element => <ThemeCard
            key={entry.id}
            entry={entry}
            selected={entry.id === currentId}
            editing={!!session && session.id === entry.id}
            busy={this.busy}
            onSelect={this.selectTheme}
            onEdit={this.editTheme}
            onCustomize={this.customizeTheme}
            onDuplicate={this.duplicateTheme}
            onExport={this.exportStoredTheme}
            onDelete={this.deleteTheme} />;
        return <div className='locker-page-content locker-themes-content'>
            <header className='locker-page-header'>
                <h1>{LockerThemesWidget.LABEL}</h1>
                <p>
                    Pick a look for {LOCKER_NAME}, or make your own. A theme sets the colors, the fonts and how round the corners are,
                    everywhere: the editor, the chat and every panel.
                </p>
            </header>
            {otherTheme !== undefined && <div className='locker-note'>
                <span className={codicon('info')} aria-hidden='true' />
                <span>{LOCKER_NAME} is using "{otherTheme}" right now, which is not one of the themes on this page. Pick one below to switch.</span>
            </div>}
            <div className='locker-themes-toolbar'>
                <button type='button' className='theia-button' disabled={this.busy} onClick={this.newTheme}>New theme</button>
                <button type='button' className='theia-button secondary' disabled={this.busy} onClick={this.importTheme}>Import…</button>
            </div>
            <section className='locker-themes-section' aria-labelledby='locker-themes-builtin-title'>
                <h2 id='locker-themes-builtin-title' className='locker-themes-section-title'>Built-in</h2>
                <ul className='locker-themes-grid'>{entries.filter(entry => entry.builtin).map(card)}</ul>
            </section>
            <section className='locker-themes-section' aria-labelledby='locker-themes-custom-title'>
                <h2 id='locker-themes-custom-title' className='locker-themes-section-title'>My themes</h2>
                {custom.length === 0
                    ? <p className='locker-muted'>
                        You have no themes of your own yet. Start one with "New theme", or press "Customize" on a built-in theme to change a copy of it.
                    </p>
                    : <ul className='locker-themes-grid'>{custom.map(card)}</ul>}
            </section>
            {session && <ThemeEditor
                session={session}
                changed={this.isChanged(session)}
                busy={this.busy}
                savedName={this.themes.suggestName(session.draft.theme.name, session.id)}
                ownFontSettings={this.themes.getOwnEditorFontSettings()}
                attach={this.attachEditor}
                onChange={this.changeField}
                onSettle={this.settleField}
                onSave={this.saveDraft}
                onDiscard={this.discardDraft}
                onExport={this.exportDraft}
                onClose={this.closeEditor} />}
        </div>;
    }
}

// --- gallery -----------------------------------------------------------------------------------------------

interface ThemeCardProps {
    readonly entry: LockerThemeEntry;
    readonly selected: boolean;
    readonly editing: boolean;
    readonly busy: boolean;
    onSelect(id: string): void;
    onEdit(id: string): void;
    onCustomize(id: string): void;
    onDuplicate(id: string): void;
    onExport(id: string): void;
    onDelete(id: string): void;
}

/** The colors a card shows: the four that make up the interface, then three from the code. */
function swatchColors(theme: LockerTheme): string[] {
    return [theme.ui.background, theme.ui.surface, theme.ui.accent, theme.ui.text, theme.code.keyword, theme.code.string, theme.code.function];
}

function ThemeCard(props: ThemeCardProps): React.JSX.Element {
    const { entry, selected, editing, busy } = props;
    const name = entry.theme.name;
    const className = 'locker-theme-card' + (selected ? ' locker-theme-card-selected' : '');
    const action = (label: string, run: (id: string) => void, hint: string): React.JSX.Element =>
        <button type='button' className='locker-theme-link' disabled={busy} title={hint} aria-label={`${label} ${name}`} onClick={() => run(entry.id)}>{label}</button>;
    return <li className={className}>
        <button
            type='button'
            className='locker-theme-card-main'
            aria-pressed={selected}
            disabled={busy}
            title={selected ? `${name} is the theme in use` : `Use ${name}`}
            onClick={() => props.onSelect(entry.id)}>
            {/* The colors are validated hex values, set as style properties, never as text in a style sheet. */}
            <span className='locker-theme-swatches' aria-hidden='true'>
                {swatchColors(entry.theme).map((color, index) => <span key={index} className='locker-theme-swatch' style={{ backgroundColor: color }} />)}
            </span>
            <span className='locker-theme-card-name'>
                <span className='locker-theme-card-label'>{name}</span>
                {selected && <span className={`${codicon('check')} locker-theme-card-check`} aria-hidden='true' />}
            </span>
        </button>
        <div className='locker-theme-card-actions'>
            {editing && <span className='locker-theme-card-badge'>Editing</span>}
            {entry.builtin
                ? action('Customize', props.onCustomize, 'Make a copy of this theme that you can change')
                : <>
                    {action('Edit', props.onEdit, 'Change this theme')}
                    {action('Duplicate', props.onDuplicate, 'Make a copy of this theme')}
                    {action('Export', props.onExport, 'Save this theme as a file to share or keep')}
                    {action('Delete', props.onDelete, 'Delete this theme')}
                </>}
        </div>
    </li>;
}

// --- editor ------------------------------------------------------------------------------------------------

interface FieldProps {
    readonly draft: ThemeDraft;
    onChange(field: ThemeDraftField, input: string | boolean): void;
    onSettle(field: ThemeDraftField): void;
}

interface ThemeEditorProps extends Omit<FieldProps, 'draft'> {
    readonly session: EditorSession;
    readonly changed: boolean;
    readonly busy: boolean;
    /** The name the theme gets when it is saved now: the typed one, or a numbered one if that is taken. */
    readonly savedName: string;
    readonly ownFontSettings: readonly string[];
    attach(node: HTMLElement | null): void;
    onSave(): void;
    onDiscard(): void;
    onExport(): void;
    onClose(): void;
}

function FieldError(props: { id: string, error: string | undefined }): React.JSX.Element {
    // Always present, so screen readers announce a message when it appears.
    return <div id={props.id} className='locker-theme-field-error' role='alert'>{props.error ?? ''}</div>;
}

function TextField(props: FieldProps & { field: 'name' | ThemeFontField, maxLength: number, hint?: string }): React.JSX.Element {
    const { field, draft } = props;
    const id = fieldId(field);
    const error = draft.errors[field];
    return <div className='locker-theme-field'>
        <label className='locker-theme-field-label' htmlFor={id}>{THEME_FIELD_LABELS[field]}</label>
        <input
            id={id}
            type='text'
            className={'theia-input locker-theme-text' + (error ? ' locker-theme-invalid' : '')}
            value={draftFieldText(draft, field)}
            maxLength={maxLengthWithSlack(props.maxLength)}
            spellCheck={false}
            autoComplete='off'
            aria-invalid={error !== undefined}
            aria-describedby={`${id}-error`}
            onChange={event => props.onChange(field, event.target.value)}
            onBlur={() => props.onSettle(field)} />
        {props.hint && !error && <div className='locker-theme-field-hint'>{props.hint}</div>}
        <FieldError id={`${id}-error`} error={error} />
    </div>;
}

/** Room to paste a value with spaces around it, or to see why a name is too long, without an endless field. */
function maxLengthWithSlack(limit: number): number {
    return limit * 2;
}

function ColorField(props: FieldProps & { field: ThemeColorField }): React.JSX.Element {
    const { field, draft } = props;
    const id = fieldId(field);
    const label = THEME_FIELD_LABELS[field];
    const error = draft.errors[field];
    const color = String(themeFieldValue(draft.theme, field));
    return <div className='locker-theme-field'>
        <label className='locker-theme-field-label' htmlFor={id}>{label}</label>
        <div className='locker-theme-field-row'>
            <input
                type='color'
                className='locker-theme-color-picker'
                aria-label={`${label}, pick a color`}
                value={colorPickerValue(color)}
                onChange={event => props.onChange(field, applyPickedColor(color, event.target.value))} />
            <input
                id={id}
                type='text'
                className={'theia-input locker-theme-hex' + (error ? ' locker-theme-invalid' : '')}
                value={draftFieldText(draft, field)}
                maxLength={32}
                spellCheck={false}
                autoComplete='off'
                aria-invalid={error !== undefined}
                aria-describedby={`${id}-error`}
                onChange={event => props.onChange(field, event.target.value)}
                onBlur={() => props.onSettle(field)} />
        </div>
        <FieldError id={`${id}-error`} error={error} />
    </div>;
}

/**
 * A number typed as text, so that everything it accepts is decided by the draft and nothing by the browser (which
 * blanks a number field in the middle of typing "1.5"). The up and down arrow keys step, as in any number field.
 */
function NumberField(props: FieldProps & { field: ThemeNumberField, step: number, unit?: string, slider?: boolean }): React.JSX.Element {
    const { field, draft } = props;
    const id = fieldId(field);
    const label = THEME_FIELD_LABELS[field];
    const error = draft.errors[field];
    const range = numberFieldRange(field);
    const current = Number(themeFieldValue(draft.theme, field));
    const stepWithArrowKeys = (event: React.KeyboardEvent<HTMLInputElement>): void => {
        const direction = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : undefined;
        if (direction !== undefined && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            event.preventDefault();
            props.onChange(field, String(stepNumberField(current, props.step, direction, range)));
        }
    };
    return <div className='locker-theme-field'>
        <label className='locker-theme-field-label' htmlFor={id}>{label}</label>
        <div className='locker-theme-field-row'>
            {props.slider && <input
                type='range'
                className='locker-theme-slider'
                aria-label={`${label}, slider`}
                min={range.min}
                max={range.max}
                step={props.step}
                value={current}
                onChange={event => props.onChange(field, event.target.value)} />}
            <input
                id={id}
                type='text'
                inputMode='decimal'
                role='spinbutton'
                className={'theia-input locker-theme-number' + (error ? ' locker-theme-invalid' : '')}
                value={draftFieldText(draft, field)}
                maxLength={12}
                spellCheck={false}
                autoComplete='off'
                aria-valuemin={range.min}
                aria-valuemax={range.max}
                aria-valuenow={current}
                aria-invalid={error !== undefined}
                aria-describedby={`${id}-error`}
                onChange={event => props.onChange(field, event.target.value)}
                onKeyDown={stepWithArrowKeys}
                onBlur={() => props.onSettle(field)} />
            {props.unit && <span className='locker-theme-unit'>{props.unit}</span>}
        </div>
        <FieldError id={`${id}-error`} error={error} />
    </div>;
}

function ColorGroup(props: FieldProps & { title: string, hint: string, fields: readonly ThemeColorField[] }): React.JSX.Element {
    return <fieldset className='locker-theme-group'>
        <legend className='locker-theme-group-title'>{props.title}</legend>
        <p className='locker-theme-group-hint'>{props.hint}</p>
        <div className='locker-theme-fields'>
            {props.fields.map(field => <ColorField key={field} field={field} draft={props.draft} onChange={props.onChange} onSettle={props.onSettle} />)}
        </div>
    </fieldset>;
}

const DENSITY_LABELS: Record<string, string> = { compact: 'Compact', cozy: 'Cozy', roomy: 'Roomy' };

function ThemeEditor(props: ThemeEditorProps): React.JSX.Element {
    const { session, changed, busy } = props;
    const draft = session.draft;
    const field: FieldProps = { draft, onChange: props.onChange, onSettle: props.onSettle };
    const invalid = hasDraftErrors(draft);
    const isNew = session.id === undefined;
    const renamed = !draft.errors.name && props.savedName !== draft.theme.name;
    const status = invalid ? 'Some fields need fixing' : changed ? 'Unsaved changes' : isNew ? 'Not saved yet' : 'Saved';
    return <section className='locker-card locker-theme-editor' aria-labelledby={EDITOR_TITLE_ID} ref={props.attach}>
        <div className='locker-card-title'>
            <h2 id={EDITOR_TITLE_ID}>{isNew ? 'New theme' : 'Edit theme'}</h2>
            <span className={'locker-theme-editor-status' + (invalid ? ' locker-theme-editor-status-invalid' : '')}>{status}</span>
        </div>
        <p className='locker-muted'>
            Every change shows in the whole app right away, so you can see what you are doing. Nothing is kept until you press Save.
        </p>

        <fieldset className='locker-theme-group'>
            <legend className='locker-theme-group-title'>Basics</legend>
            <div className='locker-theme-fields locker-theme-fields-wide'>
                <TextField {...field} field='name' maxLength={THEME_LIMITS.nameMaxLength} />
                <div className='locker-theme-field'>
                    <label className='locker-theme-field-label' htmlFor={fieldId('base')}>{THEME_FIELD_LABELS.base}</label>
                    <select
                        id={fieldId('base')}
                        className='theia-select locker-theme-select'
                        value={draft.theme.base}
                        onChange={event => props.onChange('base', event.target.value)}>
                        <option value='dark'>Dark</option>
                        <option value='light'>Light</option>
                    </select>
                    <div className='locker-theme-field-hint'>Whether this is a dark or a light theme.</div>
                </div>
            </div>
            {renamed && <p className='locker-theme-group-hint'>
                Another theme is already called "{draft.theme.name}", so this one will be saved as "{props.savedName}".
            </p>}
        </fieldset>

        <ColorGroup {...field} title='Interface colors' hint='The colors of panels, text and buttons. Selection may be see-through: add two more digits for that, like #7856ff55.'
            fields={UI_COLOR_FIELDS} />
        <ColorGroup {...field} title='Chat colors' hint='The backgrounds of your messages, the answers and the thinking notes in the chat.' fields={CHAT_COLOR_FIELDS} />
        <ColorGroup {...field} title='Code colors' hint='How the different parts of your code are colored in the editor.' fields={CODE_COLOR_FIELDS} />

        <fieldset className='locker-theme-group'>
            <legend className='locker-theme-group-title'>Fonts</legend>
            <p className='locker-theme-group-hint'>
                Type the name of a font that is installed on this computer. If it is not found, {LOCKER_NAME} uses the closest one it has.
            </p>
            <div className='locker-theme-fields'>
                <TextField {...field} field='fonts.ui' maxLength={THEME_LIMITS.fontNameMaxLength} />
                <TextField {...field} field='fonts.code' maxLength={THEME_LIMITS.fontNameMaxLength} />
                <NumberField {...field} field='fonts.uiSize' step={1} unit='px' />
                <NumberField {...field} field='fonts.codeSize' step={1} unit='px' />
                <NumberField {...field} field='fonts.lineHeight' step={0.05} />
                <div className='locker-theme-field'>
                    <span className='locker-theme-field-label'>{THEME_FIELD_LABELS['fonts.ligatures']}</span>
                    <label className='locker-theme-check' htmlFor={fieldId('fonts.ligatures')}>
                        <input
                            id={fieldId('fonts.ligatures')}
                            type='checkbox'
                            checked={draft.theme.fonts.ligatures}
                            onChange={event => props.onChange('fonts.ligatures', event.target.checked)} />
                        <span>Join symbols like =&gt; and != into one</span>
                    </label>
                </div>
            </div>
            {props.ownFontSettings.length > 0 && <p className='locker-theme-group-hint locker-theme-group-note'>
                <span className={codicon('info')} aria-hidden='true' />
                <span>
                    Your settings set {props.ownFontSettings.join(', ')} yourself. Your settings win over the code font choices of a theme;
                    remove them from your settings to let themes decide.
                </span>
            </p>}
        </fieldset>

        <fieldset className='locker-theme-group'>
            <legend className='locker-theme-group-title'>Shape</legend>
            <div className='locker-theme-fields locker-theme-fields-wide'>
                <NumberField {...field} field='ui.radius' step={1} unit='px' slider={true} />
                <div className='locker-theme-field'>
                    <label className='locker-theme-field-label' htmlFor={fieldId('ui.density')}>{THEME_FIELD_LABELS['ui.density']}</label>
                    <select
                        id={fieldId('ui.density')}
                        className='theia-select locker-theme-select'
                        value={draft.theme.ui.density}
                        onChange={event => props.onChange('ui.density', event.target.value)}>
                        {THEME_DENSITIES.map(density => <option key={density} value={density}>{DENSITY_LABELS[density] ?? density}</option>)}
                    </select>
                    <div className='locker-theme-field-hint'>How much room {LOCKER_NAME}'s own pages and the chat leave around things.</div>
                </div>
            </div>
        </fieldset>

        <ContrastPanel theme={draft.theme} />
        <ThemeSample theme={draft.theme} />

        <div className='locker-theme-editor-actions'>
            <button type='button' className='theia-button' disabled={busy || invalid || (!isNew && !changed)} onClick={props.onSave}>Save</button>
            <button type='button' className='theia-button secondary' disabled={busy || !changed} onClick={props.onDiscard}>Discard changes</button>
            <button type='button' className='theia-button secondary' disabled={busy} onClick={props.onExport}>Export…</button>
            <button type='button' className='theia-button secondary locker-theme-editor-close' disabled={busy} onClick={props.onClose}>Close editor</button>
        </div>
    </section>;
}

/** Lists the text and background pairs that are hard to read. It informs; it never stops a theme from being saved. */
function ContrastPanel(props: { theme: LockerTheme }): React.JSX.Element {
    const checks = checkContrast(props.theme);
    const failing = checks.filter(check => !check.ok);
    const colorOf = (path: string): string | undefined => isThemeDraftField(path) ? String(themeFieldValue(props.theme, path)) : undefined;
    return <div className='locker-theme-contrast'>
        <h3>Readability</h3>
        {failing.length === 0
            ? <p className='locker-theme-contrast-ok'>
                <span className={codicon('pass')} aria-hidden='true' />
                <span>All {checks.length} pairs of text and background are easy to read.</span>
            </p>
            : <>
                <p className='locker-theme-contrast-warning'>
                    <span className={codicon('warning')} aria-hidden='true' />
                    <span>
                        {failing.length === 1 ? 'One pair of text and background is' : `${failing.length} pairs of text and background are`} hard to read.
                        You can still save the theme.
                    </span>
                </p>
                <ul className='locker-theme-contrast-list'>
                    {failing.map(check => <li key={check.pair}>
                        <span
                            className='locker-theme-contrast-sample'
                            aria-hidden='true'
                            style={{ color: colorOf(check.foreground), backgroundColor: colorOf(check.background) }}>Aa</span>
                        <span>{describeContrastPair(check)}: contrast {check.ratio.toFixed(2)}, should be at least {check.required}</span>
                    </li>)}
                </ul>
            </>}
    </div>;
}

/**
 * A small picture of the theme: chat messages, a thinking note, a few lines of code and a button. It carries its own
 * copy of the theme's variables, so it shows the draft exactly, whatever the rest of the window is showing.
 * It is decoration: nothing in it can be focused or pressed.
 */
function ThemeSample(props: { theme: LockerTheme }): React.JSX.Element {
    // React sets each entry with `style.setProperty`; the values come from the theme engine and are hex colors, numbers and quoted font names.
    const variables = toCssVariables(props.theme) as React.CSSProperties;
    return <div className='locker-theme-sample' style={variables} aria-hidden='true'>
        <div className='locker-theme-sample-chat'>
            <div className='locker-theme-sample-bubble locker-theme-sample-user'>Can you make the snake speed up when it eats?</div>
            <div className='locker-theme-sample-thinking'>
                <span className={codicon('lightbulb')} />
                <span>Thinking: the speed is one number, so this is a small change.</span>
            </div>
            <div className='locker-theme-sample-bubble locker-theme-sample-ai'>
                Done. Every apple now makes it 5% faster. <span className='locker-theme-sample-link'>Show the change</span>
            </div>
        </div>
        <pre className='locker-theme-sample-code'>
            <span className='locker-theme-sample-comment'>{'// Speeds up after every apple'}</span>{'\n'}
            <span className='locker-theme-sample-keyword'>function</span> <span className='locker-theme-sample-function'>eat</span>
            (<span className='locker-theme-sample-variable'>snake</span>: <span className='locker-theme-sample-type'>Snake</span>) {'{'}{'\n'}
            {'    '}<span className='locker-theme-sample-variable'>snake</span>.speed *= <span className='locker-theme-sample-number'>1.05</span>;{'\n'}
            {'    '}<span className='locker-theme-sample-keyword'>return</span> <span className='locker-theme-sample-string'>'yum'</span>
            {' '}!== <span className='locker-theme-sample-string'>''</span>;{'\n'}
            {'}'}
        </pre>
        <div className='locker-theme-sample-footer'>
            <span className='locker-theme-sample-button'>Button</span>
            <span className='locker-theme-sample-muted'>Muted text</span>
            <span className='locker-theme-sample-success'>Saved</span>
            <span className='locker-theme-sample-warning'>Careful</span>
            <span className='locker-theme-sample-error'>Problem</span>
            <span className='locker-theme-sample-selection'>Selected text</span>
        </div>
    </div>;
}
