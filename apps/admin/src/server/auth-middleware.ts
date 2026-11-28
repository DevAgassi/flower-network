import { redirect } from '@tanstack/react-router';
import { createMiddleware } from '@tanstack/react-start';
import { readSessionToken, requestApi } from './api';

/** Server functions behind sign-in: no session cookie goes to /login; otherwise `context.api` is the authenticated client. */
export const authMiddleware = createMiddleware({ type: 'function' }).server(
  async ({ next }) => {
    const token = readSessionToken();
    if (!token) throw redirect({ to: '/login' });
    return next({ context: { api: requestApi(token) } });
  },
);
