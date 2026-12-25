import type { INestApplicationContext } from '@nestjs/common';
import { AnalyticsRefresher } from '../analytics/analytics-refresher.service.js';
import { RealtimeSales } from '../analytics/realtime-sales.service.js';
import { CartService } from '../cart/cart.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { ProductMediaService } from '../catalog/media.service.js';
import { OptionTypeService } from '../catalog/option-types.service.js';
import { TaxonPhotoService } from '../catalog/taxon-photo.service.js';
import { TaxonomyService } from '../catalog/taxonomy.service.js';
import { ContentMediaService } from '../content/content-media.service.js';
import { ContentPagesService } from '../content/content-pages.service.js';
import { ContentTopicsService } from '../content/content-topics.service.js';
import { HolidaysService } from '../content/holidays.service.js';
import { AddressBookService } from '../customers/address-book.service.js';
import { DeliverySlotsService } from '../fulfillment/delivery-slots.service.js';
import { DeliveryZonesService } from '../fulfillment/delivery-zones.service.js';
import { FiscalDocuments } from '../fiscal/fiscal-documents.service.js';
import { FiscalRegistrar } from '../fiscal/fiscal-registrar.service.js';
import { OrderTransitions } from '../orders/order-transitions.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { ReturnsService } from '../orders/returns.service.js';
import { PaymentProviders } from '../payments/payment-providers.js';
import { PaymentsService } from '../payments/payments.service.js';
import { RefundsService } from '../payments/refunds.service.js';
import { CashShifts } from '../pos/cash-shifts.service.js';
import { PosHandovers } from '../pos/pos-handovers.service.js';
import { DiscountApprovals } from '../pos/discount-approvals.service.js';
import { PosSales } from '../pos/pos-sales.service.js';
import { PromotionsAdmin } from '../pricing/promotions-admin.service.js';
import { UsersService } from '../identity/users.service.js';
import { ContentLocales } from '../i18n/content-locales.js';
import { AssembliesService } from '../inventory/assemblies.service.js';
import { StockCountsService } from '../inventory/stock-counts.service.js';
import { StockTransfersService } from '../inventory/stock-transfers.service.js';
import { StockReservations } from '../inventory/stock-reservations.service.js';
import { WriteOffsService } from '../inventory/write-offs.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { GoodsReceiptsService } from '../procurement/goods-receipts.service.js';
import { SuppliersService } from '../procurement/suppliers.service.js';

/** The services the seed writes through: the same ones the HTTP layer calls. */
export interface SeedServices {
  addressBook: AddressBookService;
  locations: LocationsService;
  deliveryZones: DeliveryZonesService;
  deliverySlots: DeliverySlotsService;
  users: UsersService;
  suppliers: SuppliersService;
  catalog: CatalogService;
  media: ProductMediaService;
  taxonomy: TaxonomyService;
  taxonPhotos: TaxonPhotoService;
  optionTypes: OptionTypeService;
  receipts: GoodsReceiptsService;
  writeOffs: WriteOffsService;
  assemblies: AssembliesService;
  transfers: StockTransfersService;
  counts: StockCountsService;
  contentLocales: ContentLocales;
  contentPages: ContentPagesService;
  contentMedia: ContentMediaService;
  contentTopics: ContentTopicsService;
  holidays: HolidaysService;
  promotions: PromotionsAdmin;
  posSales: PosSales;
  discountApprovals: DiscountApprovals;
  cashShifts: CashShifts;
  fiscalDocuments: FiscalDocuments;
  fiscalRegistrar: FiscalRegistrar;
  carts: CartService;
  orders: OrdersService;
  payments: PaymentsService;
  refunds: RefundsService;
  paymentProviders: PaymentProviders;
  orderTransitions: OrderTransitions;
  posHandovers: PosHandovers;
  returns: ReturnsService;
  reservations: StockReservations;
  analytics: AnalyticsRefresher;
  realtimeSales: RealtimeSales;
}

/** Some modules do not export their services, hence the non-strict lookup. */
export function resolveServices(app: INestApplicationContext): SeedServices {
  const get = <T>(token: new (...args: never[]) => T): T =>
    app.get(token, { strict: false });
  return {
    addressBook: get(AddressBookService),
    locations: get(LocationsService),
    deliveryZones: get(DeliveryZonesService),
    deliverySlots: get(DeliverySlotsService),
    users: get(UsersService),
    suppliers: get(SuppliersService),
    catalog: get(CatalogService),
    media: get(ProductMediaService),
    taxonomy: get(TaxonomyService),
    taxonPhotos: get(TaxonPhotoService),
    optionTypes: get(OptionTypeService),
    receipts: get(GoodsReceiptsService),
    writeOffs: get(WriteOffsService),
    assemblies: get(AssembliesService),
    transfers: get(StockTransfersService),
    counts: get(StockCountsService),
    contentLocales: get(ContentLocales),
    contentPages: get(ContentPagesService),
    contentMedia: get(ContentMediaService),
    contentTopics: get(ContentTopicsService),
    holidays: get(HolidaysService),
    promotions: get(PromotionsAdmin),
    posSales: get(PosSales),
    discountApprovals: get(DiscountApprovals),
    cashShifts: get(CashShifts),
    fiscalDocuments: get(FiscalDocuments),
    fiscalRegistrar: get(FiscalRegistrar),
    carts: get(CartService),
    orders: get(OrdersService),
    payments: get(PaymentsService),
    refunds: get(RefundsService),
    paymentProviders: get(PaymentProviders),
    orderTransitions: get(OrderTransitions),
    posHandovers: get(PosHandovers),
    returns: get(ReturnsService),
    reservations: get(StockReservations),
    analytics: get(AnalyticsRefresher),
    realtimeSales: get(RealtimeSales),
  };
}
