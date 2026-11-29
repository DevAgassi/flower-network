import { Global, Module } from '@nestjs/common';
import { MoneySourceRegistry } from './money-source.registry.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

/**
 * Network settings (PLT-17). Global so that modules holding money can register
 * a `MoneySourceRegistry` check and others can read `SettingsService` without
 * import cycles.
 */
@Global()
@Module({
  controllers: [SettingsController],
  providers: [SettingsService, MoneySourceRegistry],
  exports: [SettingsService, MoneySourceRegistry],
})
export class SettingsModule {}
