import { describe, expect, it } from 'vitest';
import { contactErrorCode } from './contacts-logic';

describe('contactErrorCode', () => {
  it('reads the status when the API gives no code', () => {
    expect(contactErrorCode(401, undefined)).toBe('signed_out');
    expect(contactErrorCode(404, undefined)).toBe('link_invalid');
    expect(contactErrorCode(400, undefined)).toBe('link_invalid');
  });

  it('passes the named refusals on', () => {
    expect(contactErrorCode(403, 'recent_sign_in_required')).toBe(
      'recent_sign_in_required',
    );
    expect(contactErrorCode(403, 'link_of_other_account')).toBe(
      'link_of_other_account',
    );
    expect(contactErrorCode(409, 'other_account')).toBe('other_account');
  });

  it('is null for a failure and for an unknown code', () => {
    expect(contactErrorCode(500, undefined)).toBeNull();
    expect(contactErrorCode(409, undefined)).toBeNull();
    expect(contactErrorCode(409, 'something_new')).toBeNull();
  });
});
