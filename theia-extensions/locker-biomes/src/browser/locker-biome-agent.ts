// SPDX-License-Identifier: MIT

import { PromptService } from '@theia/ai-core/lib/common/prompt-service';
import { Event } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LOCKER_BIOME_FRAGMENT_ID, LockerChatStarters } from 'locker-core-ext/lib/browser';
import { buildBiomePrompt } from '../common/biome-prompt.js';
import { LockerBiomes } from './locker-biomes.js';

/**
 * Makes the agent work in the biome the window is in: the biome's part of the system prompt, which is also what
 * hands the agent the biome's tools, and the example requests of an empty chat.
 */
@injectable()
export class LockerBiomeAgent implements FrontendApplicationContribution, LockerChatStarters {

    @inject(LockerBiomes)
    protected readonly biomes: LockerBiomes;

    @inject(PromptService)
    protected readonly promptService: PromptService;

    protected current: string | undefined;

    get onDidChange(): Event<void> {
        return this.biomes.onDidChange;
    }

    onStart(): void {
        this.biomes.onDidChange(() => this.update());
        this.update();
    }

    protected update(): void {
        const { manifest, prompt } = this.biomes.current;
        const template = buildBiomePrompt(manifest, prompt, {
            knownTools: new Set(this.biomes.tools.map(tool => tool.name)),
            projectNotes: this.biomes.projectNotes
        });
        if (template !== this.current) {
            this.current = template;
            this.promptService.addBuiltInPromptFragment({ id: LOCKER_BIOME_FRAGMENT_ID, template });
        }
    }

    getStarters(): readonly string[] {
        return this.biomes.current.manifest.agent.starterPrompts;
    }
}
