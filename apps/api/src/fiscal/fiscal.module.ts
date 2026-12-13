import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { FiscalDocumentsReader } from './fiscal-documents-reader.service.js';
import { FiscalDocuments } from './fiscal-documents.service.js';
import { FISCAL_PROVIDER, type FiscalProvider } from './fiscal-provider.js';
import { FiscalProviders } from './fiscal-providers.js';
import { FiscalRegistrar } from './fiscal-registrar.service.js';
import { FiscalController } from './fiscal.controller.js';
import { StubFiscalProvider } from './stub-fiscal.provider.js';

/** The provider named by `FISCAL_PROVIDER`; null for `none`. */
export function createFiscalProvider(
  config: AppConfigService,
): FiscalProvider | null {
  switch (config.get('FISCAL_PROVIDER', { infer: true })) {
    case 'stub':
      return new StubFiscalProvider();
    case 'none':
      return null;
  }
}

/**
 * Fiscalization of the counter (FSC-01): fiscal documents of the cash drawer
 * recorded in the transaction of the cash change (`FiscalDocuments`) and
 * registered asynchronously and in order at the provider named by
 * `FISCAL_PROVIDER` (`FiscalRegistrar`). Imported by `pos`; it imports none
 * of `pos`, `payments` and `orders` (their tables only for foreign keys).
 */
@Module({
  imports: [IdentityModule, SettingsModule],
  controllers: [FiscalController],
  providers: [
    FiscalProviders,
    FiscalDocuments,
    FiscalDocumentsReader,
    FiscalRegistrar,
    {
      provide: FISCAL_PROVIDER,
      useFactory: createFiscalProvider,
      inject: [AppConfigService],
    },
  ],
  exports: [FiscalDocuments],
})
export class FiscalModule {}
