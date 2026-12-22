import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';
import type { AuthenticatedCustomer } from './authenticated-customer.js';
import {
  type AddContactBody,
  addContactSchema,
  type ContactAccessDto,
  contactAccessSchema,
  type ContactKind,
  contactKindSchema,
} from './customer-contacts.contract.js';
import { CustomerContacts } from './customer-contacts.service.js';
import { CurrentCustomer, CustomerAuth } from './customer.guard.js';
import { type CustomerDto, customerSchema } from './customers.contract.js';
import { toCustomerDto } from './customers.controller.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

/** The email and the phone that sign in to the account (IAM-09). */
@ApiTags('customers')
@Controller('customers/me/contacts')
export class CustomerContactsController {
  constructor(private readonly contacts: CustomerContacts) {}

  @Get()
  @RateLimit(['read'])
  @CustomerAuth()
  @ApiOperation({
    summary: 'Whether this session may change the contacts now',
    description:
      'The contacts themselves are `email` and `verifiedPhone` of `GET /customers/me`.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: contactAccessSchema })
  access(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Req() request: Request,
  ): Promise<ContactAccessDto> {
    return this.contacts.access(me, request.customerToken!);
  }

  @Post()
  @RateLimit(['write'])
  @CustomerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Add the contact of a link to the signed-in account',
    description:
      'Needs both proofs: a session signed in within the last 30 minutes and the token of a link that this account sent to the new contact. When that contact has an account, `join: true` moves its orders, cart, addresses and recipients here and deletes it. The link is spent only by success.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: customerSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(
    error(
      HttpStatus.FORBIDDEN,
      '`recent_sign_in_required`: sign in again, the link stays valid; `link_of_other_account`: this account did not ask for the link, or it is a sign-in link',
    ),
  )
  @ApiResponse(
    error(HttpStatus.NOT_FOUND, 'The link is unknown, used or expired'),
  )
  @ApiResponse(
    error(
      HttpStatus.CONFLICT,
      '`other_account`: the contact has an account, repeat with `join`; `accounts_conflict`: that account has both contacts; `contact_kind_taken`: this account already has another contact of the kind; `address_book_full`: together there are too many saved addresses or recipients',
    ),
  )
  async add(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Req() request: Request,
    @Body({ schema: addContactSchema }) body: AddContactBody,
  ): Promise<CustomerDto> {
    return toCustomerDto(
      await this.contacts.add(
        { customerId: me.id, sessionToken: request.customerToken! },
        body,
      ),
    );
  }

  @Delete(':kind')
  @RateLimit(['write'])
  @CustomerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove the email or the phone from the account',
    description:
      'Needs a sign-in by the email within the last 30 minutes, for either kind. Ends all other sessions of the account. The contact then signs in to an account of its own.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Removed' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.FORBIDDEN, '`recent_email_sign_in_required`'))
  @ApiResponse(
    error(HttpStatus.CONFLICT, '`last_contact`: the account has no other one'),
  )
  async remove(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Req() request: Request,
    @Param('kind', { schema: contactKindSchema }) kind: ContactKind,
  ): Promise<void> {
    await this.contacts.remove(
      { customerId: me.id, sessionToken: request.customerToken! },
      kind,
    );
  }
}
