// k6: visitors of the storefront pages, on the stack kept by
// `KEEP=1 rehearse.sh`. How to run it and the results:
// docs/modules/platform/load-tests.md.
//
// The pace is fixed, so a slow server gets the same load as a fast one. Every
// visit has its own address, as real visitors do; k6 sits in the `edge`
// network and asks the storefront directly, because Caddy would replace the
// address and all visits would share one rate limit.
import http from 'k6/http';
import { check } from 'k6';

const WEB = 'http://web:3000';
const API = 'http://api:3001';
/** Visits a second. A visit is the five pages below. */
const RATE = Number(__ENV.RATE || 4);

export const options = {
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: true,
  scenarios: {
    visits: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: __ENV.DURATION || '40s',
      preAllocatedVUs: 50,
      maxVUs: 400,
    },
  },
  thresholds: {
    http_req_failed: ['rate==0'],
    dropped_iterations: ['count==0'],
    'http_req_duration{kind:page}': ['p(95)<500'],
  },
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const byte = () => Math.floor(Math.random() * 256);

export function setup() {
  const items = (path) =>
    http.get(`${API}${path}`, { responseType: 'text' }).json('items');
  return {
    slugs: items('/storefront/products?limit=50').map(({ slug }) => slug),
    categories: items('/storefront/taxonomies').flatMap(({ slug, taxons }) =>
      taxons
        .filter(({ depth }) => depth === 1)
        .map((taxon) => `${slug}/${taxon.slug}`),
    ),
  };
}

export default function visit({ slugs, categories }) {
  const headers = {
    'X-Forwarded-For': `100.${64 + (byte() % 64)}.${byte()}.${byte()}`,
  };
  const page = (path, name) => {
    const answer = http.get(`${WEB}/en${path}`, {
      headers,
      tags: { kind: 'page', name },
    });
    check(answer, { [`${name} answers`]: (r) => r.status === 200 });
  };
  page('', 'home');
  page('/products', 'products');
  page(`/p/${pick(slugs)}`, 'product');
  page(`/p/${pick(slugs)}`, 'product');
  page(`/c/${pick(categories)}`, 'category');
}
