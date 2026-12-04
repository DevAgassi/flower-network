import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { StateChangesModule } from '../state-changes/state-changes.module.js';
import { PaymentEventRetention } from './payment-event-retention.service.js';
import { PAYMENT_PROVIDER_LIST } from './payment-provider.js';
import { PaymentReconciliation } from './payment-reconciliation.service.js';
import {
  createPaymentProviders,
  PaymentProviders,
} from './payment-providers.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

/**
 * Payments (PAY-01, PAY-02): payment attempts of orders behind the
 * `PaymentProvider` interface (ADR-4). The providers are the ones named by
 * `PAYMENT_PROVIDERS`, in that order; an empty list leaves online payment
 * off. The orders module never imports this one: it reads the config itself.
 */
@Module({
  imports: [OrdersModule, StateChangesModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PaymentProviders,
    PaymentReconciliation,
    PaymentEventRetention,
    {
      provide: PAYMENT_PROVIDER_LIST,
      useFactory: createPaymentProviders,
      inject: [AppConfigService],
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
