import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import type { AuthenticatedCustomer } from './authenticated-customer.js';
import { CurrentCustomer, CustomerAuth } from './customer.guard.js';
import {
  type CustomerDto,
  customerSchema,
  type UpdateCustomerBody,
  updateCustomerSchema,
} from './customers.contract.js';
import type { CustomerRow } from './customers.schema.js';
import { CustomersService } from './customers.service.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';

export function toCustomerDto(row: CustomerRow): CustomerDto {
  return {
    id: row.id,
    email: row.email,
    verifiedPhone: row.verifiedPhone,
    name: row.name,
    phone: row.phone,
    locale: row.locale,
  };
}

/** The signed-in customer's own account (IAM-03). */
@ApiTags('customers')
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get('me')
  @RateLimit(['read'])
  @CustomerAuth()
  @ApiOperation({ summary: 'The signed-in customer' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: customerSchema })
  async me(@CurrentCustomer() me: AuthenticatedCustomer): Promise<CustomerDto> {
    const row = await this.customers.find(me.id);
    // Deleted between the guard and here: answer like a gone session.
    if (!row) throw new UnauthorizedException('Sign in required');
    return toCustomerDto(row);
  }

  @Patch('me')
  @RateLimit(['write'])
  @CustomerAuth()
  @ApiOperation({ summary: 'Update name, phone or language' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: customerSchema })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid phone, or a locale outside the configured ones',
    standardSchema: apiErrorSchema,
  })
  async update(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Body({ schema: updateCustomerSchema }) body: UpdateCustomerBody,
  ): Promise<CustomerDto> {
    return toCustomerDto(await this.customers.update(me.id, body));
  }

  @Delete('me')
  @RateLimit(['write'])
  @CustomerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete the account',
    description:
      'Ends all sessions of the customer. Their orders stay as guest orders, reachable by their links. An account with an email and a phone needs a sign-in by the email within the last 30 minutes.',
  })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: '`recent_email_sign_in_required`',
    standardSchema: apiErrorSchema,
  })
  async remove(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Req() request: Request,
  ): Promise<void> {
    await this.customers.delete({
      customerId: me.id,
      sessionToken: request.customerToken!,
    });
  }
}
