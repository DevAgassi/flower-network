import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requestApi, saveSessionToken } from './api';

export type CreateOwnerResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | 'codeInvalid'
        | 'alreadySetUp'
        | 'emailTaken'
        | 'invalid'
        | 'tooManyAttempts'
        | 'unavailable';
    };

/**
 * Creates the first owner with the one-time code and signs them in: the token
 * goes into the cookie and is not returned.
 */
export const createOwner = createServerFn({ method: 'POST' })
  // Loose on purpose, like `login`: the API validates and its 400 is shown.
  .validator(
    z.object({
      code: z.string().max(1000),
      name: z.string().max(1000),
      email: z.string().max(1000),
      password: z.string().max(1000),
    }),
  )
  .handler(async ({ data }): Promise<CreateOwnerResult> => {
    try {
      const {
        data: body,
        error,
        response,
      } = await requestApi().POST('/setup/owner', { body: data });
      if (body) {
        saveSessionToken(body.token);
        return { ok: true };
      }
      switch (response.status) {
        case 400:
          return { ok: false, error: 'invalid' };
        case 403:
          return { ok: false, error: 'codeInvalid' };
        case 409:
          return {
            ok: false,
            error:
              error?.code === 'email_taken' ? 'emailTaken' : 'alreadySetUp',
          };
        case 429:
          return { ok: false, error: 'tooManyAttempts' };
        default:
          return { ok: false, error: 'unavailable' };
      }
    } catch {
      return { ok: false, error: 'unavailable' };
    }
  });
