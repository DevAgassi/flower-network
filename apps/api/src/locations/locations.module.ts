import { Module } from '@nestjs/common';
import { I18nModule } from '../i18n/content-locales.js';
import { LocationsController } from './locations.controller.js';
import { StorefrontLocationsController } from './storefront-locations.controller.js';
import { LocationsService } from './locations.service.js';

/**
 * Stores and warehouses with opening hours (LOC-01). Other modules import
 * this module and use `LocationsService`, never the tables.
 */
@Module({
  imports: [I18nModule],
  controllers: [LocationsController, StorefrontLocationsController],
  providers: [LocationsService],
  exports: [LocationsService],
})
export class LocationsModule {}
