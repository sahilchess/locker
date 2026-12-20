// SPDX-License-Identifier: MIT

import { Emitter, Event, PreferenceService } from '@theia/core';
import { FrontendApplicationContribution, StorageService } from '@theia/core/lib/browser';
import { Deferred } from '@theia/core/lib/common/promise-util';
import { inject, injectable } from '@theia/core/shared/inversify';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { COMMANDS_SEE_PROVIDER_KEYS_PREFERENCE } from 'locker-core-ext/lib/common';
import { BiomeMatch } from '../common/biome-detect.js';
import { BiomeManifest, GENERAL_BIOME_ID, ProjectBiomeOverride } from '../common/biome-manifest.js';
import { BiomeInfo, BiomeToolCallOptions, BiomeToolInfo, LockerBiomeService, WorkspaceBiomes } from '../common/biome-protocol.js';
import { GODOT_PATH_PREFERENCE, OFFER_DETECTED_BIOME_PREFERENCE } from './locker-biome-preferences.js';

/** What Locker remembers about the biome of one project folder. Kept with the window's other state for that folder. */
interface RememberedBiome {
    /** The biome the user chose for this folder. */
    biome?: string;
    /** Biomes the user said "not now" to, so the offer is not repeated on every start. */
    declined?: string[];
}

const STORAGE_KEY = 'locker.biome';
/** A biome picked on the start screen before a folder was open, applied to the folder opened next. */
const PENDING_KEY = 'locker.biome.pending';
/** How long a start screen pick stays valid: long enough to choose a folder, short enough not to surprise later. */
const PENDING_MAX_AGE_MS = 10 * 60 * 1000;

/** Used when the biomes that ship with Locker could not be read, so there is always a biome to be in. */
const FALLBACK_GENERAL: BiomeInfo = {
    manifest: {
        id: GENERAL_BIOME_ID,
        name: 'General',
        tagline: 'A clean AI workspace for any kind of project',
        icon: 'codicon-globe',
        color: '#7c5cff',
        detect: [],
        extensions: [],
        agent: { prompt: 'agent.md', tools: [], starterPrompts: [] },
        actions: []
    },
    prompt: 'No platform is assumed for this project. Work out the language, framework and tools from the files, and follow the project\'s own conventions.'
};

/**
 * Which biomes exist and which one this window is in. A window is always in exactly one biome: the one the user
 * chose for the open folder, else the one the project's own file names, else General. When the folder looks like
 * another biome, that one is offered and nothing changes until the user says yes.
 */
@injectable()
export class LockerBiomes implements FrontendApplicationContribution {

    @inject(LockerBiomeService)
    protected readonly service: LockerBiomeService;

    @inject(WorkspaceService)
    protected readonly workspaceService: WorkspaceService;

    @inject(WorkspaceTrustService)
    protected readonly trustService: WorkspaceTrustService;

    @inject(StorageService)
    protected readonly storage: StorageService;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    /** Fires when the biome, the list of biomes, the offer or the project's notes changed. */
    readonly onDidChange: Event<void> = this.onDidChangeEmitter.event;

    protected readonly onDidEnterEmitter = new Emitter<string>();
    /** Fires with the biome's id when the user puts the window into a biome, not when a window opens in one. */
    readonly onDidEnter: Event<string> = this.onDidEnterEmitter.event;

    protected readonly readyDeferred = new Deferred<void>();
    /** Resolves once the biomes are loaded and the open folder has been looked at. Never rejects. */
    readonly ready: Promise<void> = this.readyDeferred.promise;

    protected biomes: BiomeInfo[] = [FALLBACK_GENERAL];
    protected toolInfos: BiomeToolInfo[] = [];
    protected catalogProblems: string[] = [];
    protected workspaceProblems: string[] = [];
    protected currentId = GENERAL_BIOME_ID;
    protected root: string | undefined;
    protected matches: BiomeMatch[] = [];
    protected override: ProjectBiomeOverride | undefined;
    protected remembered: RememberedBiome = {};
    /** Counts looks at the folder, so that a slow one cannot overwrite a newer one. */
    protected inspection = 0;

    onStart(): void {
        this.load().catch(error => console.error('Locker: the biomes could not be set up.', error)).finally(() => this.readyDeferred.resolve());
    }

    protected async load(): Promise<void> {
        try {
            const catalog = await this.service.getCatalog();
            this.biomes = catalog.biomes.some(biome => biome.manifest.id === GENERAL_BIOME_ID) ? catalog.biomes : [FALLBACK_GENERAL, ...catalog.biomes];
            this.toolInfos = catalog.tools;
            this.catalogProblems = catalog.problems;
        } catch (error) {
            this.catalogProblems = [`The biomes could not be loaded: ${error instanceof Error ? error.message : String(error)}`];
        }
        for (const problem of this.catalogProblems) {
            console.warn(`Locker biomes: ${problem}`);
        }
        this.onDidChangeEmitter.fire();
        await this.workspaceService.roots;
        await this.inspectWorkspace();
        this.workspaceService.onWorkspaceChanged(() => this.inspectWorkspace());
        this.trustService.onDidChangeWorkspaceTrust(() => this.inspectWorkspace());
        this.preferences.onPreferenceChanged(change => {
            if (change.preferenceName === OFFER_DETECTED_BIOME_PREFERENCE) {
                this.onDidChangeEmitter.fire();
            }
        });
    }

    /** Looks at the open folder again and settles which biome the window is in. */
    protected async inspectWorkspace(): Promise<void> {
        const inspection = ++this.inspection;
        const rootStat = this.workspaceService.tryGetRoots()[0];
        const root = rootStat ? rootStat.resource.path.fsPath() : undefined;
        if (!root) {
            this.root = undefined;
            this.matches = [];
            this.override = undefined;
            this.workspaceProblems = [];
            this.remembered = {};
            this.currentId = GENERAL_BIOME_ID;
            this.onDidChangeEmitter.fire();
            return;
        }
        // The folder's name can be shown at once; what is in it takes a moment longer.
        if (this.root !== root) {
            this.root = root;
            this.matches = [];
            this.override = undefined;
            this.workspaceProblems = [];
            this.remembered = {};
            this.currentId = GENERAL_BIOME_ID;
            this.onDidChangeEmitter.fire();
        }
        const [found, remembered] = await Promise.all([
            this.service.inspectWorkspace(root).catch((): WorkspaceBiomes => ({ matches: [], problems: [] })),
            this.storage.getData<RememberedBiome>(STORAGE_KEY, {})
        ]);
        if (inspection !== this.inspection) {
            return;
        }
        this.matches = found.matches;
        this.workspaceProblems = found.problems;
        this.remembered = remembered ?? {};
        const pending = this.takePendingChoice();
        if (pending && this.find(pending)) {
            this.remembered = { ...this.remembered, biome: pending };
            await this.storage.setData(STORAGE_KEY, this.remembered);
        }
        for (const problem of this.workspaceProblems) {
            console.warn(`Locker biomes: ${problem}`);
        }
        this.settle(undefined);
        // What a project says about itself only counts in a folder the user trusts, and the answer to "do you
        // trust this folder?" can take as long as the user likes. Until then the window goes without it.
        const override = found.override;
        if (override) {
            this.trustService.getWorkspaceTrust().then(trusted => {
                if (trusted && inspection === this.inspection) {
                    this.settle(override);
                }
            }, () => undefined);
        }
    }

    /** Works out the biome of the window from what the user chose for this folder and what the project asks for. */
    protected settle(override: ProjectBiomeOverride | undefined): void {
        this.override = override;
        const chosen = [this.remembered.biome, override?.biome].find(id => !!id && !!this.find(id));
        this.currentId = chosen ?? GENERAL_BIOME_ID;
        this.onDidChangeEmitter.fire();
    }

    protected find(id: string | undefined): BiomeInfo | undefined {
        return this.biomes.find(biome => biome.manifest.id === id);
    }

    /** Every biome, General first. */
    get all(): readonly BiomeInfo[] {
        return this.biomes;
    }

    /** The biome this window is in. */
    get current(): BiomeInfo {
        return this.find(this.currentId) ?? this.biomes[0];
    }

    /** Absolute path of the open folder, when one is open. */
    get workspaceRoot(): string | undefined {
        return this.root;
    }

    /** Ids of the biomes the open folder looks like, best first. */
    get detectedIds(): readonly string[] {
        return this.matches.map(match => match.id);
    }

    /**
     * The biome the open folder looks like, when the window is not in it and the user has neither chosen a biome
     * for this folder nor turned this one down.
     */
    get suggested(): BiomeInfo | undefined {
        if (!this.root || this.remembered.biome || this.override?.biome || !this.preferences.get<boolean>(OFFER_DETECTED_BIOME_PREFERENCE, true)) {
            return undefined;
        }
        const best = this.matches.find(match => match.id !== GENERAL_BIOME_ID && !this.remembered.declined?.includes(match.id));
        const biome = best ? this.find(best.id) : undefined;
        return biome && biome.manifest.id !== this.currentId ? biome : undefined;
    }

    /** What the project's own `.locker/locker-biome.json` adds to the agent's prompt. Empty in an untrusted folder. */
    get projectNotes(): string | undefined {
        return this.override?.promptAppend;
    }

    /** The tools biomes can give the agent. */
    get tools(): readonly BiomeToolInfo[] {
        return this.toolInfos;
    }

    /** What went wrong while loading biomes or reading the project's biome file, in words for the user. */
    get problems(): readonly string[] {
        return [...this.catalogProblems, ...this.workspaceProblems];
    }

    /** The manifest of a biome by id. */
    manifestOf(id: string): BiomeManifest | undefined {
        return this.find(id)?.manifest;
    }

    /** Puts the window into a biome and remembers that for the open folder. */
    async enter(id: string): Promise<void> {
        if (!this.find(id)) {
            return;
        }
        this.currentId = id;
        if (this.root) {
            this.remembered = { ...this.remembered, biome: id };
            await this.storage.setData(STORAGE_KEY, this.remembered);
        }
        this.onDidChangeEmitter.fire();
        this.onDidEnterEmitter.fire(id);
    }

    /** Stops offering a biome for the open folder. */
    async decline(id: string): Promise<void> {
        if (!this.root || this.remembered.declined?.includes(id)) {
            return;
        }
        this.remembered = { ...this.remembered, declined: [...(this.remembered.declined ?? []), id] };
        await this.storage.setData(STORAGE_KEY, this.remembered);
        this.onDidChangeEmitter.fire();
    }

    /**
     * Remembers a biome picked while no folder is open. Opening a folder reloads the window, so the pick is kept
     * where the next window can read it, and only for a few minutes.
     */
    setPendingChoice(id: string): void {
        try {
            window.localStorage.setItem(PENDING_KEY, JSON.stringify({ biome: id, at: Date.now() }));
        } catch {
            // Without storage the folder simply opens in the biome it would have had anyway.
        }
    }

    protected takePendingChoice(): string | undefined {
        try {
            const raw = window.localStorage.getItem(PENDING_KEY);
            if (!raw) {
                return undefined;
            }
            window.localStorage.removeItem(PENDING_KEY);
            const parsed: unknown = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') {
                return undefined;
            }
            const { biome, at } = parsed as { biome?: unknown; at?: unknown };
            return typeof biome === 'string' && typeof at === 'number' && Date.now() - at < PENDING_MAX_AGE_MS ? biome : undefined;
        } catch {
            return undefined;
        }
    }

    /** What every tool call and action of a biome needs to know about this window. Undefined while no folder is open. */
    callOptions(): BiomeToolCallOptions | undefined {
        if (!this.root) {
            return undefined;
        }
        const godotPath = this.userSetting<string>(GODOT_PATH_PREFERENCE, '').trim();
        return {
            workspaceRoot: this.root,
            keepProviderKeys: this.userSetting<boolean>(COMMANDS_SEE_PROVIDER_KEYS_PREFERENCE, false),
            godotPath: godotPath || undefined
        };
    }

    /**
     * A setting as the user set it for themselves. A project's own settings file is left out on purpose: these
     * settings name a program to run and decide whether commands see the user's keys, and a downloaded project
     * must not get to choose either.
     */
    protected userSetting<T extends string | boolean>(name: string, fallback: T): T {
        const setting = this.preferences.inspect<T>(name);
        return setting?.globalValue ?? setting?.defaultValue ?? fallback;
    }
}
