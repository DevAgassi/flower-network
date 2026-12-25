import { readFile } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { OpenAPIObject } from '@nestjs/swagger';
import { AppModule } from '../app.module.js';
import { RATE_LIMIT_GROUPS } from '../rate-limit/rate-limit.policy.js';
import { buildOpenApiDocument, operationId } from './openapi.js';
import { serializeOpenApi } from './serialize.js';

describe('operationId', () => {
  it('names operations Controller_method without the suffix', () => {
    expect(operationId('HealthController', 'check')).toBe('Health_check');
  });
});

describe('OpenAPI document', () => {
  let app: INestApplication;
  let document: OpenAPIObject;

  beforeAll(async () => {
    // Same as `pnpm api:generate`: no providers are instantiated.
    app = await NestFactory.create(AppModule, { preview: true, logger: false });
    document = buildOpenApiDocument(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it('matches the committed openapi.json (run `pnpm api:generate` if not)', async () => {
    const committed = await readFile('openapi.json', 'utf8');

    expect(serializeOpenApi(document)).toBe(committed);
  });

  it('describes GET /health with the HealthResponse schema for 200 and 503', () => {
    const responses = document.paths['/health']?.get?.responses ?? {};
    const ref = { $ref: '#/components/schemas/HealthResponse' };

    expect(responses['200']).toMatchObject({
      content: { 'application/json': { schema: ref } },
    });
    expect(responses['503']).toMatchObject({
      content: { 'application/json': { schema: ref } },
    });
    expect(document.components?.schemas?.HealthResponse).toMatchObject({
      required: ['status', 'service', 'timestamp', 'checks'],
    });
  });

  it('requires a bearer session on every operation except the public ones', () => {
    // Public routes (@Public()) must be listed here; anything else without a
    // security requirement means @ApiBearerAuth() was forgotten.
    const publicOperations = [
      'GET /availability',
      'GET /cart',
      'POST /cart',
      'POST /cart/merge',
      'GET /cart/shipping-rates',
      'GET /cart/delivery-slots',
      'PUT /cart/location',
      'PUT /cart/coupon',
      'DELETE /cart/coupon',
      'PUT /cart/items/{variantId}',
      'DELETE /cart/items/{variantId}',
      'POST /orders',
      'GET /orders/guest',
      'GET /orders/mine',
      'POST /orders/guest/payments',
      'GET /payments/methods',
      'POST /payments/webhooks/{provider}',
      'GET /health',
      'GET /settings',
      'POST /geocoding/search',
      'POST /geocoding/reverse',
      'GET /storefront/locations',
      'GET /storefront/taxonomies',
      'GET /storefront/option-types',
      'GET /storefront/filters',
      'GET /storefront/products',
      'GET /storefront/products/{slug}',
      'GET /storefront/variants',
      'GET /storefront/sitemap',
      'GET /storefront/pages',
      'GET /storefront/pages/{slug}',
      'GET /storefront/preview',
      'GET /storefront/footer',
      'GET /storefront/articles',
      'GET /storefront/articles/{slug}',
      'GET /storefront/topics',
      'GET /storefront/holidays',
      'GET /storefront/news',
      'GET /storefront/news/{slug}',
      'GET /storefront/delivery-zones',
      'POST /auth/login',
      'GET /setup',
      'POST /setup/owner',
      'GET /customer-auth/options',
      'POST /customer-auth/link',
      'POST /customer-auth/phone-link',
      'POST /customer-auth/verify',
      'POST /customer-auth/logout',
      'GET /customers/me',
      'PATCH /customers/me',
      'DELETE /customers/me',
      'GET /customers/me/contacts',
      'POST /customers/me/contacts',
      'DELETE /customers/me/contacts/{kind}',
      'GET /customers/me/addresses',
      'POST /customers/me/addresses',
      'PUT /customers/me/addresses/{id}',
      'DELETE /customers/me/addresses/{id}',
      'GET /customers/me/recipients',
      'POST /customers/me/recipients',
      'PUT /customers/me/recipients/{id}',
      'DELETE /customers/me/recipients/{id}',
    ];
    const unsecured = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, op]) => !(op as { security?: unknown[] }).security?.length)
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );

    expect(unsecured.sort()).toEqual(publicOperations.sort());
  });

  it('has a rate-limit decision on every public operation and on no other', () => {
    interface Op {
      security?: unknown[];
      'x-rate-limit'?: { groups?: string[]; exempt?: string };
      responses: Record<
        string,
        { headers?: Record<string, unknown> } | undefined
      >;
    }
    const operations = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item).map(([method, op]) => ({
        name: `${method.toUpperCase()} ${path}`,
        op: op as Op,
      })),
    );
    const isPublic = (op: Op) => !op.security?.length;
    const exempt: string[] = [];

    for (const { name, op } of operations.filter((o) => isPublic(o.op))) {
      const decision = op['x-rate-limit'];
      expect(decision, `${name} has no x-rate-limit`).toBeDefined();
      if (decision?.exempt !== undefined) {
        expect(typeof decision.exempt).toBe('string');
        expect(decision.exempt).not.toBe('');
        exempt.push(name);
        continue;
      }
      expect(decision?.groups?.length, `${name} has no groups`).toBeGreaterThan(
        0,
      );
      for (const group of decision?.groups ?? []) {
        expect(RATE_LIMIT_GROUPS as readonly string[]).toContain(group);
      }
      expect(
        op.responses['429']?.headers?.['Retry-After'],
        `${name} documents no 429 with Retry-After`,
      ).toBeDefined();
    }
    expect(exempt.sort()).toEqual([
      'GET /health',
      'POST /payments/webhooks/{provider}',
    ]);
    for (const { name, op } of operations.filter((o) => !isPublic(o.op))) {
      expect(op['x-rate-limit'], `${name} is a staff route`).toBeUndefined();
    }
  });

  it('documents 403 on every operation that requires a permission', () => {
    const operations = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item).map(([method, op]) => ({
        name: `${method.toUpperCase()} ${path}`,
        op: op as {
          'x-required-permission'?: string;
          responses: Record<string, unknown>;
        },
      })),
    );
    const guarded = operations.filter((o) => o.op['x-required-permission']);

    expect(guarded.map((o) => o.name)).toContain('GET /staff');
    for (const { op } of guarded) {
      expect(op.responses['403']).toMatchObject({
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ApiError' },
          },
        },
      });
    }
  });

  it('leaves /metrics out of the contract', () => {
    expect(document.paths['/metrics']).toBeUndefined();
  });
});
