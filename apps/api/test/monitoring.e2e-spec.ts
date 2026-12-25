// Uses the real PostgreSQL, Redis and S3: run `pnpm infra:up` and `pnpm db:migrate`.
// Prometheus, Grafana and Mailpit are a fake server of this spec; Jaeger and
// pgAdmin have addresses where nothing listens.
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AppConfigService } from '../src/config/app-config.module.js';
import { DATABASE, type Database } from '../src/database/database.module.js';
import { type StaffRole, users } from '../src/identity/identity.schema.js';
import { SessionStore } from '../src/identity/session.store.js';
import { UsersService } from '../src/identity/users.service.js';
import type {
  MonitoringMailDto,
  MonitoringMetricsDto,
  MonitoringServicesDto,
} from '../src/monitoring/monitoring.contract.js';

const ROLES = ['owner', 'admin', 'florist', 'courier'] as const;
const PATHS = ['services', 'metrics', 'mail'] as const;

describe('Monitoring (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let fake: Server;
  /** What the fake server does with every request. */
  let broken = false;
  const overrides: Record<string, string | undefined> = {};
  const userIds: string[] = [];
  const tokens = {} as Record<StaffRole, string>;

  const get = (role: StaffRole, path: string) =>
    request(app.getHttpServer())
      .get(`/monitoring/${path}`)
      .set('Authorization', `Bearer ${tokens[role]}`);

  /** A port where nothing listens: taken once, then released. */
  const closedPort = async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    await new Promise((done) => server.close(done));
    return port;
  };

  const answer = (url: URL): unknown => {
    switch (url.pathname) {
      case '/-/ready':
      case '/api/health':
      case '/readyz':
        return {};
      case '/api/v1/query_range': {
        const end = Number(url.searchParams.get('end'));
        return { data: { result: [{ metric: {}, values: [[end, '2']] }] } };
      }
      case '/api/v1/query': {
        // The target was down until 09:00 and is up since.
        const down = url.searchParams.get('query')?.includes('up == 0');
        const metric = { job: 'api', instance: 'api:9465' };
        const value = [0, String(Date.parse('2026-12-25T09:00:00Z') / 1000)];
        return { data: { result: down ? [{ metric, value }] : [] } };
      }
      case '/api/v1/targets':
        return {
          data: {
            activeTargets: [
              {
                labels: { job: 'api', instance: 'api:9465' },
                health: 'up',
                lastScrape: '2026-12-25T10:00:00Z',
              },
            ],
          },
        };
      case '/api/v1/rules':
        return { data: { groups: [] } };
      case '/api/v1/messages':
        return {
          total: 1,
          messages: [
            {
              ID: 'abc',
              Subject: 'Sign in',
              Created: '2026-12-25T10:00:00.5Z',
              To: [{ Name: '', Address: 'buyer@example.com' }],
              Snippet: 'https://shop.example.com/sign-in#secret-token',
            },
          ],
        };
      default:
        return undefined;
    }
  };

  beforeAll(async () => {
    fake = createServer((req, res) => {
      const body = answer(new URL(req.url ?? '/', 'http://fake'));
      res.statusCode = broken ? 500 : body === undefined ? 404 : 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(body ?? {}));
    });
    await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    const nowhere = `http://127.0.0.1:${await closedPort()}`;
    Object.assign(overrides, {
      PROMETHEUS_URL: base,
      GRAFANA_URL: base,
      GRAFANA_ADMIN_USER: 'grafana-user',
      GRAFANA_ADMIN_PASSWORD: 'grafana-password',
      S3_ACCESS_KEY: 'storage-user',
      S3_SECRET_KEY: 'storage-password',
      MAILPIT_URL: base,
      JAEGER_URL: nowhere,
      PGADMIN_URL: nowhere,
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const config = app.get(AppConfigService);
    const original = config.get.bind(config) as (...args: unknown[]) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((...args: unknown[]) => {
      const key = args[0] as string;
      return key in overrides ? overrides[key] : original(...args);
    }) as never);

    db = app.get(DATABASE);
    for (const role of ROLES) {
      const user = await app.get(UsersService).create({
        email: `e2e-mon-${role}-${randomUUID()}@example.com`,
        name: `E2E ${role}`,
        password: randomUUID(),
        role,
      });
      userIds.push(user.id);
      tokens[role] = (await app.get(SessionStore).create(user.id)).token;
    }
  });

  afterEach(() => {
    broken = false;
    delete overrides.NODE_ENV;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const id of userIds) await app.get(SessionStore).revokeAll(id);
    await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
    await new Promise((done) => fake.close(done));
  });

  it('is open to the owner only', async () => {
    for (const path of PATHS) {
      await request(app.getHttpServer()).get(`/monitoring/${path}`).expect(401);
      await get('owner', path).expect(200);
      for (const role of ['admin', 'florist', 'courier'] as const) {
        await get(role, path).expect(403);
      }
    }
  });

  it('tells which services answer', async () => {
    const res = await get('owner', 'services').expect(200);
    const { services } = res.body as MonitoringServicesDto;
    const status = Object.fromEntries(services.map((s) => [s.id, s.status]));
    expect(status).toEqual({
      database: 'up',
      redis: 'up',
      outbox: 'up',
      storage: 'up',
      prometheus: 'up',
      grafana: 'up',
      mailpit: 'up',
      jaeger: 'down',
      pgadmin: 'down',
    });
    expect(services.find((s) => s.id === 'grafana')?.url).toBe(
      overrides.GRAFANA_URL,
    );
    expect(services.find((s) => s.id === 'jaeger')?.responseMs).toBeNull();
  });

  it('returns charts with gaps, targets and no alert rules', async () => {
    const res = await get('owner', 'metrics?range=24h').expect(200);
    const body = res.body as MonitoringMetricsDto;
    expect(body.status).toBe('ok');
    expect(body.charts.map((chart) => chart.id)).toEqual([
      'requests',
      'errors',
      'latency',
      'outbox',
      'memory',
      'event_loop',
    ]);
    for (const { series } of body.charts) {
      for (const { values } of series) {
        expect(values).toHaveLength(body.times.length);
        expect(values[0]).toBeNull();
        expect(values.at(-1)).toBe(2);
      }
    }
    expect(body.targets).toMatchObject([
      {
        job: 'api',
        status: 'up',
        since: '2026-12-25T09:00:00.000Z',
        sinceExact: true,
      },
    ]);
    expect(body.alerts).toEqual([]);
  });

  it('refuses a range it does not know', async () => {
    await get('owner', 'metrics?range=30d').expect(400);
  });

  it('lists the mail without its text', async () => {
    const res = await get('owner', 'mail').expect(200);
    expect(res.body as MonitoringMailDto).toEqual({
      status: 'ok',
      total: 1,
      messages: [
        {
          id: 'abc',
          subject: 'Sign in',
          to: ['buyer@example.com'],
          createdAt: '2026-12-25T10:00:00.5Z',
          url: `${overrides.MAILPIT_URL}/view/abc`,
        },
      ],
    });
    expect(res.text).not.toContain('secret-token');
  });

  it('answers 200 while the services fail', async () => {
    broken = true;
    const metrics = await get('owner', 'metrics').expect(200);
    expect(metrics.body).toMatchObject({ status: 'unavailable', charts: [] });
    const mail = await get('owner', 'mail').expect(200);
    expect(mail.body).toMatchObject({ status: 'unavailable', messages: [] });
    const { body } = await get('owner', 'services').expect(200);
    const grafana = (body as MonitoringServicesDto).services.find(
      (s) => s.id === 'grafana',
    );
    expect(grafana?.status).toBe('down');
  });

  it('gives no internal address in production', async () => {
    overrides.NODE_ENV = 'production';
    const services = await get('owner', 'services').expect(200);
    const mail = await get('owner', 'mail').expect(200);
    expect(`${services.text}${mail.text}`).not.toContain('http');
  });

  it('gives the sign-in of local services only', async () => {
    const logins = async () => {
      const { body } = await get('owner', 'services').expect(200);
      return Object.fromEntries(
        (body as MonitoringServicesDto).services
          .filter((s) => s.login !== null)
          .map((s) => [s.id, s.login]),
      );
    };
    const grafana = { user: 'grafana-user', password: 'grafana-password' };
    const storage = { user: 'storage-user', password: 'storage-password' };
    overrides.S3_ENDPOINT = 'http://localhost:9000';
    try {
      expect(await logins()).toEqual({ grafana, storage });
      overrides.S3_ENDPOINT = 'https://s3.example.com';
      expect(await logins()).toEqual({ grafana });
      overrides.NODE_ENV = 'production';
      overrides.S3_ENDPOINT = 'http://localhost:9000';
      expect(await logins()).toEqual({});
    } finally {
      delete overrides.S3_ENDPOINT;
    }
  });

  it('leaves out a service without an address', async () => {
    const { PROMETHEUS_URL, MAILPIT_URL } = overrides;
    overrides.PROMETHEUS_URL = undefined;
    overrides.MAILPIT_URL = undefined;
    try {
      const { body } = await get('owner', 'services').expect(200);
      const ids = (body as MonitoringServicesDto).services.map((s) => s.id);
      expect(ids).not.toContain('prometheus');
      expect(ids).not.toContain('mailpit');
      const metrics = await get('owner', 'metrics').expect(200);
      expect(metrics.body).toMatchObject({ status: 'not_configured' });
      const mail = await get('owner', 'mail').expect(200);
      expect(mail.body).toMatchObject({ status: 'not_configured' });
    } finally {
      Object.assign(overrides, { PROMETHEUS_URL, MAILPIT_URL });
    }
  });
});
