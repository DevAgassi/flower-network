// Part of rehearse.sh, piped into Node.js inside the API container, where the
// API answers directly and the LiqPay test key is known.
// `node - <locationId> <variantId>` places an online order and opens its
// payment; prints the order number and the message LiqPay would send about it.
import { createHash } from 'node:crypto';

const [locationId, variantId] = process.argv.slice(2);
const API = 'http://127.0.0.1:3001';

async function call(method, path, body, headers = {}) {
  const response = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
  return JSON.parse(text);
}

const cart = await call('POST', '/cart', { locationId });
const cartToken = { 'X-Cart-Token': cart.token };
await call('PUT', `/cart/items/${variantId}`, { qty: 1 }, cartToken);
const placed = await call(
  'POST',
  '/orders',
  {
    contact: { name: 'Rehearsal', phone: '+380 44 000 00 00' },
    shipment: { method: 'pickup' },
    paymentMethod: 'online',
  },
  cartToken,
);
const payment = await call(
  'POST',
  '/orders/guest/payments',
  { provider: 'liqpay' },
  { 'X-Order-Token': placed.token },
);

// The checkout link carries what LiqPay sends back after the payment.
const checkout = JSON.parse(
  Buffer.from(
    new URL(payment.redirectUrl).searchParams.get('data'),
    'base64',
  ).toString(),
);
const key = process.env.LIQPAY_PRIVATE_KEY;
const data = Buffer.from(
  JSON.stringify({
    status: 'success',
    order_id: checkout.order_id,
    payment_id: Date.now(),
    amount: checkout.amount,
    currency: checkout.currency,
  }),
).toString('base64');
const signature = createHash('sha1')
  .update(key + data + key)
  .digest('base64');
console.log(
  `${placed.order.number} ${new URLSearchParams({ data, signature })}`,
);
