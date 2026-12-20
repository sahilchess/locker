// SPDX-License-Identifier: MIT

import { ConnectionHandler, RpcConnectionHandler } from '@theia/core';
import { ContainerModule } from '@theia/core/shared/inversify';
import { LOCKER_BIOME_SERVICE_PATH, LockerBiomeService } from '../common/biome-protocol.js';
import { LockerBiomeServiceImpl } from './locker-biome-service-impl.js';

export default new ContainerModule(bind => {
    bind(LockerBiomeServiceImpl).toSelf().inSingletonScope();
    bind(LockerBiomeService).toService(LockerBiomeServiceImpl);
    bind(ConnectionHandler).toDynamicValue(ctx =>
        new RpcConnectionHandler(LOCKER_BIOME_SERVICE_PATH, () => ctx.container.get(LockerBiomeService))
    ).inSingletonScope();
});
