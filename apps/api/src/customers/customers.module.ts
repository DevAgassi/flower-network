import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { CustomerAuthController } from './customer-auth.controller.js';
import { CustomerAuthLimiter } from './customer-auth-limiter.js';
import { CustomerAuthService } from './customer-auth.service.js';
import { CustomerLinks } from './customer-links.js';
import { CustomerSessionStore } from './customer-session.store.js';
import {
  CustomerAuthentication,
  CustomerGuard,
  OptionalCustomerGuard,
} from './customer.guard.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';
import { CustomersStaffController } from './customers-staff.controller.js';

/**
 * Storefront customers (IAM-03): the optional account, a passwordless sign-in
 * by an emailed one-time link, customer sessions apart from staff sessions. Other
 * modules import it for `CustomerGuard` and `OptionalCustomerGuard`.
 */
@Module({
  imports: [NotificationsModule, SettingsModule],
  // The staff controller goes last: `/customers/me` must win over `/customers/:id`.
  controllers: [
    CustomerAuthController,
    CustomersController,
    CustomersStaffController,
  ],
  providers: [
    CustomersService,
    CustomerLinks,
    CustomerAuthLimiter,
    CustomerSessionStore,
    CustomerAuthService,
    CustomerAuthentication,
    CustomerGuard,
    OptionalCustomerGuard,
  ],
  exports: [
    CustomerGuard,
    OptionalCustomerGuard,
    CustomerAuthentication,
    CustomersService,
  ],
})
export class CustomersModule {}
