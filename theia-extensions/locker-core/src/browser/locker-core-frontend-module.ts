/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import '../../src/browser/style/index.css';
import '../../src/browser/style/agent-layout.css';

import { AnthropicFrontendApplicationContribution } from '@theia/ai-anthropic/lib/browser/anthropic-frontend-application-contribution';
import { ToolConfirmationManager } from '@theia/ai-chat/lib/browser/chat-tool-preference-bindings';
import { ChatAgent } from '@theia/ai-chat/lib/common';
import { ChatResponsePartRenderer } from '@theia/ai-chat-ui/lib/browser/chat-response-part-renderer';
import { Agent } from '@theia/ai-core/lib/common';
import { bindToolProvider } from '@theia/ai-core/lib/common/tool-invocation-registry';
import { ShellCommandPermissionService } from '@theia/ai-terminal/lib/browser/shell-command-permission-service';
import { ShellExecutionServer, shellExecutionPath } from '@theia/ai-terminal/lib/common/shell-execution-server';
import { GoogleFrontendApplicationContribution } from '@theia/ai-google/lib/browser/google-frontend-application-contribution';
import { ChatWelcomeMessageProvider } from '@theia/ai-chat-ui/lib/browser/chat-tree-view';
import { ChatViewWidget } from '@theia/ai-chat-ui/lib/browser/chat-view-widget';
import { AISessionsWidget } from '@theia/ai-ide/lib/browser/ai-sessions-widget';
import { ChatSessionsWelcomeMessageProvider } from '@theia/ai-ide/lib/browser/chat-sessions-welcome-message-provider';
import { OpenAiFrontendApplicationContribution } from '@theia/ai-openai/lib/browser/openai-frontend-application-contribution';
import { bindContributionProvider, CommandContribution, PreferenceContribution, PreferenceService } from '@theia/core';
import {
    bindViewContribution, FrontendApplicationContribution, RemoteConnectionProvider, ServiceConnectionProvider, SidePanelHandler, WidgetFactory
} from '@theia/core/lib/browser';
import { EditorPreviewManager } from '@theia/editor-preview/lib/browser/editor-preview-manager';
import { PerspectiveContribution } from '@theia/core/lib/browser/perspective-service';
import { ContainerModule, interfaces } from '@theia/core/shared/inversify';
import { LOCKER_PROVIDER_SERVICE_PATH, LockerProviderService } from '../common/provider-protocol.js';
import { createWithUserOwnedSettings } from '../common/user-owned-ai-settings.js';
import { LockerAgent, LockerAgentPreferenceSchema, LockerAgentPromptContribution } from './agent/locker-agent.js';
import { LockerEditFileTool, LockerWriteFileTool } from './agent/locker-edit-tools.js';
import { LockerFileEdits } from './agent/locker-file-edits.js';
import { LockerShellGuard } from './agent/locker-shell-guard.js';
import { LockerToolLabels } from './agent/locker-tool-labels.js';
import { LockerToolCallRenderer } from './agent/locker-tool-renderer.js';
import { LockerChangesContribution } from './changes/locker-changes-contribution.js';
import { LockerChangesWidget } from './changes/locker-changes-widget.js';
import { LockerChanges } from './changes/locker-changes.js';
import { LockerChatErrorRenderer } from './chat/locker-chat-error.js';
import { LockerChatStarters } from './chat/locker-chat-starters.js';
import { LockerChatViewWidget } from './chat/locker-chat-view.js';
import { LockerChatWelcomeMessageProvider } from './chat/locker-chat-welcome.js';
import { LockerChatCostService } from './cost/locker-chat-cost.js';
import { LockerCostStatusContribution } from './cost/locker-cost-status.js';
import {
    LockerAiSettingsSidebarLink, LockerLayoutContribution, LockerPerspectiveContribution, LockerSettingsSidebarLink
} from './layout/locker-layout.js';
import { LockerEditorManager } from './layout/locker-editor-placement.js';
import { LockerSidePanelHandler } from './layout/locker-side-panel.js';
import { LockerSidebarLink } from './layout/locker-sidebar-link.js';
import { LockerStartSection } from './layout/locker-start-section.js';
import { LockerSidebarWidget } from './layout/locker-sidebar-widget.js';
import { LockerNoTelemetryContribution } from './privacy/locker-no-telemetry.js';
import { LockerClaudeCodeContribution } from './providers/locker-claude-code-contribution.js';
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

    // Anthropic's own command-line tool, opened in a terminal. Locker's agent itself only takes API keys.
    bind(LockerClaudeCodeContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(LockerClaudeCodeContribution);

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

    // --- the agent ---------------------------------------------------------------------------------
    bind(LockerAgent).toSelf().inSingletonScope();
    bind(Agent).toService(LockerAgent);
    bind(ChatAgent).toService(LockerAgent);
    bind(LockerAgentPromptContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerAgentPromptContribution);
    bind(PreferenceContribution).toConstantValue({ schema: LockerAgentPreferenceSchema });

    bind(LockerFileEdits).toSelf().inSingletonScope();
    bindToolProvider(LockerWriteFileTool, bind);
    bindToolProvider(LockerEditFileTool, bind);

    // The activity timeline in plain words, and the diff to approve before an edit is written.
    bind(LockerToolLabels).toSelf().inSingletonScope();
    bind(ChatResponsePartRenderer).to(LockerToolCallRenderer).inSingletonScope();

    // Commands the agent runs do not get the AI provider keys from the environment.
    if (isBound(ShellExecutionServer)) {
        rebind(ShellExecutionServer).toDynamicValue(ctx => {
            const remote = ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider).createProxy<ShellExecutionServer>(shellExecutionPath);
            return new LockerShellGuard(remote, ctx.container.get(PreferenceService));
        }).inSingletonScope();
    } else {
        console.warn('Locker: the shell tool is not part of this application, so the agent cannot run commands.');
    }

    // What the agent may do without asking is the user's decision alone. Theia would also take it from a
    // settings file in the project, which a cloned project can ship and which the agent could write.
    const useUserOwnedSettings = <T>(service: interfaces.Newable<T>): void => {
        if (isBound(service)) {
            rebind(service).toDynamicValue(ctx => createWithUserOwnedSettings(ctx, service)).inSingletonScope();
        } else {
            console.warn(`Locker: ${service.name} is not part of this application, so its settings are not guarded.`);
        }
    };
    useUserOwnedSettings(ToolConfirmationManager);
    useUserOwnedSettings(ShellCommandPermissionService);

    // --- the Changes tab ---------------------------------------------------------------------------
    bind(LockerChanges).toSelf().inSingletonScope();
    bind(LockerChangesWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: LockerChangesWidget.ID,
        createWidget: () => ctx.container.get(LockerChangesWidget)
    })).inSingletonScope();
    bindViewContribution(bind, LockerChangesContribution);

    // --- the cost meter ----------------------------------------------------------------------------
    bind(LockerChatCostService).toSelf().inSingletonScope();
    bind(LockerCostStatusContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerCostStatusContribution);

    // --- chat --------------------------------------------------------------------------------------
    // An empty chat shows Locker's texts instead of the framework's. The welcome providers are bound without
    // a class of their own to rebind, so all of them are replaced and the recent-chats one is added back.
    if (isBound(ChatWelcomeMessageProvider)) {
        rebind(ChatWelcomeMessageProvider).to(LockerChatWelcomeMessageProvider).inSingletonScope();
        bind(ChatWelcomeMessageProvider).to(ChatSessionsWelcomeMessageProvider).inSingletonScope();
    }
    // A failed reply says what went wrong in plain words; the provider's raw error is kept under "Details".
    bind(ChatResponsePartRenderer).to(LockerChatErrorRenderer).inSingletonScope();
    // ...and so the pop-up with the same error in the provider's words is not needed.
    if (isBound(ChatViewWidget)) {
        rebind(ChatViewWidget).to(LockerChatViewWidget);
    }

    // --- privacy -----------------------------------------------------------------------------------
    // The bundled Red Hat extensions do not get to ask for usage data.
    bind(LockerNoTelemetryContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerNoTelemetryContribution);

    // --- layout ------------------------------------------------------------------------------------
    bindContributionProvider(bind, LockerStartSection);
    bindContributionProvider(bind, LockerChatStarters);
    bind(LockerPerspectiveContribution).toSelf().inSingletonScope();
    bind(PerspectiveContribution).toService(LockerPerspectiveContribution);
    bind(LockerLayoutContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerLayoutContribution);
    // Side panels list their views in a row of tabs at the top instead of a strip of icons down the edge.
    rebind(SidePanelHandler).to(LockerSidePanelHandler);
    // Files open beside the chat instead of on top of it.
    if (isBound(EditorPreviewManager)) {
        rebind(EditorPreviewManager).to(LockerEditorManager).inSingletonScope();
    }
});
