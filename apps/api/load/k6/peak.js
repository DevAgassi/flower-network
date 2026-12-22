// The traffic of a peak hour (14 February, 8 March) times FACTOR. The rates
// are assumptions for 9 stores until there is real traffic: see
// docs/modules/platform/load-tests.md. Arrival rates are fixed, so a slow API
// gets the same load as a fast one (the queue grows instead of the pace
// dropping).
import {
  bearer,
  call,
  cartWith,
  openStores,
  pick,
  placeOrder,
  receive,
  sample,
  sellAtCounter,
  signIn,
  TREND_STATS,
} from './lib.js';

const FACTOR = Number(__ENV.FACTOR || 5);
const DURATION = __ENV.DURATION || '1m';

/** Iterations a minute at factor 1. */
const VISITS = 250;
const CARTS = 25;
const ORDERS = 5;
const COUNTER_SALES = 6;

/** Pieces received of every variant at every store before the run. */
const STOCK = 5000;
const VARIANTS_PER_STORE = 40;
const SEARCH_SHARE = 0.1;
const ONLINE_PAYMENT_SHARE = 0.5;

const arrivals = (perMinute, execName) => ({
  executor: 'constant-arrival-rate',
  rate: Math.ceil(perMinute * FACTOR),
  timeUnit: '1m',
  duration: DURATION,
  preAllocatedVUs: Math.ceil(5 + FACTOR * 2),
  maxVUs: Math.ceil(50 + FACTOR * 20),
  exec: execName,
});

export const options = {
  setupTimeout: '3m',
  summaryTrendStats: TREND_STATS,
  scenarios: {
    visits: arrivals(VISITS, 'visit'),
    carts: arrivals(CARTS, 'cart'),
    orders: arrivals(ORDERS, 'order'),
    counter: arrivals(COUNTER_SALES, 'counter'),
  },
  thresholds: {
    'http_req_duration{kind:read}': ['p(95)<300'],
    'http_req_duration{kind:cart-read}': ['p(95)<300'],
    // Setting a line on its own: ADR-9 compares it with the storage time.
    'http_req_duration{kind:cart-line}': ['p(95)<500'],
    'http_req_duration{kind:cart-write}': ['p(95)<500'],
    'http_req_duration{kind:sale}': ['p(95)<1000'],
    server_errors: ['count==0'],
    http_req_failed: ['rate==0'],
    // Iterations k6 could not start: the API was too slow for the rate.
    dropped_iterations: ['count==0'],
  },
};

const read = (path, name) => call('GET', path, { kind: 'read', name });

export function setup() {
  const token = signIn();
  const stores = openStores(token).map((id) => {
    const { items } = call(
      'GET',
      `/pos/locations/${id}/products?kitType=none&limit=${VARIANTS_PER_STORE}`,
      { headers: bearer(token) },
    ).json();
    receive(
      token,
      id,
      items.map(({ variantId }) => ({ variantId, qty: STOCK })),
    );
    return {
      id,
      variants: items.map(({ variantId, unitPrice }) => ({
        variantId,
        price: Number(unitPrice),
      })),
    };
  });
  const products = call('GET', '/storefront/products?limit=50').json('items');
  const taxons = call('GET', '/storefront/taxonomies')
    .json('items')
    .flatMap((t) => t.taxons.map((x) => x.id));
  return {
    token,
    stores,
    taxons,
    slugs: products.map((p) => p.slug),
    words: products.map((p) => p.name.split(' ')[0]),
  };
}

/** Catalog, a category, two products with their stock, the store list. */
export function visit({ stores, slugs, taxons, words }) {
  read('/settings');
  read('/storefront/taxonomies');
  read('/storefront/products?limit=24', '/storefront/products');
  if (Math.random() < SEARCH_SHARE) {
    read(
      `/storefront/products?limit=24&q=${encodeURIComponent(pick(words))}`,
      '/storefront/products?q',
    );
  } else {
    read(
      `/storefront/products?limit=24&taxonId=${pick(taxons)}&locationId=${pick(stores).id}`,
      '/storefront/products?taxonId',
    );
  }
  for (const slug of sample(slugs, 2)) {
    const product = read(
      `/storefront/products/${slug}`,
      '/storefront/products/{slug}',
    );
    if (product.status !== 200) continue;
    const ids = product.json('variants').map((v) => v.id);
    if (ids.length) {
      read(`/availability?variantIds=${ids.join(',')}`, '/availability');
    }
  }
  read('/storefront/locations');
}

const lines = (store, count) =>
  sample(store.variants, count).map(({ variantId, price }) => ({
    variantId,
    qty: 1 + Math.floor(Math.random() * 3),
    price,
  }));

/** A cart that is filled, changed and left behind. */
export function cart({ stores }) {
  const store = pick(stores);
  const wanted = lines(store, 3);
  const headers = cartWith(store.id, wanted);
  if (!headers) return;
  call('GET', '/cart', { headers, kind: 'cart-read' });
  call('DELETE', `/cart/items/${wanted[0].variantId}`, {
    headers,
    kind: 'cart-write',
    name: '/cart/items/{variantId}',
  });
  call('GET', '/cart/shipping-rates', { headers, kind: 'cart-read' });
  call('GET', '/cart/delivery-slots', { headers, kind: 'cart-read' });
}

/** A pickup order; half of them are paid online (the fake provider). */
export function order({ stores }) {
  const store = pick(stores);
  const headers = cartWith(store.id, lines(store, 2));
  if (!headers) return;
  const paidOnline = Math.random() < ONLINE_PAYMENT_SHARE;
  const placed = placeOrder(headers, paidOnline ? 'online' : 'in_store');
  if (!paidOnline || placed.status !== 201) return;
  call('POST', '/orders/guest/payments', {
    headers: { 'X-Order-Token': placed.json('token') },
    kind: 'sale',
  });
}

export function counter({ token, stores }) {
  const store = pick(stores);
  const ticket = lines(store, 2);
  sellAtCounter(
    token,
    store.id,
    ticket.map(({ variantId, qty }) => ({ variantId, qty })),
    ticket.reduce((sum, l) => sum + l.qty * l.price, 0),
  );
}
