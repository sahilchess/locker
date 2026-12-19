/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ConnectionHandler, RpcConnectionHandler } from '@theia/core';
import { ConnectionContainerModule } from '@theia/core/lib/node/messaging/connection-container-module';
import { ContainerModule } from '@theia/core/shared/inversify';
import { LOCKER_PROVIDER_SERVICE_PATH, LockerProviderService } from '../common/provider-protocol.js';
import { LockerProviderServiceImpl } from './locker-provider-service-impl.js';

/**
 * Theia AI keeps one set of model clients per window, so the service that hands them their keys lives in
 * the same per-window scope.
 */
const lockerConnectionModule = ConnectionContainerModule.create(({ bind }) => {
    bind(LockerProviderServiceImpl).toSelf().inSingletonScope();
    bind(LockerProviderService).toService(LockerProviderServiceImpl);
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(LOCKER_PROVIDER_SERVICE_PATH, () => ctx.container.get(LockerProviderService))
    ).inSingletonScope();
});

export default new ContainerModule(bind => {
    bind(ConnectionContainerModule).toConstantValue(lockerConnectionModule);
});
