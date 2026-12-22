// A crowd goes for the last piece of a variant: half at the counter, half on
// the site, all at the same moment. Exactly one buyer per piece may win.
import exec from 'k6/execution';
import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
import {
  cartWith,
  newVariant,
  openStores,
  piecesLeft,
  placeOrder,
  receive,
  sellAtCounter,
  signIn,
  TREND_STATS,
} from './lib.js';

const RACES = Number(__ENV.RACES || 40);
const COUNTERS = Number(__ENV.COUNTERS || 15);
const ONLINE = Number(__ENV.ONLINE || 15);
/** Time of one race; the online buyers fill their carts in it beforehand. */
const RACE_MS = 1500;
/**
 * Buyers of a race start within this time: without it the shorter request
 * (the site) wins every race and the counter is never the first.
 */
const JITTER_MS = 40;
/** From the end of setup to the first race. */
const LEAD_MS = 4000;
const PRICE = '1000';

const sold = new Counter('pieces_sold');
const left = new Counter('pieces_left');
const wonAtCounter = new Counter('won_at_counter');
const wonOnline = new Counter('won_online');
const late = new Counter('late_buyers');

const buyers = (vus, execName) => ({
  executor: 'per-vu-iterations',
  vus,
  iterations: RACES,
  maxDuration: `${Math.ceil((RACES * RACE_MS) / 1000) + 60}s`,
  exec: execName,
});

export const options = {
  setupTimeout: '3m',
  teardownTimeout: '1m',
  summaryTrendStats: TREND_STATS,
  scenarios: {
    counter: buyers(COUNTERS, 'counter'),
    online: buyers(ONLINE, 'online'),
  },
  thresholds: {
    // More is overselling, fewer is a piece nobody could buy.
    pieces_sold: [`count==${RACES}`],
    pieces_left: ['count==0'],
    // One side never winning means the two did not really compete.
    won_at_counter: ['count>0'],
    won_online: ['count>0'],
    server_errors: ['count==0'],
    http_req_failed: ['rate==0'],
    // Late buyers do not race: too many and the run proves nothing.
    late_buyers: [`count<${Math.ceil(RACES * (COUNTERS + ONLINE) * 0.05)}`],
  },
};

export function setup() {
  const token = signIn();
  const [locationId] = openStores(token);
  const variants = Array.from({ length: RACES }, (_, i) =>
    newVariant(token, `last item ${i + 1}`, PRICE),
  );
  receive(
    token,
    locationId,
    variants.map((variantId) => ({ variantId, qty: 1 })),
  );
  return { token, locationId, variants, startAt: Date.now() + LEAD_MS };
}

/** Waits for the start of race `index`, plus the buyer's jitter. */
function waitForStart(startAt, index) {
  const wait =
    startAt + index * RACE_MS + Math.random() * JITTER_MS - Date.now();
  if (wait > 0) sleep(wait / 1000);
  else late.add(1);
}

export function counter({ token, locationId, variants, startAt }) {
  const index = exec.vu.iterationInScenario;
  waitForStart(startAt, index);
  const lines = [{ variantId: variants[index], qty: 1 }];
  const res = sellAtCounter(token, locationId, lines, PRICE);
  if (res.status === 201) {
    sold.add(1);
    wonAtCounter.add(1);
  }
}

export function online({ locationId, variants, startAt }) {
  const index = exec.vu.iterationInScenario;
  const cart = cartWith(locationId, [{ variantId: variants[index], qty: 1 }]);
  waitForStart(startAt, index);
  if (cart && placeOrder(cart).status === 201) {
    sold.add(1);
    wonOnline.add(1);
  }
}

export function teardown({ locationId, variants }) {
  left.add(piecesLeft(variants, locationId));
}
