import { ForbiddenException } from '@nestjs/common';
import {
  RECENT_EMAIL_SIGN_IN_REQUIRED,
  RECENT_SIGN_IN_REQUIRED,
} from './customer-contacts.contract.js';
import type { CustomerSessionStore } from './customer-session.store.js';

/** The signed-in customer with the token of the session that proves it. */
export interface CustomerSessionRef {
  customerId: string;
  sessionToken: string;
}

export function forbidden(code: string, message: string): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code,
    message,
  });
}

/** `403` unless the session was signed in recently, by either contact. */
export async function assertRecentSignIn(
  sessions: CustomerSessionStore,
  { sessionToken }: CustomerSessionRef,
): Promise<void> {
  if ((await sessions.recentSignIn(sessionToken)) === null) {
    throw forbidden(
      RECENT_SIGN_IN_REQUIRED,
      'Sign in again to change the contacts of the account',
    );
  }
}

/**
 * `403` unless the session was signed in recently by the email. For what takes
 * the account away from somebody: a phone number can pass to a stranger, who
 * must not be able to throw out the owner of the mailbox (ADR-17).
 */
export async function assertRecentEmailSignIn(
  sessions: CustomerSessionStore,
  { sessionToken }: CustomerSessionRef,
): Promise<void> {
  if ((await sessions.recentSignIn(sessionToken)) !== 'email') {
    throw forbidden(
      RECENT_EMAIL_SIGN_IN_REQUIRED,
      'Sign in again by the email first',
    );
  }
}
