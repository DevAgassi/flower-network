import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { FiscalModule } from '../fiscal/fiscal.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { StateChangesModule } from '../state-changes/state-changes.module.js';
import { CounterRefundDrawer } from './counter-refund-drawer.js';
import { PaymentEventRetention } from './payment-event-retention.service.js';
import { PAYMENT_PROVIDER_LIST } from './payment-provider.js';
import { PaymentReconciliation } from './payment-reconciliation.service.js';
import {
  createPaymentProviders,
  PaymentProviders,
} from './payment-providers.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { RefundReconciliation } from './refund-reconciliation.service.js';
import { RefundsController } from './refunds.controller.js';
import { RefundsService } from './refunds.service.js';

/**
 * Payments (PAY-01, PAY-02): payment attempts of orders behind the
 * `PaymentProvider` interface (ADR-4). The providers are the ones named by
 * `PAYMENT_PROVIDERS`, in that order; an empty list leaves online payment
 * off. The orders module never imports this one: it reads the config itself.
 * Refunds (PAY-03) go back through the same providers; the counter's cash
 * drawer reaches them through the `CounterRefundDrawer` port that `pos` fills.
 */
@Module({
  imports: [FiscalModule, IdentityModule, OrdersModule, StateChangesModule],
  controllers: [PaymentsController, RefundsController],
  providers: [
    PaymentsService,
    PaymentProviders,
    PaymentReconciliation,
    PaymentEventRetention,
    RefundsService,
    RefundReconciliation,
    CounterRefundDrawer,
    {
      provide: PAYMENT_PROVIDER_LIST,
      useFactory: createPaymentProviders,
      inject: [AppConfigService],
    },
  ],
  exports: [PaymentsService, RefundsService, CounterRefundDrawer],
})
export class PaymentsModule {}
