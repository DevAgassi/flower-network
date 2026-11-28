import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  STAFF_ROLES,
  STAFF_STATUSES,
  type StaffMember,
} from '#/staff/permissions';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';

export type StaffError =
  'forbidden' | 'invalid' | 'emailTaken' | 'lastOwner' | 'notFound';

export type Failure = { ok: false; error: StaffError };

export type LocationOption = { id: string; name: string };

/** Maps a non-2xx API answer to a typed failure; anything unexpected throws (route error screen). */
function failure(
  response: Response,
  conflict?: 'emailTaken' | 'lastOwner',
): Failure {
  onUnauthorized(response);
  switch (response.status) {
    case 400:
      return { ok: false, error: 'invalid' };
    case 403:
      return { ok: false, error: 'forbidden' };
    case 404:
      return { ok: false, error: 'notFound' };
    case 409:
      if (!conflict) throw new Error('API responded 409');
      return { ok: false, error: conflict };
    default:
      throw new Error(`API responded ${response.status}`);
  }
}

const idSchema = z.uuid();
const nameSchema = z.string().trim().min(1).max(200);
const roleSchema = z.enum(STAFF_ROLES);
const locationIdsSchema = z.array(z.uuid()).max(100);

export const listStaff = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<StaffMember[]> => {
    const { data, response } = await context.api.GET('/staff');
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One member, or null when the API answers 404. */
export const getStaffMember = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<StaffMember | null> => {
    const { data, response } = await context.api.GET('/staff/{id}', {
      params: { path: { id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

/** Active locations for the location picker. */
export const listLocationOptions = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<LocationOption[]> => {
    const { data, response } = await context.api.GET('/locations');
    if (!data) {
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    }
    return data
      .filter((location) => location.status === 'active')
      .map(({ id, name }) => ({ id, name }));
  });

export const createStaff = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      email: z.email().max(254),
      name: nameSchema,
      role: roleSchema,
      locationIds: locationIdsSchema,
    }),
  )
  .handler(
    async ({
      context,
      data: body,
    }): Promise<
      { ok: true; member: StaffMember; password: string } | Failure
    > => {
      const { data, response } = await context.api.POST('/staff', { body });
      if (!data) return failure(response, 'emailTaken');
      return { ok: true, member: data.member, password: data.password };
    },
  );

export const updateStaff = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: idSchema,
      name: nameSchema.optional(),
      role: roleSchema.optional(),
      status: z.enum(STAFF_STATUSES).optional(),
      locationIds: locationIdsSchema.optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { id, ...body },
    }): Promise<{ ok: true; member: StaffMember } | Failure> => {
      const { data, response } = await context.api.PATCH('/staff/{id}', {
        params: { path: { id } },
        body,
      });
      if (!data) return failure(response, 'lastOwner');
      return { ok: true, member: data };
    },
  );

export const resetStaffPassword = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(
    async ({
      context,
      data: { id },
    }): Promise<{ ok: true; password: string } | Failure> => {
      const { data, response } = await context.api.POST(
        '/staff/{id}/password',
        { params: { path: { id } } },
      );
      // The API documents no 409 here: an unexpected one goes to the error screen.
      if (!data) return failure(response);
      return { ok: true, password: data.password };
    },
  );
