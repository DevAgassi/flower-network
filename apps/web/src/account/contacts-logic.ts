// Pure helpers of the sign-in contacts of an account (IAM-09).

export type ContactErrorCode =
  | 'signed_out'
  | 'link_invalid'
  | 'recent_sign_in_required'
  | 'recent_email_sign_in_required'
  | 'link_of_other_account'
  | 'other_account'
  | 'accounts_conflict'
  | 'contact_kind_taken'
  | 'address_book_full'
  | 'last_contact';

/** Refusals that the API names itself; the status tells only the others. */
const NAMED: ReadonlySet<string> = new Set<ContactErrorCode>([
  'recent_sign_in_required',
  'recent_email_sign_in_required',
  'link_of_other_account',
  'other_account',
  'accounts_conflict',
  'contact_kind_taken',
  'address_book_full',
  'last_contact',
]);

/** Localized code of a refused change; null when it is no refusal but a failure. */
export function contactErrorCode(
  status: number,
  code: string | undefined,
): ContactErrorCode | null {
  if (status === 401) return 'signed_out';
  // A malformed token is a cut link, the same thing for the visitor.
  if (status === 404 || status === 400) return 'link_invalid';
  return code !== undefined && NAMED.has(code)
    ? (code as ContactErrorCode)
    : null;
}
