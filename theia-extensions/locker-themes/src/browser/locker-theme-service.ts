// SPDX-License-Identifier: MIT

import {
    Disposable, Emitter, environment, Event, isOSX, isWindows, MessageService, PreferenceSchemaService, PreferenceScope, PreferenceService, URI
} from '@theia/core';
import { ThemeService } from '@theia/core/lib/browser/theming';
import { Theme, ThemeChangeEvent } from '@theia/core/lib/common/theme';
import type { TheiaCoreAPI } from '@theia/core/lib/electron-common/electron-api';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { FileDialogService } from '@theia/filesystem/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { MonacoThemeRegistry } from '@theia/monaco/lib/browser/textmate/monaco-theme-registry';
import {
    BUILTIN_THEME_IDS, BUILTIN_THEMES, chromeFontSize, cloneTheme, codeFontFamily, CUSTOM_THEMES_PREFERENCE, exportTheme, fallbackThemeId, fromWorkbenchThemeId,
    importTheme, isCustomThemeId, LockerTheme, parseTheme, readStoredThemes, sameTheme, slugify, StoredTheme, StoredThemeProblem, THEME_LIMITS, toCssVariables,
    toVsCodeTheme, toWorkbenchThemeId, uniqueThemeName
} from '../common/index.js';
import { confirmThemeAction, LockerThemeProblemsDialog } from './locker-theme-dialogs.js';

export interface LockerThemeEntry {
    /** `graphite`, `midnight-lab`, `paper`, `pit-lane` or `pixel-grove` for a built-in theme, `custom-<slug>` for one of the user's own. */
    readonly id: string;
    readonly theme: LockerTheme;
    readonly builtin: boolean;
}

/** The setting the workbench itself keeps the selected color theme in. */
const COLOR_THEME_PREFERENCE = 'workbench.colorTheme';
const THEME_FILE_SUFFIX = '.lockertheme.json';
const THEME_FILE_FILTERS = { 'Locker theme': ['json'] };

/** Set on the root element while a Locker theme is shown. Every global style override hangs off the first one. */
const ROOT_CLASS = 'locker-themed';
const ROOT_CLASS_DARK = 'locker-theme-dark';
const ROOT_CLASS_LIGHT = 'locker-theme-light';
/** The interface font size for the workbench chrome, see `chromeFontSize`. */
const CHROME_FONT_SIZE_VARIABLE = '--locker-font-size-chrome';

/** The two workbench themes a live preview alternates between, see `LockerThemeService.preview`. */
const PREVIEW_WORKBENCH_IDS: readonly string[] = ['locker-preview-a', 'locker-preview-b'];

/** The editor settings a theme provides a default for. */
const EDITOR_FONT_FAMILY = 'editor.fontFamily';
const EDITOR_FONT_SIZE = 'editor.fontSize';
const EDITOR_LINE_HEIGHT = 'editor.lineHeight';
const EDITOR_FONT_LIGATURES = 'editor.fontLigatures';
const EDITOR_FONT_PREFERENCES: readonly string[] = [EDITOR_FONT_FAMILY, EDITOR_FONT_SIZE, EDITOR_LINE_HEIGHT, EDITOR_FONT_LIGATURES];

type FontSetting = string | number | boolean;

interface WorkbenchTheme {
    id: string;
    type: 'dark' | 'light';
    label: string;
    description: string;
    editorTheme: string;
}

interface ThemeRegistration {
    readonly theme: LockerTheme;
    readonly registration: Disposable;
}

interface PreviewSlot {
    readonly workbenchTheme: WorkbenchTheme;
    theme: LockerTheme | undefined;
}

interface FontDefault {
    readonly value: FontSetting;
    readonly registration: Disposable;
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Locker's themes: the four built-in ones plus the user's own, each registered as a real workbench color theme.
 *
 * WHICH THEME IS SELECTED is stored in one place only: the workbench's own `workbench.colorTheme` setting, holding
 * `locker-<id>`. There is no second "current Locker theme" setting that could disagree with it. So the Themes page,
 * the workbench's theme picker and settings.json all change the same thing, and restoring the theme on start is what
 * the workbench already does.
 *
 * WHAT A LOCKER THEME ADDS on top of a workbench color theme (corner radius, fonts, chat colors) is derived from the
 * theme that is active right now: on every theme change the root element gets the `--locker-*` variables and
 * the `locker-themed` class, or loses them again when the active theme is not one of Locker's.
 */
@injectable()
export class LockerThemeService {

    @inject(ThemeService)
    protected readonly themeService: ThemeService;

    @inject(MonacoThemeRegistry)
    protected readonly monacoThemeRegistry: MonacoThemeRegistry;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(PreferenceSchemaService)
    protected readonly preferenceSchema: PreferenceSchemaService;

    @inject(MessageService)
    protected readonly messages: MessageService;

    @inject(FileDialogService)
    protected readonly fileDialogs: FileDialogService;

    @inject(FileService)
    protected readonly files: FileService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    /** Fires when the list of themes, one of the themes or the selected theme changes. */
    readonly onDidChange: Event<void> = this.onDidChangeEmitter.event;

    protected readonly builtinEntries: readonly LockerThemeEntry[] = BUILTIN_THEME_IDS.map(id => ({ id, theme: BUILTIN_THEMES[id], builtin: true }));
    protected customEntries: LockerThemeEntry[] = [];
    /** Where each custom theme sits in the stored list. */
    protected customPositions = new Map<string, number>();
    /** The stored list as last read or written. Entries that could not be read stay in it, so saving never throws them away. */
    protected storedList: unknown[] = [];
    protected readonly registrations = new Map<string, ThemeRegistration>();
    protected readonly reportedProblems = new Set<string>();

    protected previewSlots: PreviewSlot[] = [];
    protected previewRegistration: Disposable | undefined;
    /** The theme of the running preview. Set from the first `preview` call until `endPreview`. */
    protected previewed: LockerTheme | undefined;
    /** The theme to go back to if the selected one is gone when the preview ends. */
    protected themeBeforePreview: string | undefined;
    /** The last value of the color theme setting that was a real theme, not a preview. */
    protected lastSelected: string | undefined;

    protected appliedVariables: string[] = [];
    protected readonly fontDefaults = new Map<string, FontDefault>();
    protected pendingWrites: Promise<unknown> = Promise.resolve();
    protected readyPromise: Promise<void> = Promise.resolve();

    @postConstruct()
    protected init(): void {
        try {
            for (const entry of this.builtinEntries) {
                this.registerTheme(entry.id, entry.theme);
            }
            this.themeService.onDidColorThemeChange(event => this.handleThemeChange(event));
            this.decorate();
        } catch (error) {
            console.error('Locker themes: the built-in themes could not be registered.', error);
        }
        this.readyPromise = this.loadCustomThemes();
    }

    /**
     * Resolves once the user's own themes are registered too, so that whichever Locker theme is selected is on screen.
     * Never rejects.
     */
    get ready(): Promise<void> {
        return this.readyPromise;
    }

    protected async loadCustomThemes(): Promise<void> {
        try {
            await this.preferences.ready;
            this.lastSelected = this.selectedWorkbenchId();
            this.applyStoredThemes(this.preferences.get<unknown>(CUSTOM_THEMES_PREFERENCE));
            this.preferences.onPreferenceChanged(change => this.handlePreferenceChange(change.preferenceName));
        } catch (error) {
            console.error('Locker themes: your own themes could not be loaded.', error);
        }
    }

    // --- the themes ----------------------------------------------------------------------------------------

    getThemes(): LockerThemeEntry[] {
        return [...this.builtinEntries, ...this.customEntries];
    }

    getTheme(id: string): LockerThemeEntry | undefined {
        return this.builtinEntries.find(entry => entry.id === id) ?? this.customEntries.find(entry => entry.id === id);
    }

    /** The selected Locker theme, or `undefined` while a theme that is not one of Locker's is selected. */
    getCurrentId(): string | undefined {
        const selected = this.selectedWorkbenchId();
        const entry = this.entryOf(selected);
        if (entry) {
            return entry.id;
        }
        if (selected !== undefined && this.isRegistered(selected)) {
            return undefined;
        }
        // Nothing usable is selected (first start, or a theme that no longer exists): the workbench shows its default.
        const active = this.themeService.getCurrentTheme();
        return this.isPreviewTheme(active) ? undefined : this.entryOf(active.id)?.id;
    }

    /** The name of the selected theme when it is not one of Locker's, for example "Dark (Theia)". */
    getOtherThemeLabel(): string | undefined {
        if (this.getCurrentId() !== undefined) {
            return undefined;
        }
        const selected = this.selectedWorkbenchId();
        return this.themeService.getThemes().find(candidate => candidate.id === selected)?.label;
    }

    /** Makes a theme the selected one and remembers it. Ends a running preview. */
    async select(id: string): Promise<void> {
        await this.ready;
        const entry = this.requireTheme(id);
        this.finishPreview(toWorkbenchThemeId(entry.id));
        await this.changeSelection(entry.id);
    }

    /**
     * Selects a theme without ending a running preview: the preview stays on screen, on top of the new selection
     * (`handlePreferenceChange` puts it back when the workbench reacts to the changed setting).
     */
    protected async changeSelection(id: string): Promise<void> {
        const workbenchId = toWorkbenchThemeId(id);
        if (this.previewed === undefined) {
            this.themeService.setCurrentTheme(workbenchId, false);
        }
        // The same call the workbench makes when a theme is picked in its own picker, but awaited.
        await this.preferences.updateValue(COLOR_THEME_PREFERENCE, workbenchId);
        this.onDidChangeEmitter.fire();
    }

    /**
     * `desired`, or "desired (2)", "desired (3)"… if another theme has that name already. `existingId` is the theme
     * that is being renamed, whose own name does not count.
     */
    suggestName(desired: string, existingId?: string): string {
        return uniqueThemeName(desired, this.getThemes().filter(entry => entry.id !== existingId).map(entry => entry.theme.name));
    }

    /**
     * Stores one of the user's own themes: a new one, or with `existingId` a changed version of that theme. The name
     * is trimmed and made unique among all themes. Returns the id, which follows the name and so can differ from
     * `existingId`; if the renamed theme was the selected one, it stays selected.
     */
    saveCustom(theme: LockerTheme, existingId?: string): Promise<string> {
        return this.enqueue(async () => {
            const parsed = parseTheme(theme);
            if (!parsed.ok) {
                throw new Error(parsed.errors.join('\n'));
            }
            const position = existingId === undefined ? this.storedList.length : this.customPositions.get(existingId);
            if (position === undefined) {
                throw new Error('That theme no longer exists.');
            }
            const saved = cloneTheme(parsed.theme);
            saved.name = this.suggestName(saved.name, existingId);
            const list = [...this.storedList];
            list[position] = saved;
            await this.writeStoredThemes(list);
            const id = this.idAt(position);
            if (id === undefined) {
                throw new Error('The theme could not be saved.');
            }
            return id;
        });
    }

    /** Removes one of the user's own themes. If it is the selected theme, a built-in one takes its place first. */
    deleteCustom(id: string): Promise<void> {
        return this.enqueue(async () => {
            const position = this.customPositions.get(id);
            if (position === undefined) {
                return;
            }
            if (this.getCurrentId() === id) {
                await this.changeSelection(fallbackThemeId(this.getTheme(id)?.theme));
            }
            await this.writeStoredThemes(this.storedList.filter((_, index) => index !== position));
        });
    }

    /** Stores a copy of any theme as one of the user's own, named "Name (2)" and so on. Returns the id of the copy. */
    async duplicate(id: string): Promise<string> {
        return this.saveCustom(cloneTheme(this.requireTheme(id).theme));
    }

    // --- live preview --------------------------------------------------------------------------------------

    /**
     * Shows `theme` everywhere without selecting or storing it. Meant to be called again and again while the user
     * edits (the editor waits about 80 ms between calls). `endPreview` goes back to the selected theme.
     *
     * How it works: the workbench only repaints (editor colors, the syntax color map, all `--theia-*` variables,
     * generated CSS) when the active theme object changes. So there are two scratch themes, registered only while
     * a preview runs. Each call writes the new colors into the one that is not active and switches to it, which
     * is the workbench's normal "another theme was picked" path with `persist = false`. Nothing is stored, and
     * `workbench.colorTheme` keeps pointing at the selected theme the whole time.
     */
    preview(theme: LockerTheme): void {
        const parsed = parseTheme(theme);
        if (!parsed.ok) {
            return;
        }
        if (this.previewed !== undefined && sameTheme(this.previewed, parsed.theme) && this.isPreviewTheme(this.themeService.getCurrentTheme())) {
            // Exactly this is on screen already: no need to repaint the whole window.
            return;
        }
        try {
            this.showPreview(parsed.theme);
        } catch (error) {
            console.error('Locker themes: the preview could not be shown.', error);
        }
    }

    /** Stops the preview and shows the selected theme again. Does nothing when no preview is running. */
    endPreview(): void {
        this.finishPreview(undefined);
    }

    /** True from the first `preview` call until `endPreview` or `select`. */
    get isPreviewing(): boolean {
        return this.previewed !== undefined;
    }

    /**
     * Call when the window is about to close. The workbench stores the id of the active theme for the next start,
     * and that must not be a preview.
     */
    stop(): void {
        const wasPreviewing = this.isPreviewing;
        this.endPreview();
        if (wasPreviewing) {
            try {
                window.localStorage.setItem(ThemeService.STORAGE_KEY, this.themeService.getCurrentTheme().id);
            } catch {
                // Storage can be unavailable; the selected theme is still restored from the setting.
            }
        }
    }

    protected showPreview(theme: LockerTheme): void {
        if (this.previewSlots.length === 0) {
            this.previewSlots = PREVIEW_WORKBENCH_IDS.map(id => ({
                workbenchTheme: { id, type: 'dark', label: 'Theme preview', description: 'Unsaved changes on the Themes page', editorTheme: id },
                theme: undefined
            }));
            for (const slot of this.previewSlots) {
                this.fillPreviewSlot(slot, theme);
            }
            this.themeBeforePreview = this.themeService.getCurrentTheme().id;
            this.previewRegistration = this.themeService.register(...this.previewSlots.map(slot => slot.workbenchTheme));
        }
        const active = this.themeService.getCurrentTheme();
        const next = this.previewSlots.find(slot => slot.workbenchTheme !== active) ?? this.previewSlots[0];
        this.fillPreviewSlot(next, theme);
        this.previewed = theme;
        this.themeService.setCurrentTheme(next.workbenchTheme.id, false);
    }

    protected fillPreviewSlot(slot: PreviewSlot, theme: LockerTheme): void {
        slot.theme = theme;
        slot.workbenchTheme.type = this.defineEditorTheme(slot.workbenchTheme.id, theme);
    }

    protected finishPreview(nextWorkbenchId: string | undefined): void {
        if (this.previewed === undefined && this.previewSlots.length === 0) {
            return;
        }
        this.previewed = undefined;
        try {
            if (this.isPreviewTheme(this.themeService.getCurrentTheme())) {
                this.themeService.setCurrentTheme(nextWorkbenchId ?? this.themeAfterPreview(), false);
            }
            // If the theme to go back to is gone, this makes the workbench fall back to its default theme.
            this.previewRegistration?.dispose();
        } catch (error) {
            console.error('Locker themes: the preview could not be ended cleanly.', error);
        }
        this.previewRegistration = undefined;
        this.previewSlots = [];
        this.themeBeforePreview = undefined;
    }

    protected themeAfterPreview(): string {
        const selected = this.selectedWorkbenchId();
        if (selected !== undefined && this.isRegistered(selected)) {
            return selected;
        }
        if (this.themeBeforePreview !== undefined && this.isRegistered(this.themeBeforePreview)) {
            return this.themeBeforePreview;
        }
        return this.themeService.defaultTheme.id;
    }

    protected isPreviewTheme(workbenchTheme: Theme): boolean {
        return this.previewSlots.some(slot => slot.workbenchTheme === workbenchTheme);
    }

    /**
     * Registering or removing a workbench theme makes the workbench go back to the selected theme, which would
     * silently drop a running preview. This puts the preview back in the same turn, before anything is painted.
     */
    protected keepingPreview(change: () => void): void {
        const shown = this.previewed !== undefined && this.isPreviewTheme(this.themeService.getCurrentTheme());
        change();
        if (shown) {
            this.reassertPreview();
        }
    }

    /** Puts a running preview back on screen after the workbench has switched to another theme. */
    protected reassertPreview(): void {
        if (this.previewed !== undefined && !this.isPreviewTheme(this.themeService.getCurrentTheme())) {
            this.preview(this.previewed);
        }
    }

    // --- export and import ---------------------------------------------------------------------------------

    /** Asks where to save, then writes the theme as a `.lockertheme.json` file. */
    async exportToFile(id: string): Promise<void> {
        await this.exportThemeToFile(this.requireTheme(id).theme);
    }

    /** Like `exportToFile`, for a theme that is not stored, such as the one in the editor. Returns whether a file was written. */
    async exportThemeToFile(theme: LockerTheme): Promise<boolean> {
        const parsed = parseTheme(theme);
        if (!parsed.ok) {
            throw new Error(parsed.errors.join('\n'));
        }
        const chosen = await this.fileDialogs.showSaveDialog({
            title: 'Export theme',
            saveLabel: 'Export',
            inputValue: slugify(parsed.theme.name) + THEME_FILE_SUFFIX,
            filters: THEME_FILE_FILTERS
        });
        if (!chosen) {
            return false;
        }
        const target = this.withThemeFileSuffix(chosen);
        const alreadyConfirmed = target === chosen && this.saveDialogConfirmsOverwrite();
        if (!alreadyConfirmed && await this.files.exists(target)) {
            const replace = await confirmThemeAction('Replace file?', `"${target.path.base}" already exists. Replace it with this theme?`, 'Replace');
            if (!replace) {
                return false;
            }
        }
        await this.files.write(target, exportTheme(parsed.theme));
        this.messages.info(`Exported "${parsed.theme.name}" to ${target.path.fsPath()}`);
        return true;
    }

    /**
     * Whether the save dialog asks by itself before it hands back a file that already exists. The system dialogs of
     * Windows and macOS always do. On Linux it depends on the desktop, and the workbench's own dialog never asks, so
     * there the question is asked here: being asked twice is better than losing a file.
     */
    protected saveDialogConfirmsOverwrite(): boolean {
        if (!environment.electron.is() || !(isWindows || isOSX)) {
            return false;
        }
        // What the workbench's preload script hands the desktop app. It says whether system dialogs are in use.
        const desktop: TheiaCoreAPI | undefined = window.electronTheiaCore;
        return desktop?.useNativeElements === true;
    }

    /** A name typed without an extension still becomes a theme file. */
    protected withThemeFileSuffix(uri: URI): URI {
        return uri.path.ext ? uri : uri.parent.resolve(uri.path.base + THEME_FILE_SUFFIX);
    }

    /**
     * Asks for a `.lockertheme.json` file and adds it to the user's own themes. A file is data and nothing else: it
     * goes through the same validation as every other theme, and when it does not pass, nothing is added and every
     * problem is listed in one dialog. Returns the id of the new theme, or `undefined` when nothing was imported.
     */
    async importFromFile(): Promise<string | undefined> {
        const uri = await this.fileDialogs.showOpenDialog({
            title: 'Import theme',
            openLabel: 'Import',
            canSelectFiles: true,
            canSelectFolders: false,
            canSelectMany: false,
            filters: THEME_FILE_FILTERS
        });
        if (!uri) {
            return undefined;
        }
        const fileName = uri.path.base;
        let text: string;
        try {
            const stat = await this.files.resolve(uri, { resolveMetadata: true });
            // One character is at most four bytes, so a file above this is too long whatever it contains: do not even read it.
            if (stat.size > THEME_LIMITS.maxFileLength * 4) {
                await this.showProblems(fileName, [`Theme file is too large (the limit is ${THEME_LIMITS.maxFileLength / 1024} KB)`]);
                return undefined;
            }
            text = (await this.files.read(uri)).value;
        } catch (error) {
            await this.showProblems(fileName, [`The file could not be read: ${messageOf(error)}`]);
            return undefined;
        }
        const result = importTheme(text);
        if (!result.ok) {
            await this.showProblems(fileName, result.errors);
            return undefined;
        }
        const id = await this.saveCustom(result.theme);
        const name = this.getTheme(id)?.theme.name ?? result.theme.name;
        const adjusted = result.warnings.length === 0 ? '' : ` Adjusted on the way in: ${result.warnings.join('; ')}.`;
        this.messages.info(`Imported "${name}".${adjusted}`);
        return id;
    }

    protected async showProblems(fileName: string, problems: readonly string[]): Promise<void> {
        const intro = problems.length === 1
            ? `"${fileName}" was not imported because of this problem:`
            : `"${fileName}" was not imported because of these ${problems.length} problems:`;
        await new LockerThemeProblemsDialog('This theme file cannot be used', intro, problems).open();
    }

    // --- fonts ---------------------------------------------------------------------------------------------

    /**
     * The editor font settings the user has set themselves (in user, workspace or folder settings). Those win over
     * the fonts of a theme, so the Themes page mentions them.
     */
    getOwnEditorFontSettings(): string[] {
        return EDITOR_FONT_PREFERENCES.filter(key => {
            const found = this.preferences.inspect(key);
            return !!found && (found.globalValue !== undefined || found.workspaceValue !== undefined || found.workspaceFolderValue !== undefined);
        });
    }

    /**
     * EDITOR FONTS. A theme must not silently overwrite what the user has in their settings, so nothing is written
     * to any settings file. Instead the theme's code font, size, line height and ligatures become the DEFAULT value
     * of the four editor settings for as long as the theme is shown (`PreferenceSchemaService.registerOverride`, the
     * mechanism product defaults use). A value the user set themselves, in user, workspace or folder settings, still
     * wins, exactly as it wins over any other default, and removing the override restores the stock default.
     *
     * INTERFACE FONTS have no setting in the workbench, so there is nothing of the user's to overwrite: the style
     * sheet maps the `--locker-font-*` variables onto the workbench's font variables under the `locker-themed` class.
     */
    protected applyEditorFonts(theme: LockerTheme | undefined): void {
        const wanted = new Map<string, FontSetting>();
        if (theme) {
            wanted.set(EDITOR_FONT_FAMILY, codeFontFamily(theme));
            wanted.set(EDITOR_FONT_SIZE, theme.fonts.codeSize);
            wanted.set(EDITOR_LINE_HEIGHT, theme.fonts.lineHeight);
            wanted.set(EDITOR_FONT_LIGATURES, theme.fonts.ligatures);
        }
        for (const key of EDITOR_FONT_PREFERENCES) {
            const current = this.fontDefaults.get(key);
            const value = wanted.get(key);
            if (current?.value === value) {
                continue;
            }
            // The new default goes in before the old one comes out, so editors see one change and never the stock value in between.
            if (value === undefined) {
                this.fontDefaults.delete(key);
            } else {
                this.fontDefaults.set(key, { value, registration: this.preferenceSchema.registerOverride(key, undefined, value) });
            }
            current?.registration.dispose();
        }
    }

    // --- the root element ----------------------------------------------------------------------------------

    protected handleThemeChange(event: ThemeChangeEvent): void {
        this.decorate();
        // Going from one preview theme to the other is one more step of the same preview, not a change of themes.
        const previewStep = this.isPreviewTheme(event.newTheme) && !!event.oldTheme && this.isPreviewTheme(event.oldTheme);
        if (!previewStep) {
            this.onDidChangeEmitter.fire();
        }
    }

    /** Brings the root element and the editor font defaults in line with the theme that is active right now. */
    protected decorate(): void {
        try {
            const active = this.themeService.getCurrentTheme();
            const slot = this.previewSlots.find(candidate => candidate.workbenchTheme === active);
            const theme = slot ? slot.theme : this.registrations.get(fromWorkbenchThemeId(active.id) ?? '')?.theme;
            const root = document.documentElement;
            if (!theme) {
                root.classList.remove(ROOT_CLASS, ROOT_CLASS_DARK, ROOT_CLASS_LIGHT);
                for (const name of this.appliedVariables) {
                    root.style.removeProperty(name);
                }
                this.appliedVariables = [];
                this.applyEditorFonts(undefined);
                return;
            }
            // Every value comes out of the theme engine: hex colors, checked numbers and quoted font names, nothing else.
            const variables: Record<string, string> = { ...toCssVariables(theme), [CHROME_FONT_SIZE_VARIABLE]: `${chromeFontSize(theme.fonts.uiSize)}px` };
            for (const name of this.appliedVariables) {
                if (!(name in variables)) {
                    root.style.removeProperty(name);
                }
            }
            for (const name of Object.keys(variables)) {
                root.style.setProperty(name, variables[name]);
            }
            this.appliedVariables = Object.keys(variables);
            // The kind the workbench theme was registered with, see `defineEditorTheme`.
            const dark = active.type !== 'light';
            root.classList.add(ROOT_CLASS);
            root.classList.toggle(ROOT_CLASS_DARK, dark);
            root.classList.toggle(ROOT_CLASS_LIGHT, !dark);
            this.applyEditorFonts(theme);
        } catch (error) {
            console.error('Locker themes: the theme could not be applied to the page.', error);
        }
    }

    // --- registration --------------------------------------------------------------------------------------

    /** Defines the editor (Monaco) theme `name` from a Locker theme and returns whether it is a dark or a light one. */
    protected defineEditorTheme(name: string, theme: LockerTheme): 'dark' | 'light' {
        const json = toVsCodeTheme(theme);
        this.monacoThemeRegistry.register(json, undefined, name, json.type === 'light' ? 'vs' : 'vs-dark');
        return json.type;
    }

    /**
     * Registers a theme with the workbench, or replaces the one registered under the same id. Themes are registered
     * directly, not through `MonacoThemingService`: that one also caches every theme in IndexedDB and restores the
     * cached copy on the next start, which could then replace a newer built-in or edited theme with a stale one.
     * Locker's themes are registered from code and settings before the window is shown, so no cache is needed.
     */
    protected registerTheme(id: string, theme: LockerTheme): void {
        const workbenchId = toWorkbenchThemeId(id);
        const workbenchTheme: WorkbenchTheme = {
            id: workbenchId,
            type: this.defineEditorTheme(workbenchId, theme),
            label: theme.name,
            description: isCustomThemeId(id) ? 'Locker, your own' : 'Locker',
            editorTheme: workbenchId
        };
        // An older registration of the same id is replaced, not disposed: its disposable removes by id and would take the new one with it.
        this.registrations.set(id, { theme, registration: this.themeService.register(workbenchTheme) });
    }

    protected isRegistered(workbenchId: string): boolean {
        return this.themeService.getThemes().some(candidate => candidate.id === workbenchId);
    }

    protected selectedWorkbenchId(): string | undefined {
        const value = this.preferences.get<unknown>(COLOR_THEME_PREFERENCE);
        return typeof value === 'string' && value.length > 0 ? value : undefined;
    }

    protected entryOf(workbenchId: string | undefined): LockerThemeEntry | undefined {
        const id = fromWorkbenchThemeId(workbenchId);
        return id === undefined ? undefined : this.getTheme(id);
    }

    protected requireTheme(id: string): LockerThemeEntry {
        const entry = this.getTheme(id);
        if (!entry) {
            throw new Error('That theme no longer exists.');
        }
        return entry;
    }

    protected idAt(position: number): string | undefined {
        for (const [id, candidate] of this.customPositions) {
            if (candidate === position) {
                return id;
            }
        }
        return undefined;
    }

    // --- the stored list -----------------------------------------------------------------------------------

    protected handlePreferenceChange(preferenceName: string): void {
        if (preferenceName === CUSTOM_THEMES_PREFERENCE) {
            const value = this.preferences.get<unknown>(CUSTOM_THEMES_PREFERENCE);
            // The service's own writes come back as a change too, before or after the write is acknowledged. Whichever
            // comes first applies the list; the other one finds nothing left to do.
            if (JSON.stringify(value ?? []) !== JSON.stringify(this.storedList)) {
                this.applyStoredThemes(value);
            }
        } else if (preferenceName === COLOR_THEME_PREFERENCE) {
            const selected = this.selectedWorkbenchId();
            if (selected !== undefined && PREVIEW_WORKBENCH_IDS.includes(selected)) {
                // The workbench's own theme picker lists the preview while it runs. It is not a theme to keep.
                this.preferences.updateValue(COLOR_THEME_PREFERENCE, this.lastSelected).catch(error => console.error(error));
            } else {
                this.lastSelected = selected;
            }
            // The workbench has just switched to the theme the setting names (it hears of the change first). A preview
            // stays on screen for as long as it runs, whoever changed the selection underneath it.
            this.reassertPreview();
            this.onDidChangeEmitter.fire();
        } else if (EDITOR_FONT_PREFERENCES.includes(preferenceName)) {
            this.onDidChangeEmitter.fire();
        }
    }

    /** One change to the stored list at a time, in the order they were asked for. */
    protected enqueue<T>(task: () => Promise<T>): Promise<T> {
        const result = this.pendingWrites.then(task);
        this.pendingWrites = result.catch(() => undefined);
        return result;
    }

    protected async writeStoredThemes(list: unknown[]): Promise<void> {
        await this.preferences.set(CUSTOM_THEMES_PREFERENCE, list, PreferenceScope.User);
        this.applyStoredThemes(list);
    }

    /**
     * Makes the registered themes match the stored list: whatever is new or changed is registered, whatever is gone
     * is removed. An id follows from a theme's name and its place among themes with the same name, so a rename or a
     * removal can give a theme another id. When that happens to the theme on screen or to the selected theme, the
     * theme is followed to its new id instead of letting the workbench fall back to its default.
     */
    protected applyStoredThemes(value: unknown): void {
        const stored = readStoredThemes(value);
        const previous = this.customEntries;
        const previousPositions = this.customPositions;
        const sameLength = Array.isArray(value) && value.length === this.storedList.length;
        const successorOf = (id: string): StoredTheme | undefined => {
            const old = previous.find(entry => entry.id === id);
            if (!old) {
                return undefined;
            }
            return stored.themes.find(candidate => sameTheme(candidate.theme, old.theme))
                ?? (sameLength ? stored.themes.find(candidate => candidate.index === previousPositions.get(id)) : undefined);
        };
        const kept = new Set(stored.themes.map(candidate => candidate.id));
        const selectedId = fromWorkbenchThemeId(this.selectedWorkbenchId());
        let movedSelection: string | undefined;

        this.storedList = Array.isArray(value) ? [...value] : [];
        this.customEntries = stored.themes.map(candidate => ({ id: candidate.id, theme: candidate.theme, builtin: false }));
        this.customPositions = new Map(stored.themes.map(candidate => [candidate.id, candidate.index]));

        try {
            this.keepingPreview(() => {
                for (const candidate of stored.themes) {
                    const current = this.registrations.get(candidate.id);
                    if (!current || !sameTheme(current.theme, candidate.theme)) {
                        this.registerTheme(candidate.id, candidate.theme);
                    }
                }
                for (const [id, current] of [...this.registrations]) {
                    if (!isCustomThemeId(id) || kept.has(id)) {
                        continue;
                    }
                    const successor = successorOf(id);
                    if (successor && this.themeService.getCurrentTheme().id === toWorkbenchThemeId(id)) {
                        this.themeService.setCurrentTheme(toWorkbenchThemeId(successor.id), false);
                    }
                    if (successor && selectedId === id) {
                        movedSelection = successor.id;
                    }
                    this.registrations.delete(id);
                    current.registration.dispose();
                }
            });
        } catch (error) {
            console.error('Locker themes: your own themes could not be registered.', error);
        }
        if (movedSelection !== undefined) {
            this.changeSelection(movedSelection).catch(error => console.error('Locker themes: the selected theme could not be stored.', error));
        }
        this.decorate();
        this.reportProblems(stored.problems);
        this.onDidChangeEmitter.fire();
    }

    /** Tells the user, once for each problem, which stored themes were skipped and why. */
    protected reportProblems(problems: readonly StoredThemeProblem[]): void {
        const fresh = problems.filter(problem => {
            const key = `${problem.index}|${problem.label}|${problem.errors.join('|')}`;
            if (this.reportedProblems.has(key)) {
                return false;
            }
            this.reportedProblems.add(key);
            return true;
        });
        if (fresh.length === 0) {
            return;
        }
        const details = fresh.slice(0, 3).map(problem => `${problem.label}: ${problem.errors[0] ?? 'not a theme'}`).join('; ');
        const more = fresh.length > 3 ? `; and ${fresh.length - 3} more` : '';
        const subject = fresh.length === 1 ? 'One of your own themes' : `${fresh.length} of your own themes`;
        this.messages.warn(`${subject} in the "${CUSTOM_THEMES_PREFERENCE}" setting could not be read and ${fresh.length === 1 ? 'was' : 'were'} skipped. ${details}${more}`);
    }
}
