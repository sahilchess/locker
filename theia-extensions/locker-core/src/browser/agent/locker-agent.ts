/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { AbstractStreamParsingChatAgent } from '@theia/ai-chat/lib/common/chat-agents';
import { LanguageModelRequirement, PromptVariantSet } from '@theia/ai-core';
import { PreferenceSchema, PreferenceScope } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { PromptService } from '@theia/ai-core/lib/common/prompt-service';
import { LOCKER_NAME } from '../../common/locker.js';
import { COMMANDS_SEE_PROVIDER_KEYS_PREFERENCE } from '../../common/provider-env.js';
import { DEFAULT_MESSAGE_BUDGET_USD, MESSAGE_BUDGET_PREFERENCE } from '../../common/cost/chat-cost.js';
import { LOCKER_AGENT_TOOL_IDS, LOCKER_GENERAL_BIOME_FRAGMENT, LOCKER_SYSTEM_PROMPT, LOCKER_SYSTEM_PROMPT_ID } from './locker-agent-prompt.js';

export const LOCKER_AGENT_ID = 'Locker';

/**
 * Both settings guard the user, so they are user settings only: a settings file inside a project cannot set
 * them. Locker also reads them from the user's settings alone, see `readUserOwnedSetting`.
 */
export const LockerAgentPreferenceSchema: PreferenceSchema = {
    scope: PreferenceScope.User,
    properties: {
        [COMMANDS_SEE_PROVIDER_KEYS_PREFERENCE]: {
            type: 'boolean',
            default: false,
            description: 'Let commands the agent runs see the AI provider API keys in your environment (such as ANTHROPIC_API_KEY or OPENAI_API_KEY). ' +
                'Off by default, so that a command cannot print a key into the chat. Turn it on when the agent needs to run your own program that uses one of these keys. ' +
                'A terminal you open yourself always has them. This is a user setting: a project\'s own settings file cannot change it.'
        },
        [MESSAGE_BUDGET_PREFERENCE]: {
            type: 'number',
            minimum: 0,
            default: DEFAULT_MESSAGE_BUDGET_USD,
            description: 'Message Budget: the most that answering one chat message may cost, in US dollars, before Locker pauses the agent and tells you. ' +
                'The cost is an estimate from list prices, and models without a known price are not counted. 0 turns the limit off. ' +
                'This is a user setting: a project\'s own settings file cannot change it.'
        }
    }
};

/**
 * Locker's own chat agent: it reads, searches and edits the project and runs commands, asking first for
 * anything that changes the user's files or machine. The biome the user is in adds to its prompt and tools.
 */
@injectable()
export class LockerAgent extends AbstractStreamParsingChatAgent {

    readonly id = LOCKER_AGENT_ID;
    readonly name = LOCKER_AGENT_ID;
    readonly languageModelRequirements: LanguageModelRequirement[] = [{ purpose: 'chat', identifier: 'default/code' }];
    protected readonly defaultLanguageModelPurpose = 'chat';

    override iconClass = 'codicon codicon-hubot';
    override description = `${LOCKER_NAME}'s coding agent. It can look through the project, edit files and run commands, ` +
        'and asks before it changes anything. The biome you are in gives it extra knowledge and tools.';
    override prompts: PromptVariantSet[] = [{ id: LOCKER_SYSTEM_PROMPT_ID, defaultVariant: LOCKER_SYSTEM_PROMPT, variants: [] }];
    override functions = [...LOCKER_AGENT_TOOL_IDS];
    protected override systemPromptId: string | undefined = LOCKER_SYSTEM_PROMPT_ID;
}

/** Makes sure the biome part of the agent's prompt always exists, so the prompt never shows a hole. */
@injectable()
export class LockerAgentPromptContribution implements FrontendApplicationContribution {

    @inject(PromptService)
    protected readonly promptService: PromptService;

    onStart(): void {
        if (!this.promptService.getRawPromptFragment(LOCKER_GENERAL_BIOME_FRAGMENT.id)) {
            this.promptService.addBuiltInPromptFragment(LOCKER_GENERAL_BIOME_FRAGMENT);
        }
    }
}
