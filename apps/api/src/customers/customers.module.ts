import { Module } from '@nestjs/common';
import { CaptchaModule } from '../captcha/captcha.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { AddressBookController } from './address-book.controller.js';
import { AddressBookService } from './address-book.service.js';
import { CustomerAuthController } from './customer-auth.controller.js';
import { CustomerContactsController } from './customer-contacts.controller.js';
import { CustomerContacts } from './customer-contacts.service.js';
import { CustomerLocks } from './customer-locks.js';
import { CustomerParts } from './customer-parts.js';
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
 * by an emailed one-time link, customer sessions apart from staff sessions,
 * the address book (IAM-06), the second contact and joining accounts
 * (IAM-09). Other modules import it for `CustomerGuard` and
 * `OptionalCustomerGuard`.
 */
@Module({
  imports: [CaptchaModule, NotificationsModule, SettingsModule],
  // The staff controller goes last: `/customers/me` must win over `/customers/:id`.
  controllers: [
    CustomerAuthController,
    CustomersController,
    AddressBookController,
    CustomerContactsController,
    CustomersStaffController,
  ],
  providers: [
    CustomersService,
    AddressBookService,
    CustomerContacts,
    CustomerLocks,
    CustomerParts,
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
    CustomerParts,
    CustomersService,
  ],
})
export class CustomersModule {}
