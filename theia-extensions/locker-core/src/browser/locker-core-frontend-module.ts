/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import '../../src/browser/style/index.css';

import { AnthropicFrontendApplicationContribution } from '@theia/ai-anthropic/lib/browser/anthropic-frontend-application-contribution';
import { GoogleFrontendApplicationContribution } from '@theia/ai-google/lib/browser/google-frontend-application-contribution';
import { ChatWelcomeMessageProvider } from '@theia/ai-chat-ui/lib/browser/chat-tree-view';
import { AISessionsWidget } from '@theia/ai-ide/lib/browser/ai-sessions-widget';
import { ChatSessionsWelcomeMessageProvider } from '@theia/ai-ide/lib/browser/chat-sessions-welcome-message-provider';
import { OpenAiFrontendApplicationContribution } from '@theia/ai-openai/lib/browser/openai-frontend-application-contribution';
import { bindContributionProvider, PreferenceContribution } from '@theia/core';
import {
    bindViewContribution, FrontendApplicationContribution, RemoteConnectionProvider, ServiceConnectionProvider, WidgetFactory
} from '@theia/core/lib/browser';
import { PerspectiveContribution } from '@theia/core/lib/browser/perspective-service';
import { ContainerModule, interfaces } from '@theia/core/shared/inversify';
import { LOCKER_PROVIDER_SERVICE_PATH, LockerProviderService } from '../common/provider-protocol.js';
import { LockerChatWelcomeMessageProvider } from './chat/locker-chat-welcome.js';
import {
    LockerAiSettingsSidebarLink, LockerLayoutContribution, LockerPerspectiveContribution, LockerSettingsSidebarLink
} from './layout/locker-layout.js';
import { LockerSidebarLink } from './layout/locker-sidebar-link.js';
import { LockerStartSection } from './layout/locker-start-section.js';
import { LockerSidebarWidget } from './layout/locker-sidebar-widget.js';
import { LockerAnthropicContribution, LockerGoogleContribution, LockerOpenAiContribution } from './providers/locker-discovery-contributions.js';
import { LockerProviderPreferenceSchema, LockerProvidersContribution, LockerProvidersSidebarLink } from './providers/locker-providers-contribution.js';
import { LockerProvidersWidget } from './providers/locker-providers-widget.js';
import { LockerProviders } from './providers/locker-providers.js';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    // --- AI provider keys --------------------------------------------------------------------------
    bind(LockerProviderService).toDynamicValue(ctx => {
        const provider = ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider);
        return provider.createProxy<LockerProviderService>(LOCKER_PROVIDER_SERVICE_PATH);
    }).inSingletonScope();
    bind(LockerProviders).toSelf().inSingletonScope();
    bind(PreferenceContribution).toConstantValue({ schema: LockerProviderPreferenceSchema });

    // Theia AI's providers take their key from the keychain instead of the settings file.
    const useKeychain = <T>(original: interfaces.Newable<T>, replacement: interfaces.Newable<T>): void => {
        if (isBound(original)) {
            rebind(original).to(replacement).inSingletonScope();
        } else {
            console.warn(`Locker: ${original.name} is not part of this application, so its keys are not managed.`);
        }
    };
    useKeychain(AnthropicFrontendApplicationContribution, LockerAnthropicContribution);
    useKeychain(OpenAiFrontendApplicationContribution, LockerOpenAiContribution);
    useKeychain(GoogleFrontendApplicationContribution, LockerGoogleContribution);

    bind(LockerProvidersWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: LockerProvidersWidget.ID,
        createWidget: () => ctx.container.get(LockerProvidersWidget)
    })).inSingletonScope();
    bindViewContribution(bind, LockerProvidersContribution);
    bind(FrontendApplicationContribution).toService(LockerProvidersContribution);

    // --- sidebar -----------------------------------------------------------------------------------
    bindContributionProvider(bind, LockerSidebarLink);
    bind(LockerSidebarLink).to(LockerProvidersSidebarLink).inSingletonScope();
    bind(LockerSidebarLink).toConstantValue(LockerAiSettingsSidebarLink);
    bind(LockerSidebarLink).toConstantValue(LockerSettingsSidebarLink);
    // Theia AI's sessions view becomes Locker's sidebar; its widget factory resolves this class.
    if (isBound(AISessionsWidget)) {
        rebind(AISessionsWidget).to(LockerSidebarWidget);
    } else {
        console.warn('Locker: the AI sessions view is not part of this application, so there is no Locker sidebar.');
    }

    // --- chat --------------------------------------------------------------------------------------
    // An empty chat shows Locker's texts instead of the framework's. The welcome providers are bound without
    // a class of their own to rebind, so all of them are replaced and the recent-chats one is added back.
    if (isBound(ChatWelcomeMessageProvider)) {
        rebind(ChatWelcomeMessageProvider).to(LockerChatWelcomeMessageProvider).inSingletonScope();
        bind(ChatWelcomeMessageProvider).to(ChatSessionsWelcomeMessageProvider).inSingletonScope();
    }

    // --- layout ------------------------------------------------------------------------------------
    bindContributionProvider(bind, LockerStartSection);
    bind(LockerPerspectiveContribution).toSelf().inSingletonScope();
    bind(PerspectiveContribution).toService(LockerPerspectiveContribution);
    bind(LockerLayoutContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerLayoutContribution);
});
