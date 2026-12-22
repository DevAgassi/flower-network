// One address floods public routes with the rate limits on; a second address
// visits meanwhile and must not notice. The numbers are the limits of
// `DEFAULT_GROUP_LIMITS` (apps/api/src/rate-limit/rate-limit.policy.ts).
import { Counter, Rate } from 'k6/metrics';
import { call, TREND_STATS } from './lib.js';

const READ_LIMIT = 600;
const CART_CREATE_LIMIT = 60;
const FLOOD = 50;

const readsAllowed = new Counter('reads_allowed');
const cartsAllowed = new Counter('carts_allowed');
const retryAfter = new Rate('rejected_with_retry_after');
const neighbour = new Rate('neighbour_served');

const flood = (iterations, execName) => ({
  executor: 'shared-iterations',
  vus: FLOOD,
  iterations,
  // Shorter than the shortest window (a minute), so no window starts twice.
  maxDuration: '50s',
  exec: execName,
});

export const options = {
  summaryTrendStats: TREND_STATS,
  scenarios: {
    reads: flood(READ_LIMIT * 5, 'reads'),
    carts: flood(CART_CREATE_LIMIT * 5, 'carts'),
    visitor: {
      executor: 'constant-arrival-rate',
      rate: 5,
      timeUnit: '1s',
      duration: '10s',
      preAllocatedVUs: 5,
      exec: 'visitor',
    },
  },
  thresholds: {
    reads_allowed: [`count==${READ_LIMIT}`],
    carts_allowed: [`count==${CART_CREATE_LIMIT}`],
    rejected_with_retry_after: ['rate==1'],
    neighbour_served: ['rate==1'],
    server_errors: ['count==0'],
    http_req_failed: ['rate==0'],
  },
};

/** 198.18.0.0/15 is reserved for benchmarks (RFC 2544): nobody's address. */
const address = () =>
  `198.18.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;

/** New addresses for each run: the hour of `cart-create` outlives a run. */
export function setup() {
  const attacker = address();
  let other = address();
  while (other === attacker) other = address();
  return { attacker, other };
}

const from = (ip) => ({ 'X-Forwarded-For': ip });

function record(res, status, allowed) {
  if (res.status === status) allowed.add(1);
  if (res.status === 429) {
    retryAfter.add(Number(res.headers['Retry-After']) > 0);
  }
}

export function reads({ attacker }) {
  const res = call('GET', '/settings', {
    headers: from(attacker),
    expected: [200, 429],
    kind: 'read',
  });
  record(res, 200, readsAllowed);
}

export function carts({ attacker }) {
  const res = call('POST', '/cart', {
    headers: from(attacker),
    body: {},
    expected: [201, 429],
    kind: 'cart-write',
  });
  record(res, 201, cartsAllowed);
}

export function visitor({ other }) {
  const res = call('GET', '/settings', { headers: from(other), kind: 'read' });
  neighbour.add(res.status === 200);
}
