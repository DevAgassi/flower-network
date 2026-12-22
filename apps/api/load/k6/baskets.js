// Tickets and orders of several lines over a few shared variants, lines in
// random order, until the stock runs out: the locks of one sale overlap those
// of the others. A wrong lock order shows up as a deadlock (`500`).
import { Counter } from 'k6/metrics';
import {
  cartWith,
  newVariant,
  openStores,
  piecesLeft,
  placeOrder,
  receive,
  sample,
  sellAtCounter,
  signIn,
  TREND_STATS,
} from './lib.js';

const VARIANTS = 6;
/** Pieces of each variant: about half of what the buyers ask for. */
const STOCK = Number(__ENV.STOCK || 400);
const BUYERS = Number(__ENV.BUYERS || 20);
const PRICE = 1000;
const MAX_LINES = 4;
const MAX_QTY = 3;
/** Average ticket: 2.5 lines of 2 pieces. */
const TICKET_PIECES = 5;
const ATTEMPTS = Math.ceil((2 * VARIANTS * STOCK) / TICKET_PIECES);

/** Received − sold − left: 0 when no piece was lost or sold twice. */
const balance = new Counter('pieces_balance');
const sold = new Counter('pieces_sold');
const refused = new Counter('refused_sales');

const buyers = (execName) => ({
  executor: 'shared-iterations',
  vus: BUYERS,
  iterations: Math.ceil(ATTEMPTS / 2),
  maxDuration: '10m',
  exec: execName,
});

export const options = {
  setupTimeout: '2m',
  summaryTrendStats: TREND_STATS,
  scenarios: { counter: buyers('counter'), online: buyers('online') },
  thresholds: {
    pieces_balance: ['count==0'],
    server_errors: ['count==0'],
    http_req_failed: ['rate==0'],
    // Nobody refused means the stock never ran out: the run proves nothing.
    refused_sales: ['count>0'],
  },
};

export function setup() {
  const token = signIn();
  const [locationId] = openStores(token);
  const variants = Array.from({ length: VARIANTS }, (_, i) =>
    newVariant(token, `basket ${i + 1}`, String(PRICE)),
  );
  receive(
    token,
    locationId,
    variants.map((variantId) => ({ variantId, qty: STOCK })),
  );
  balance.add(VARIANTS * STOCK);
  return { token, locationId, variants };
}

const basket = (variants) =>
  sample(variants, 1 + Math.floor(Math.random() * MAX_LINES)).map(
    (variantId) => ({
      variantId,
      qty: 1 + Math.floor(Math.random() * MAX_QTY),
    }),
  );

const piecesOf = (lines) => lines.reduce((sum, l) => sum + l.qty, 0);

function record(res, lines) {
  if (res.status === 201) {
    sold.add(piecesOf(lines));
    balance.add(-piecesOf(lines));
  } else if (res.status === 409) {
    refused.add(1);
  }
}

export function counter({ token, locationId, variants }) {
  const lines = basket(variants);
  record(
    sellAtCounter(token, locationId, lines, piecesOf(lines) * PRICE),
    lines,
  );
}

export function online({ locationId, variants }) {
  const lines = basket(variants);
  const cart = cartWith(locationId, lines);
  if (cart) record(placeOrder(cart), lines);
}

export function teardown({ locationId, variants }) {
  balance.add(-piecesLeft(variants, locationId));
}
