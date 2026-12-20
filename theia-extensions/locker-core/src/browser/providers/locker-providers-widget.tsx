/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ModelDiscoveryStatusService } from '@theia/ai-core/lib/browser';
import { CommandRegistry } from '@theia/core';
import { codicon, Message, ReactWidget } from '@theia/core/lib/browser';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { LOCKER_NAME } from '../../common/locker.js';
import { describeOpenRouterPrice, isAgentCandidate, OpenRouterModel, searchOpenRouterModels } from '../../common/openrouter-models.js';
import { explainProviderError } from '../../common/provider-errors.js';
import { LOCKER_OPEN_CLAUDE_CODE } from './locker-claude-code-contribution.js';
import { LockerModelChoice, LockerOtherKeySource, LockerProviders, LockerProviderState, LockerSaveResult } from './locker-providers.js';

export const LOCKER_PROVIDERS_WIDGET_ID = 'locker-providers';
export const LOCKER_PROVIDERS_WIDGET_LABEL = 'Providers & keys';

/** Theia AI's own configuration view, for everything this page does not cover (Ollama, agents, prompts…). */
const AI_CONFIGURATION_COMMAND = 'aiConfiguration:open';

/** The backend registers at most this many OpenRouter models. */
const MAX_SELECTED_MODELS = 40;
const VISIBLE_RESULTS = 25;

type StatusKind = 'none' | 'busy' | 'saved' | 'ok' | 'problem';

interface ProviderStatus {
    readonly kind: StatusKind;
    readonly label: string;
    readonly detail?: string;
}

const OTHER_KEY_LABELS: Record<LockerOtherKeySource, string | undefined> = {
    'none': undefined,
    'environment-found': undefined,
    'environment': 'key from your environment',
    'settings': 'key from your settings file'
};

@injectable()
export class LockerProvidersWidget extends ReactWidget {

    static readonly ID = LOCKER_PROVIDERS_WIDGET_ID;
    static readonly LABEL = LOCKER_PROVIDERS_WIDGET_LABEL;

    @inject(LockerProviders)
    protected readonly providers: LockerProviders;

    @inject(ModelDiscoveryStatusService)
    protected readonly discovery: ModelDiscoveryStatusService;

    @inject(WindowService)
    protected readonly windowService: WindowService;

    @inject(CommandRegistry)
    protected readonly commands: CommandRegistry;

    protected catalog: OpenRouterModel[] | undefined;
    protected catalogError: string | undefined;
    protected catalogLoading = false;
    protected modelChoices: LockerModelChoice[] = [];
    /** Whether the `claude` command-line tool was found. Nothing about it is shown until it was. */
    protected claudeCodeInstalled = false;

    @postConstruct()
    protected init(): void {
        this.id = LockerProvidersWidget.ID;
        this.title.label = LockerProvidersWidget.LABEL;
        this.title.caption = LockerProvidersWidget.LABEL;
        this.title.closable = true;
        this.title.iconClass = codicon('key');
        this.addClass('locker-page');
        this.node.tabIndex = 0;
        this.toDispose.push(this.providers.onDidChange(() => this.refresh()));
        this.refresh();
        this.lookForClaudeCode();
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
        // Again each time the page is opened: the tool may have been installed since.
        this.lookForClaudeCode();
    }

    protected lookForClaudeCode(): void {
        this.providers.isClaudeCodeInstalled().then(installed => {
            if (installed !== this.claudeCodeInstalled && !this.isDisposed) {
                this.claudeCodeInstalled = installed;
                this.update();
            }
        });
    }

    protected refresh(): void {
        this.providers.getModelChoices().then(choices => {
            this.modelChoices = choices;
            this.update();
        }, () => this.update());
        if (this.providers.getState('openrouter').key.stored && !this.catalog && !this.catalogLoading && !this.catalogError) {
            this.loadCatalog();
        }
        this.update();
    }

    protected loadCatalog = (): void => {
        this.catalogLoading = true;
        this.catalogError = undefined;
        this.update();
        this.providers.getOpenRouterCatalog().then(catalog => {
            this.catalog = catalog;
        }, error => {
            this.catalogError = error instanceof Error ? error.message : String(error);
        }).finally(() => {
            this.catalogLoading = false;
            this.update();
        });
    };

    protected openLink = (url: string): void => {
        this.windowService.openNewWindow(url, { external: true });
    };

    protected render(): React.ReactNode {
        const keychain = this.providers.keychain;
        return <div className='locker-page-content'>
            <header className='locker-page-header'>
                <h1>{LockerProvidersWidget.LABEL}</h1>
                <p>
                    Connect the AI you want {LOCKER_NAME} to use. You bring your own key, and your messages and code go
                    straight from this computer to the provider you pick. Nothing is sent anywhere else.
                </p>
            </header>
            {keychain && !keychain.persistent && <div className='locker-note locker-note-warning'>
                <span className={codicon('warning')} />
                <span>
                    No system keychain was found on this computer, so keys are only kept until you close {LOCKER_NAME}. Install and
                    unlock a keyring (for example GNOME Keyring or KWallet) to have them remembered.
                </span>
            </div>}
            {keychain?.persistent && <div className='locker-note'>
                <span className={codicon('lock')} />
                <span>Keys are stored in your system keychain, never in a settings file. {LOCKER_NAME} cannot show a saved key again, only replace or remove it.</span>
            </div>}
            {this.providers.states.map(state => <ProviderCard
                key={state.info.id}
                state={state}
                status={this.statusOf(state)}
                otherKey={this.providers.getOtherKeySource(state.info.id)}
                onSave={key => this.providers.saveKey(state.info.id, key)}
                onTest={() => { this.providers.testKey(state.info.id); }}
                onRemove={() => { this.providers.removeKey(state.info.id); }}
                onAllowEnvironmentKey={allowed => { this.providers.setEnvironmentKeyAllowed(state.info.id, allowed); }}
                onOpenLink={this.openLink}>
                {state.info.id === 'openrouter' && state.key.stored && <OpenRouterModels
                    catalog={this.catalog}
                    loading={this.catalogLoading}
                    error={this.catalogError}
                    selection={this.providers.getOpenRouterSelection()}
                    onChange={selection => { this.providers.setOpenRouterSelection(selection); }}
                    onSuggest={() => { this.providers.selectSuggestedOpenRouterModels(); }}
                    onRetry={this.loadCatalog} />}
            </ProviderCard>)}
            <section className='locker-card'>
                <div className='locker-card-title'><h2>Default model</h2></div>
                <p className='locker-muted'>
                    The model new chats start with. You can still switch models for a single chat from the chat box.
                </p>
                <select
                    className='theia-select locker-default-model'
                    aria-label='Default model'
                    value={this.providers.getDefaultModel() ?? ''}
                    onChange={event => { this.providers.setDefaultModel(event.target.value || undefined); }}>
                    <option value=''>Automatic: the best connected model (Claude, then GPT, then Gemini)</option>
                    {this.defaultModelOptions().map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
                </select>
            </section>
            {this.claudeCodeInstalled && <section className='locker-card locker-claude-code'>
                <div className='locker-card-title'><h2>Have a Claude subscription?</h2></div>
                <p className='locker-muted'>
                    {LOCKER_NAME}'s own agent needs an API key. If you use Claude Code with your subscription, you can run it in a
                    terminal here, next to your files.
                </p>
                <button className='theia-button secondary' onClick={() => this.commands.executeCommand(LOCKER_OPEN_CLAUDE_CODE.id)}>
                    Open Claude Code
                </button>
            </section>}
            <footer className='locker-page-footer'>
                <span>Running models on your own computer with Ollama, or want to tune agents and prompts?</span>
                <button className='theia-button secondary' onClick={() => this.commands.executeCommand(AI_CONFIGURATION_COMMAND)}>
                    Open AI settings
                </button>
            </footer>
        </div>;
    }

    /** The connected models, plus the pinned one even when it is not connected right now. */
    protected defaultModelOptions(): LockerModelChoice[] {
        const pinned = this.providers.getDefaultModel();
        if (pinned && !this.modelChoices.some(choice => choice.id === pinned)) {
            return [{ id: pinned, label: `${pinned} (not connected)` }, ...this.modelChoices];
        }
        return this.modelChoices;
    }

    protected statusOf(state: LockerProviderState): ProviderStatus {
        if (state.busy) {
            return { kind: 'busy', label: state.busy === 'saving' ? 'Saving…' : state.busy === 'testing' ? 'Testing…' : 'Removing…' };
        }
        if (state.test) {
            // A refused save leaves no key behind; the message then explains what was wrong with the input.
            return { kind: state.test.ok ? 'ok' : 'problem', label: state.test.ok ? 'Connected' : state.key.stored ? 'Problem' : 'Not saved', detail: state.test.message };
        }
        const otherKey = this.providers.getOtherKeySource(state.info.id);
        if (!state.key.stored && (otherKey === 'none' || otherKey === 'environment-found')) {
            return { kind: 'none', label: 'Not connected' };
        }
        const discovered = state.info.discoveryId ? this.discovery.getStatus(state.info.discoveryId) : undefined;
        if (discovered?.state === 'fetching') {
            return { kind: 'busy', label: 'Checking…' };
        }
        if (discovered?.state === 'error' || (discovered?.state === 'ready' && discovered.fromCache)) {
            // The provider's own wording ("401 Incorrect API key provided…") becomes a sentence that says what to do.
            return { kind: 'problem', label: 'Problem', detail: explainProviderError(state.info.label, discovered.message ?? 'the model list could not be loaded') };
        }
        if (discovered?.state === 'ready') {
            const count = discovered.discovered?.length ?? 0;
            return { kind: 'ok', label: 'Connected', detail: `${count} ${count === 1 ? 'model' : 'models'} available.` };
        }
        return { kind: 'saved', label: 'Key saved' };
    }
}

interface ProviderCardProps {
    readonly state: LockerProviderState;
    readonly status: ProviderStatus;
    /** Where the key comes from when none is saved in the keychain. */
    readonly otherKey: LockerOtherKeySource;
    readonly children?: React.ReactNode;
    onSave(key: string): Promise<LockerSaveResult>;
    onTest(): void;
    onRemove(): void;
    onAllowEnvironmentKey(allowed: boolean): void;
    onOpenLink(url: string): void;
}

function ProviderCard(props: ProviderCardProps): React.JSX.Element {
    const { state, status, otherKey } = props;
    const { info, key } = state;
    const [draft, setDraft] = React.useState('');
    const source = key.stored ? (key.hint ? `key ends in ${key.hint}` : undefined) : OTHER_KEY_LABELS[otherKey];
    const busy = !!state.busy;
    const trimmed = draft.trim();
    const save = async (): Promise<void> => {
        if (!trimmed || busy) {
            return;
        }
        const result = await props.onSave(trimmed);
        if (result.stored) {
            setDraft('');
        }
    };
    const unusualPrefix = !!trimmed && !!info.keyPrefix && !trimmed.startsWith(info.keyPrefix);
    const inputId = `locker-key-${info.id}`;
    return <section className='locker-card' data-provider={info.id} data-status={status.kind}>
        <div className='locker-card-title'>
            <h2>{info.label}</h2>
            <span className={`locker-status locker-status-${status.kind}`}>
                <span className='locker-status-dot' />
                {status.label}{source ? ` · ${source}` : ''}
            </span>
        </div>
        <p className='locker-muted'>
            {info.blurb}{' '}
            <a role='button' tabIndex={0} onClick={() => props.onOpenLink(info.keyUrl)}
                onKeyDown={event => { if (event.key === 'Enter') { props.onOpenLink(info.keyUrl); } }}>
                Get a key
            </a>
        </p>
        <div className='locker-key-row'>
            <label className='locker-visually-hidden' htmlFor={inputId}>{info.label} API key</label>
            <input
                id={inputId}
                className='theia-input locker-key-input'
                type='password'
                autoComplete='off'
                spellCheck={false}
                placeholder={key.stored ? 'Paste a new key to replace the saved one'
                    : otherKey === 'environment' ? 'Paste a key to use it instead of the one from your environment'
                        : `Paste your ${info.label} API key`}
                value={draft}
                disabled={busy}
                onChange={event => setDraft(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') { save(); } }} />
            <button className='theia-button' disabled={busy || !trimmed} onClick={save}>Save and test</button>
            {(key.stored || otherKey === 'environment' || otherKey === 'settings') &&
                <button className='theia-button secondary' disabled={busy} onClick={props.onTest}>Test</button>}
            {key.stored && <button className='theia-button secondary' disabled={busy} onClick={props.onRemove}>Remove</button>}
            {otherKey === 'environment' &&
                <button className='theia-button secondary' disabled={busy} onClick={() => props.onAllowEnvironmentKey(false)}>Stop using it</button>}
        </div>
        {otherKey === 'environment-found' && <div className='locker-hint locker-environment-key'>
            <span>A key was found in your environment (<code>{info.environmentVariable}</code>).</span>
            <button className='theia-button secondary' disabled={busy} onClick={() => props.onAllowEnvironmentKey(true)}>Use it</button>
        </div>}
        {otherKey === 'settings' && <div className='locker-hint'>
            This key is saved as plain text in your settings file, because no system keychain was available to move it to.
        </div>}
        {unusualPrefix && <div className='locker-hint'>
            Keys from {info.label} usually start with <code>{info.keyPrefix}</code>. Make sure this is the right key.
        </div>}
        {status.detail && <div className={`locker-result locker-result-${status.kind}`} role='status'>
            <span className={codicon(status.kind === 'ok' ? 'pass' : status.kind === 'problem' ? 'error' : 'info')} />
            <span>{status.detail}</span>
        </div>}
        {props.children}
    </section>;
}

interface OpenRouterModelsProps {
    readonly catalog: OpenRouterModel[] | undefined;
    readonly loading: boolean;
    readonly error: string | undefined;
    readonly selection: string[];
    onChange(selection: string[]): void;
    onSuggest(): void;
    onRetry(): void;
}

function OpenRouterModels(props: OpenRouterModelsProps): React.JSX.Element {
    const { catalog, selection } = props;
    const [query, setQuery] = React.useState('');
    const selected = new Set(selection);
    const full = selection.length >= MAX_SELECTED_MODELS;
    const toggle = (id: string): void => props.onChange(selected.has(id) ? selection.filter(other => other !== id) : [...selection, id]);

    const byId = new Map((catalog ?? []).map(model => [model.id, model]));
    const matches = catalog ? searchOpenRouterModels(catalog, query) : [];
    // Models the agent can fully use come first, the newest of them on top.
    const ordered = [...matches].sort((a, b) =>
        Number(isAgentCandidate(b)) - Number(isAgentCandidate(a)) || (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id));
    const results = query.trim() ? ordered.slice(0, VISIBLE_RESULTS) : [];

    return <div className='locker-models'>
        <div className='locker-models-header'>
            <h3>Models in the model picker ({selection.length})</h3>
            <button className='theia-button secondary' disabled={!catalog} onClick={props.onSuggest}
                title='Replace the list with a starter set: a balanced model from each big vendor, two cheap ones and two free ones'>
                Use suggested
            </button>
        </div>
        {selection.length === 0 && <div className='locker-hint'>No models chosen yet. Search below or use the suggested set.</div>}
        <ul className='locker-model-list'>
            {selection.map(id => <ModelRow key={id} id={id} model={byId.get(id)} checked={true} disabled={false} known={!catalog || byId.has(id)} onToggle={toggle} />)}
        </ul>
        <input
            className='theia-input locker-model-search'
            type='search'
            aria-label='Search OpenRouter models'
            placeholder={catalog ? `Search ${catalog.length} models, for example "gemini" or "free"` : 'Loading models…'}
            value={query}
            disabled={!catalog}
            onChange={event => setQuery(event.target.value)} />
        {props.loading && <div className='locker-hint'>Loading the model list from OpenRouter…</div>}
        {props.error && <div className='locker-result locker-result-problem' role='status'>
            <span className={codicon('error')} />
            <span>{props.error}</span>
            <button className='theia-button secondary' onClick={props.onRetry}>Try again</button>
        </div>}
        {query.trim() && catalog && <ul className='locker-model-list'>
            {results.filter(model => !selected.has(model.id)).map(model =>
                <ModelRow key={model.id} id={model.id} model={model} checked={false} disabled={full} known={true} onToggle={toggle} />)}
            {results.length === 0 && <li className='locker-hint'>No model matches “{query.trim()}”.</li>}
            {ordered.length > results.length && <li className='locker-hint'>
                Showing {results.length} of {ordered.length} matches. Type more to narrow it down.
            </li>}
        </ul>}
        {full && <div className='locker-hint'>That is the most models the picker holds ({MAX_SELECTED_MODELS}). Remove one to add another.</div>}
    </div>;
}

interface ModelRowProps {
    readonly id: string;
    readonly model: OpenRouterModel | undefined;
    readonly checked: boolean;
    readonly disabled: boolean;
    /** `false` when OpenRouter no longer lists a model the user chose earlier. */
    readonly known: boolean;
    onToggle(id: string): void;
}

function ModelRow(props: ModelRowProps): React.JSX.Element {
    const { id, model } = props;
    const facts: string[] = [];
    if (model) {
        facts.push(describeOpenRouterPrice(model));
        if (model.contextLength) {
            facts.push(`${Math.round(model.contextLength / 1000)}k context`);
        }
    }
    return <li className='locker-model-row'>
        <label>
            <input type='checkbox' checked={props.checked} disabled={props.disabled && !props.checked} onChange={() => props.onToggle(id)} />
            <span className='locker-model-name'>{model?.name ?? id}</span>
            <code className='locker-model-id'>{id}</code>
            <span className='locker-model-facts'>{facts.join(' · ')}</span>
            {model && !model.supportsTools &&
                <span className='locker-badge locker-badge-warning' title='This model cannot call tools, so it can chat but not read or edit your files'>chat only</span>}
            {!props.known && <span className='locker-badge locker-badge-warning' title='OpenRouter no longer lists this model'>not listed</span>}
        </label>
    </li>;
}
