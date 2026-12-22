import { z } from 'zod';
import {
  customerTokenSchema,
  signInMethodSchema,
} from './customers.contract.js';

/** `code` of the refusals of the contact routes (IAM-09). */
export const RECENT_SIGN_IN_REQUIRED = 'recent_sign_in_required';
export const RECENT_EMAIL_SIGN_IN_REQUIRED = 'recent_email_sign_in_required';
export const LINK_OF_OTHER_ACCOUNT = 'link_of_other_account';
export const OTHER_ACCOUNT = 'other_account';
export const ACCOUNTS_CONFLICT = 'accounts_conflict';
export const CONTACT_KIND_TAKEN = 'contact_kind_taken';
export const ADDRESS_BOOK_FULL = 'address_book_full';
export const LAST_CONTACT = 'last_contact';

/** The two kinds of a contact: the same as the ways to sign in. */
export const contactKindSchema = signInMethodSchema;
export type ContactKind = z.infer<typeof contactKindSchema>;

export const contactAccessSchema = z
  .object({
    canAdd: z.boolean().meta({
      description:
        'A second contact can be added now. False: the account has both, or the sign-in is older than 30 minutes',
    }),
    canRemove: z.boolean().meta({
      description:
        'A contact can be removed now. False: the account has only one, or this session was not signed in by the email within the last 30 minutes',
    }),
  })
  .meta({ id: 'CustomerContactAccess' });
export type ContactAccessDto = z.infer<typeof contactAccessSchema>;

export const addContactSchema = z
  .object({
    token: customerTokenSchema.meta({
      description:
        'The token of a link that this account sent to the new contact (`POST /customer-auth/link` or `/phone-link` with `purpose: contact`)',
    }),
    join: z.boolean().optional().meta({
      description:
        'Agrees to join the account that already has this contact into the signed-in one. Ask the customer first: it cannot be undone. Default false',
    }),
  })
  .meta({ id: 'AddCustomerContactRequest' });
export type AddContactBody = z.infer<typeof addContactSchema>;
