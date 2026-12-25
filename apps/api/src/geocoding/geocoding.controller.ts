import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../identity/auth.decorators.js';
import { apiErrorSchema } from '../openapi/errors.contract.js';
import { RateLimit } from '../rate-limit/rate-limit.decorators.js';
import {
  type AddressAtPointDto,
  addressAtPointSchema,
  type AddressSuggestionsDto,
  addressSuggestionsSchema,
  type ReverseAddressBody,
  reverseAddressSchema,
  type SearchAddressBody,
  searchAddressSchema,
} from './geocoding.contract.js';
import { Geocoding } from './geocoding.service.js';

/**
 * Address search of the delivery forms. Both routes only read, but they are
 * `POST`: an address in a URL would end up in the request logs.
 */
@ApiTags('geocoding')
@Controller('geocoding')
export class GeocodingController {
  constructor(private readonly geocoding: Geocoding) {}

  @Post('search')
  @RateLimit(['geocode'])
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Suggest addresses for a text',
    description: "Public. Searches in the network's country.",
  })
  @ApiResponse({
    status: HttpStatus.OK,
    standardSchema: addressSuggestionsSchema,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  async search(
    @Body({ schema: searchAddressSchema }) body: SearchAddressBody,
  ): Promise<AddressSuggestionsDto> {
    const addresses = await this.geocoding.search(body.text, body.near);
    return { available: addresses !== null, addresses: addresses ?? [] };
  }

  @Post('reverse')
  @RateLimit(['geocode'])
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The address at a point', description: 'Public.' })
  @ApiResponse({ status: HttpStatus.OK, standardSchema: addressAtPointSchema })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    standardSchema: apiErrorSchema,
  })
  async reverse(
    @Body({ schema: reverseAddressSchema }) body: ReverseAddressBody,
  ): Promise<AddressAtPointDto> {
    const answer = await this.geocoding.reverse(body);
    return { available: answer !== null, address: answer?.address ?? null };
  }
}
