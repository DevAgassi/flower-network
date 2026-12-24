import { describe, expect, it } from 'vitest';
import type { StaffUser } from '#/staff/permissions';
import { setupStep } from './step';

const OWNER: Pick<StaffUser, 'permissions'> = {
  permissions: ['settings:manage'],
};
const FLORIST: Pick<StaffUser, 'permissions'> = { permissions: [] };
const SAVED = '2026-12-24T00:00:00.000Z';

describe('setupStep', () => {
  it('asks a visitor to create the owner only while there is none', () => {
    expect(
      setupStep({ me: null, ownerExists: false, configuredAt: null }),
    ).toBe('owner');
    expect(
      setupStep({ me: null, ownerExists: true, configuredAt: null }),
    ).toBeNull();
  });

  it('asks the owner to confirm the settings until the first save', () => {
    expect(
      setupStep({ me: OWNER, ownerExists: true, configuredAt: null }),
    ).toBe('settings');
    expect(
      setupStep({ me: OWNER, ownerExists: true, configuredAt: SAVED }),
    ).toBeNull();
  });

  it('never holds up staff who cannot change the settings', () => {
    expect(
      setupStep({ me: FLORIST, ownerExists: true, configuredAt: null }),
    ).toBeNull();
  });
});
