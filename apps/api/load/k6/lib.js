// Shared helpers of the k6 scenarios (docs/modules/platform/load-tests.md).
// k6 runs this file in its own runtime: no Node.js modules here.
import http from 'k6/http';
import { fail } from 'k6';
import { Counter } from 'k6/metrics';

const API = __ENV.API_URL;

/** Answers of 500 and above: always a defect, never a lost race. */
export const serverErrors = new Counter('server_errors');

/** Longest answer body printed for an unexpected answer. */
const BODY_PREVIEW = 300;

export const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
    Math.floor(Math.random() * 16).toString(16),
  );

export const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** `count` different elements in random order. */
export function sample(list, count) {
  const rest = [...list];
  const out = [];
  while (rest.length && out.length < count) {
    out.push(rest.splice(Math.floor(Math.random() * rest.length), 1)[0]);
  }
  return out;
}

/**
 * One API call. `expected` lists the statuses that are fine here; any other
 * counts as failed (`http_req_failed`) and is printed. `kind` tags the
 * request for the thresholds; `name` groups URLs with ids in them.
 */
export function call(
  method,
  path,
  { body, headers, expected = [200, 201], kind = 'setup', name = path } = {},
) {
  const res = http.request(
    method,
    `${API}${path}`,
    body === undefined ? null : JSON.stringify(body),
    {
      headers: { 'Content-Type': 'application/json', ...headers },
      tags: { kind, name: `${method} ${name}` },
      responseCallback: http.expectedStatuses(...expected),
    },
  );
  if (res.status >= 500) serverErrors.add(1);
  if (!expected.includes(res.status)) {
    console.error(
      `${method} ${path}: ${res.status} ${res.error} ${String(res.body).slice(0, BODY_PREVIEW)}`,
    );
  }
  return res;
}

/** A call the scenario cannot go on without. */
function must(method, path, options) {
  const res = call(method, path, options);
  if (res.status >= 400 || res.status === 0) {
    fail(`${method} ${path} answered ${res.status}`);
  }
  return res.json();
}

export const bearer = (token) => ({ Authorization: `Bearer ${token}` });

/** Signs in the staff account the runner has created. */
export function signIn() {
  const { token } = must('POST', '/auth/login', {
    body: { email: __ENV.STAFF_EMAIL, password: __ENV.STAFF_PASSWORD },
  });
  return token;
}

/** Active stores, each with an open cash shift. */
export function openStores(token) {
  const headers = bearer(token);
  const stores = must('GET', '/locations', { headers }).filter(
    (l) => l.kind === 'store' && l.status === 'active',
  );
  if (!stores.length) fail('The load database has no active store');
  for (const { id } of stores) {
    call('POST', `/pos/locations/${id}/shift`, {
      headers,
      body: { openingCash: '0' },
      expected: [201, 409],
    });
  }
  return stores.map((s) => s.id);
}

/** A new product on sale with one variant; returns the variant id. */
export function newVariant(token, label, price) {
  const headers = bearer(token);
  const code = `load-${uuid()}`;
  const product = must('POST', '/products', {
    headers,
    body: { name: `Load ${label}`, slug: code, sku: code, price },
  });
  must('PATCH', `/products/${product.id}`, {
    headers,
    body: { status: 'active' },
  });
  return product.variants[0].id;
}

/** Receives `items` (`{ variantId, qty }`) at a store with a posted receipt. */
export function receive(token, locationId, items) {
  const headers = bearer(token);
  const supplier = must('GET', '/suppliers', { headers });
  const [first] = Array.isArray(supplier) ? supplier : supplier.items;
  const receipt = must('POST', '/goods-receipts', {
    headers,
    body: {
      supplierId: first.id,
      locationId,
      items: items.map((i) => ({ ...i, unitCost: '100' })),
    },
  });
  must('POST', `/goods-receipts/${receipt.id}/post`, { headers });
}

/** Pieces free to sell at a store, summed over the variants. */
export function piecesLeft(variantIds, locationId) {
  const { items } = must(
    'GET',
    `/availability?variantIds=${variantIds.join(',')}&locationId=${locationId}`,
  );
  return items
    .flatMap((i) => i.locations)
    .reduce((sum, l) => sum + l.availableQty, 0);
}

/** A guest cart at a store with the lines; returns its token header. */
export function cartWith(locationId, lines) {
  const created = call('POST', '/cart', {
    body: { locationId },
    kind: 'cart-write',
  });
  if (created.status !== 201) return null;
  const headers = { 'X-Cart-Token': created.json('token') };
  for (const { variantId, qty } of lines) {
    call('PUT', `/cart/items/${variantId}`, {
      headers,
      body: { qty },
      kind: 'cart-line',
      name: '/cart/items/{variantId}',
    });
  }
  return headers;
}

/**
 * Places the cart as a pickup order. `409` is an expected answer: somebody
 * else was faster. No e-mail in the contact, so no message is sent.
 */
export const placeOrder = (headers, paymentMethod = 'in_store') =>
  call('POST', '/orders', {
    headers,
    body: {
      contact: { name: 'Load Test', phone: '+380 44 000 00 00' },
      shipment: { method: 'pickup' },
      paymentMethod,
    },
    expected: [201, 409],
    kind: 'sale',
  });

/** A counter sale paid by card; `409` as for `placeOrder`. */
export const sellAtCounter = (token, locationId, lines, expectedTotal) =>
  call('POST', '/pos/sales', {
    headers: { ...bearer(token), 'Idempotency-Key': uuid() },
    body: {
      locationId,
      lines,
      paymentMethod: 'pos_card',
      expectedTotal: String(expectedTotal),
    },
    expected: [201, 409],
    kind: 'sale',
  });

/** Trend columns of the summary, p99 included. */
export const TREND_STATS = ['med', 'p(95)', 'p(99)', 'max'];
