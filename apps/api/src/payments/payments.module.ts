import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { FakePaymentProvider } from './fake-payment.provider.js';
import { PAYMENT_PROVIDER } from './payment-provider.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

/**
 * Payments (PAY-01): payment attempts of orders behind the `PaymentProvider`
 * interface (ADR-4). The provider is chosen by `PAYMENT_PROVIDER`; `none`
 * leaves it `null` and online payment off. The orders module never imports
 * this one: it reads the config itself.
 */
@Module({
  imports: [OrdersModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    {
      provide: PAYMENT_PROVIDER,
      useFactory: (config: AppConfigService) =>
        config.get('PAYMENT_PROVIDER', { infer: true }) === 'fake'
          ? new FakePaymentProvider()
          : null,
      inject: [AppConfigService],
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
