import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { type LoginResult, AuthService } from './auth.service.js';
import { SetupCodeStore } from './setup-code.store.js';
import { UsersService } from './users.service.js';

export const ALREADY_SET_UP = 'already_set_up';
export const SETUP_CODE_INVALID = 'setup_code_invalid';
export const EMAIL_TAKEN = 'email_taken';

const alreadySetUp = () =>
  new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: ALREADY_SET_UP,
    message: 'The network already has an owner',
  });

/**
 * First-run setup (PLT-18): creates the first owner for whoever holds the
 * one-time code printed at the server. Open only while no owner exists; the
 * network always keeps an active owner, so it never opens again.
 */
@Injectable()
export class SetupService {
  private readonly logger = new Logger(SetupService.name);

  constructor(
    private readonly users: UsersService,
    private readonly codes: SetupCodeStore,
    private readonly auth: AuthService,
  ) {}

  ownerExists(): Promise<boolean> {
    return this.users.ownerExists();
  }

  async createOwner(input: {
    code: string;
    email: string;
    name: string;
    password: string;
  }): Promise<LoginResult> {
    if (await this.users.ownerExists()) throw alreadySetUp();
    // Before the costly password hash: a request without the code is cheap.
    if (!(await this.codes.matches(input.code))) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        code: SETUP_CODE_INVALID,
        message: 'The setup code is wrong or has expired',
      });
    }
    const owner = await this.users.createFirstOwner(input);
    if (owner === 'owner_exists') throw alreadySetUp();
    if (owner === 'email_taken') {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: EMAIL_TAKEN,
        message: 'A user with this email already exists',
      });
    }
    this.logger.log(`First owner ${owner.id} created`);
    // The code is useless from here on: an owner exists.
    await this.codes.discard();
    return this.auth.startSession(owner);
  }
}
