import type { StaffUser } from '#/staff/permissions';

/** What is left of the first-run setup: the first owner, then the network settings. */
export type SetupStep = 'owner' | 'settings';

/**
 * The step the visitor has to do now; null when there is none for them. Only
 * a user who may change the settings is asked to confirm them.
 */
export function setupStep(state: {
  me: Pick<StaffUser, 'permissions'> | null;
  ownerExists: boolean;
  /** `configuredAt` of the network settings: null until the first save. */
  configuredAt: string | null;
}): SetupStep | null {
  if (!state.me) return state.ownerExists ? null : 'owner';
  return state.configuredAt === null &&
    state.me.permissions.includes('settings:manage')
    ? 'settings'
    : null;
}
