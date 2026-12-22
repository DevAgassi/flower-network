import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';
import {
  MAX_SAVED_ENTRIES,
  type SaveAddressBody,
  saveAddressSchema,
  type SavedAddressDto,
  type SavedAddressListDto,
  savedAddressListSchema,
  savedAddressSchema,
  savedEntryIdSchema,
  type SavedRecipientDto,
  type SavedRecipientListDto,
  savedRecipientListSchema,
  savedRecipientSchema,
  type SaveRecipientBody,
  saveRecipientSchema,
} from './address-book.contract.js';
import { AddressBookService } from './address-book.service.js';
import type { AuthenticatedCustomer } from './authenticated-customer.js';
import { CurrentCustomer, CustomerAuth } from './customer.guard.js';
import type {
  CustomerAddressRow,
  CustomerRecipientRow,
} from './customers.schema.js';

const error = (status: HttpStatus, description?: string) =>
  ({ status, description, standardSchema: apiErrorSchema }) as const;

const LIST_FULL = `The list already holds ${MAX_SAVED_ENTRIES} entries`;

function toAddressDto(row: CustomerAddressRow): SavedAddressDto {
  return {
    id: row.id,
    label: row.label,
    address: row.address,
    latitude: row.latitude,
    longitude: row.longitude,
  };
}

function toRecipientDto(row: CustomerRecipientRow): SavedRecipientDto {
  return { id: row.id, name: row.name, phone: row.phone };
}

/**
 * The signed-in customer's saved delivery addresses and recipients (IAM-06).
 * The checkout copies them into the order; nothing here changes an order.
 */
@ApiTags('customers')
@Controller('customers/me')
export class AddressBookController {
  constructor(private readonly book: AddressBookService) {}

  @Get('addresses')
  @RateLimit(['read'])
  @CustomerAuth()
  @ApiOperation({ summary: "The customer's saved delivery addresses" })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: savedAddressListSchema,
  })
  async listAddresses(
    @CurrentCustomer() me: AuthenticatedCustomer,
  ): Promise<SavedAddressListDto> {
    const rows = await this.book.listAddresses(me.id);
    return { items: rows.map(toAddressDto) };
  }

  @Post('addresses')
  @RateLimit(['write'])
  @CustomerAuth()
  @ApiOperation({
    summary: 'Save a delivery address',
    description:
      'An address with the same text and point is not saved twice: the existing entry is returned, with the new label when one is given.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: savedAddressSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.CONFLICT, LIST_FULL))
  async addAddress(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Body({ schema: saveAddressSchema }) body: SaveAddressBody,
  ): Promise<SavedAddressDto> {
    return toAddressDto(await this.book.addAddress(me.id, body));
  }

  @Put('addresses/:id')
  @RateLimit(['write'])
  @CustomerAuth()
  @ApiOperation({
    summary: 'Replace a saved delivery address',
    description: 'Placed orders keep the address they were placed with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: savedAddressSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Address not found'))
  async replaceAddress(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Param('id', { schema: savedEntryIdSchema }) id: string,
    @Body({ schema: saveAddressSchema }) body: SaveAddressBody,
  ): Promise<SavedAddressDto> {
    return toAddressDto(await this.book.replaceAddress(me.id, id, body));
  }

  @Delete('addresses/:id')
  @RateLimit(['write'])
  @CustomerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a saved delivery address' })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Address not found'))
  async deleteAddress(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Param('id', { schema: savedEntryIdSchema }) id: string,
  ): Promise<void> {
    await this.book.deleteAddress(me.id, id);
  }

  @Get('recipients')
  @RateLimit(['read'])
  @CustomerAuth()
  @ApiOperation({ summary: "The customer's saved recipients" })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: savedRecipientListSchema,
  })
  async listRecipients(
    @CurrentCustomer() me: AuthenticatedCustomer,
  ): Promise<SavedRecipientListDto> {
    const rows = await this.book.listRecipients(me.id);
    return { items: rows.map(toRecipientDto) };
  }

  @Post('recipients')
  @RateLimit(['write'])
  @CustomerAuth()
  @ApiOperation({
    summary: 'Save a recipient',
    description:
      'A recipient with the same name and phone digits is not saved twice: the existing entry is returned.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    standardSchema: savedRecipientSchema,
  })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.CONFLICT, LIST_FULL))
  async addRecipient(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Body({ schema: saveRecipientSchema }) body: SaveRecipientBody,
  ): Promise<SavedRecipientDto> {
    return toRecipientDto(await this.book.addRecipient(me.id, body));
  }

  @Put('recipients/:id')
  @RateLimit(['write'])
  @CustomerAuth()
  @ApiOperation({
    summary: 'Replace a saved recipient',
    description: 'Placed orders keep the recipient they were placed with.',
  })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: savedRecipientSchema })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Recipient not found'))
  async replaceRecipient(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Param('id', { schema: savedEntryIdSchema }) id: string,
    @Body({ schema: saveRecipientSchema }) body: SaveRecipientBody,
  ): Promise<SavedRecipientDto> {
    return toRecipientDto(await this.book.replaceRecipient(me.id, id, body));
  }

  @Delete('recipients/:id')
  @RateLimit(['write'])
  @CustomerAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a saved recipient' })
  @ApiResponse({ status: HttpStatus.NO_CONTENT, description: 'Deleted' })
  @ApiResponse(error(HttpStatus.BAD_REQUEST))
  @ApiResponse(error(HttpStatus.NOT_FOUND, 'Recipient not found'))
  async deleteRecipient(
    @CurrentCustomer() me: AuthenticatedCustomer,
    @Param('id', { schema: savedEntryIdSchema }) id: string,
  ): Promise<void> {
    await this.book.deleteRecipient(me.id, id);
  }
}
