import { Module } from '@nestjs/common';
import { LocationsModule } from '../locations/locations.module.js';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { LoginLimiter } from './login-limiter.js';
import { SessionStore } from './session.store.js';
import { SetupCodeStore } from './setup-code.store.js';
import { SetupController } from './setup.controller.js';
import { SetupService } from './setup.service.js';
import { StaffController } from './staff.controller.js';
import { StaffService } from './staff.service.js';
import { UsersService } from './users.service.js';

/**
 * Staff users, sign-in and sessions (IAM-01), roles, permissions and
 * location bindings (IAM-02), the first owner of a new network (PLT-18). Registers the global AuthGuard: every route of
 * the app requires a session unless marked `@Public()`, and a permission
 * when marked `@RequirePermission()`.
 */
@Module({
  imports: [LocationsModule],
  controllers: [AuthController, SetupController, StaffController],
  providers: [
    UsersService,
    SessionStore,
    LoginLimiter,
    AuthService,
    SetupCodeStore,
    SetupService,
    StaffService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, UsersService],
})
export class IdentityModule {}
