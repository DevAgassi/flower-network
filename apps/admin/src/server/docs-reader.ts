import { onUnauthorized, type requestApi } from './api';
import type { StaffUser } from '#/staff/permissions';

// Server only: import from server function handlers, never from components.

/**
 * The signed-in user, asked from the API on every call: the API validates the
 * session, so the browser cannot claim a role or permission it does not have.
 */
export async function currentUser(
  api: ReturnType<typeof requestApi>,
): Promise<StaffUser> {
  const { data, response } = await api.GET('/auth/me');
  if (data) return data;
  onUnauthorized(response);
  throw new Error(`API responded ${response.status}`);
}
