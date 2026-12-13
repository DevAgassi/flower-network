import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { CheckboxClient } from './checkbox/checkbox-client.js';
import { CheckboxStartupCheck } from './checkbox/checkbox-startup-check.js';
import { CheckboxFiscalProvider } from './checkbox/checkbox.provider.js';
import { FiscalDocumentsReader } from './fiscal-documents-reader.service.js';
import { FiscalDocuments } from './fiscal-documents.service.js';
import { FISCAL_PROVIDER, type FiscalProvider } from './fiscal-provider.js';
import { FiscalProviders } from './fiscal-providers.js';
import { FiscalRegistrar } from './fiscal-registrar.service.js';
import { FiscalController } from './fiscal.controller.js';
import { OnlineShiftCloser } from './online-shift-closer.service.js';
import { StubFiscalProvider } from './stub-fiscal.provider.js';

/** The provider named by `FISCAL_PROVIDER`; null for `none`. */
export function createFiscalProvider(
  config: AppConfigService,
): FiscalProvider | null {
  switch (config.get('FISCAL_PROVIDER', { infer: true })) {
    case 'stub':
      return new StubFiscalProvider();
    case 'checkbox': {
      const registers = config.get('CHECKBOX_REGISTERS', { infer: true });
      return new CheckboxFiscalProvider(
        new CheckboxClient({
          baseUrl: config.get('CHECKBOX_API_URL', { infer: true }),
          registers,
        }),
        {
          registers: new Set(Object.keys(registers)),
          taxCodes: config.get('CHECKBOX_TAX_CODES', { infer: true }),
        },
      );
    }
    case 'none':
      return null;
  }
}

/**
 * Fiscalization: the counter registers of the stores (FSC-01) and the
 * network's online register (FSC-02). Fiscal documents are recorded in the
 * transaction of the money change (`FiscalDocuments`) and registered
 * asynchronously and in order at the provider named by `FISCAL_PROVIDER`
 * (`FiscalRegistrar`). Imported by `pos` and `payments`; it imports `orders`
 * for receipt lines and the receipt email, and none of `pos` and `payments`
 * (their tables only for foreign keys).
 */
@Module({
  imports: [IdentityModule, LocationsModule, OrdersModule, SettingsModule],
  controllers: [FiscalController],
  providers: [
    FiscalProviders,
    FiscalDocuments,
    FiscalDocumentsReader,
    FiscalRegistrar,
    OnlineShiftCloser,
    CheckboxStartupCheck,
    {
      provide: FISCAL_PROVIDER,
      useFactory: createFiscalProvider,
      inject: [AppConfigService],
    },
  ],
  exports: [FiscalDocuments],
})
export class FiscalModule {}
