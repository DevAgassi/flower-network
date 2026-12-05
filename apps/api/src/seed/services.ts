import type { INestApplicationContext } from '@nestjs/common';
import { CatalogService } from '../catalog/catalog.service.js';
import { ProductMediaService } from '../catalog/media.service.js';
import { OptionTypeService } from '../catalog/option-types.service.js';
import { TaxonomyService } from '../catalog/taxonomy.service.js';
import { DeliverySlotsService } from '../fulfillment/delivery-slots.service.js';
import { DeliveryZonesService } from '../fulfillment/delivery-zones.service.js';
import { CashShifts } from '../pos/cash-shifts.service.js';
import { PosSales } from '../pos/pos-sales.service.js';
import { PromotionsAdmin } from '../pricing/promotions-admin.service.js';
import { UsersService } from '../identity/users.service.js';
import { ContentLocales } from '../i18n/content-locales.js';
import { AssembliesService } from '../inventory/assemblies.service.js';
import { StockCountsService } from '../inventory/stock-counts.service.js';
import { StockTransfersService } from '../inventory/stock-transfers.service.js';
import { WriteOffsService } from '../inventory/write-offs.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { GoodsReceiptsService } from '../procurement/goods-receipts.service.js';
import { SuppliersService } from '../procurement/suppliers.service.js';

/** The services the seed writes through: the same ones the HTTP layer calls. */
export interface SeedServices {
  locations: LocationsService;
  deliveryZones: DeliveryZonesService;
  deliverySlots: DeliverySlotsService;
  users: UsersService;
  suppliers: SuppliersService;
  catalog: CatalogService;
  media: ProductMediaService;
  taxonomy: TaxonomyService;
  optionTypes: OptionTypeService;
  receipts: GoodsReceiptsService;
  writeOffs: WriteOffsService;
  assemblies: AssembliesService;
  transfers: StockTransfersService;
  counts: StockCountsService;
  contentLocales: ContentLocales;
  promotions: PromotionsAdmin;
  posSales: PosSales;
  cashShifts: CashShifts;
}

/** Some modules do not export their services, hence the non-strict lookup. */
export function resolveServices(app: INestApplicationContext): SeedServices {
  const get = <T>(token: new (...args: never[]) => T): T =>
    app.get(token, { strict: false });
  return {
    locations: get(LocationsService),
    deliveryZones: get(DeliveryZonesService),
    deliverySlots: get(DeliverySlotsService),
    users: get(UsersService),
    suppliers: get(SuppliersService),
    catalog: get(CatalogService),
    media: get(ProductMediaService),
    taxonomy: get(TaxonomyService),
    optionTypes: get(OptionTypeService),
    receipts: get(GoodsReceiptsService),
    writeOffs: get(WriteOffsService),
    assemblies: get(AssembliesService),
    transfers: get(StockTransfersService),
    counts: get(StockCountsService),
    contentLocales: get(ContentLocales),
    promotions: get(PromotionsAdmin),
    posSales: get(PosSales),
    cashShifts: get(CashShifts),
  };
}
