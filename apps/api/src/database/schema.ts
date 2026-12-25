/**
 * Registry of Drizzle schemas. Every module defines its tables in its own
 * `<module>.schema.ts` and re-exports it here; drizzle-kit reads this file to
 * generate migrations. Modules never query each other's tables; a schema may
 * import another module's table only to declare a foreign key.
 */
export * from '../analytics/analytics.schema.js';
export * from '../cart/cart.schema.js';
export * from '../catalog/catalog.schema.js';
export * from '../content/content.schema.js';
export * from '../customers/customers.schema.js';
export * from '../fiscal/fiscal.schema.js';
export * from '../fulfillment/fulfillment.schema.js';
export * from '../identity/identity.schema.js';
export * from '../inventory/inventory.schema.js';
export * from '../locations/locations.schema.js';
export * from '../notifications/notifications.schema.js';
export * from '../orders/orders.schema.js';
export * from '../payments/payments.schema.js';
export * from '../pos/pos.schema.js';
export * from '../pricing/pricing.schema.js';
export * from '../procurement/procurement.schema.js';
export * from '../settings/settings.schema.js';
export * from '../state-changes/state-changes.schema.js';
