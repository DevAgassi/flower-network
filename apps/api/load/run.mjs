// Runs one load scenario against the built API on a separate database and
// checks the data it leaves behind (docs/modules/platform/load-tests.md):
//   pnpm --filter @flower/api load <scenario> [KEY=value ...]
// Starts an API and a worker on their own ports, runs k6 in Docker, waits for
// the outbox, stops both processes and runs `db:verify`. Exit code 1 when a
// k6 threshold failed, PostgreSQL saw a deadlock or an invariant is violated.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { loadEnv } from '../dist/config/env-files.js';
import { SEED_STAFF_DOMAIN } from '../dist/seed/reset.js';
import { withDatabase } from '../dist/seed/target-database.js';

const K6_IMAGE = 'grafana/k6:2.4.0';
const LOAD_DATABASE = 'flower_load';
/** Redis database of the load API: sessions and counters of its own. */
const LOAD_REDIS_DATABASE = 5;
const API_PORT = 3101;
const API_METRICS_PORT = 9475;
const WORKER_METRICS_PORT = 9474;
const START_TIMEOUT_MS = 60_000;
const DRAIN_TIMEOUT_MS = 180_000;
const SAMPLE_MS = 500;
/** Only this scenario tests the rate limits; they would stop the others. */
const LIMITED_SCENARIO = 'limits';

const ROOT = join(import.meta.dirname, '..');
const K6_DIR = join(import.meta.dirname, 'k6');
const scenarios = readdirSync(K6_DIR)
  .filter((file) => file !== 'lib.js')
  .map((file) => file.replace(/\.js$/, ''));

const [scenario, ...settings] = process.argv.slice(2);
if (
  !scenarios.includes(scenario) ||
  !settings.every((s) => /^[A-Z][A-Z0-9_]*=.*$/.test(s))
) {
  console.error(
    `Usage: pnpm --filter @flower/api load <${scenarios.join('|')}> [KEY=value ...]`,
  );
  process.exit(1);
}
if (!existsSync(join(ROOT, 'dist/main.js'))) {
  console.error('Build the API first: pnpm --filter @flower/api build');
  process.exit(1);
}

const base = loadEnv();
if (base.NODE_ENV === 'production') {
  console.error('Load tests never run with NODE_ENV=production');
  process.exit(1);
}
const databaseUrl = withDatabase(base.DATABASE_URL, LOAD_DATABASE);
const redisUrl = new URL(base.REDIS_URL);
redisUrl.pathname = `/${LOAD_REDIS_DATABASE}`;

/** Every outside service is a fake or a local one, whatever `.env` says. */
const env = {
  ...process.env,
  NODE_ENV: 'test',
  LOG_LEVEL: 'error',
  DATABASE_URL: databaseUrl,
  REDIS_URL: redisUrl.toString(),
  PORT: String(API_PORT),
  API_METRICS_PORT: String(API_METRICS_PORT),
  METRICS_PORT: String(WORKER_METRICS_PORT),
  RATE_LIMITS: scenario === LIMITED_SCENARIO ? 'on' : 'off',
  // `limits` sends its own client addresses; k6 in Docker is not on loopback.
  TRUST_PROXY: 'loopback,uniquelocal',
  PAYMENT_PROVIDERS: 'fake',
  FISCAL_PROVIDER: 'stub',
  NOTIFICATION_CHANNELS: 'email',
  SMTP_URL: 'smtp://127.0.0.1:1025',
  SMS_PROVIDER: 'fake',
  CAPTCHA_PROVIDER: 'none',
};

const children = [];

function start(name, entry, extra) {
  const child = spawn(process.execPath, [entry], {
    cwd: ROOT,
    env: { ...env, ...extra },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const state = { name, child, stopping: false };
  child.on('exit', (code) => {
    if (!state.stopping) console.error(`The ${name} stopped (code ${code})`);
  });
  children.push(state);
  return state;
}

async function stopAll() {
  for (const state of children) {
    state.stopping = true;
    const { child } = state;
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
}

async function waitFor(url, state) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (state.child.exitCode !== null) break;
    const ok = await fetch(url).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await sleep(300);
  }
  throw new Error(`The ${state.name} did not start: ${url}`);
}

/** A staff account for this run; its password never leaves the process tree. */
function createStaff() {
  const email = `load.${Date.now()}@${SEED_STAFF_DOMAIN}`;
  const out = execFileSync(
    process.execPath,
    [
      'dist/identity/create-user.js',
      '--email',
      email,
      '--name',
      'Load Test',
      '--role',
      'admin',
    ],
    { cwd: ROOT, env, encoding: 'utf8' },
  );
  const password = /Password \(shown once\): (\S+)/.exec(out)?.[1];
  if (!password) throw new Error('user:create printed no password');
  return { STAFF_EMAIL: email, STAFF_PASSWORD: password };
}

/**
 * Runs k6: the binary in `K6_BIN`, or the pinned Docker image. The values go
 * through the environment, never the command line.
 */
async function runK6(staff) {
  const native = process.env.K6_BIN;
  const values = {
    API_URL: `http://${native ? '127.0.0.1' : 'host.docker.internal'}:${API_PORT}`,
    ...staff,
    ...Object.fromEntries(
      settings.map((s) => [
        s.slice(0, s.indexOf('=')),
        s.slice(s.indexOf('=') + 1),
      ]),
    ),
  };
  const k6Args = ['run', '--quiet', '--no-usage-report'];
  const [command, args] = native
    ? [
        native,
        [
          ...k6Args,
          '--include-system-env-vars',
          join(K6_DIR, `${scenario}.js`),
        ],
      ]
    : [
        'docker',
        [
          'run',
          '--rm',
          '--add-host',
          'host.docker.internal:host-gateway',
          '-v',
          `${K6_DIR}:/scripts:ro`,
          ...Object.keys(values).flatMap((key) => ['-e', key]),
          K6_IMAGE,
          ...k6Args,
          `/scripts/${scenario}.js`,
        ],
      ];
  const child = spawn(command, args, {
    env: { ...process.env, ...values },
    stdio: 'inherit',
  });
  const [code] = await once(child, 'exit');
  return code;
}

/** Sum of a metric's samples on the API metrics port. */
async function metric(name) {
  const text = await fetch(`http://127.0.0.1:${API_METRICS_PORT}/metrics`).then(
    (r) => r.text(),
  );
  return text
    .split('\n')
    .filter(
      (line) => line.startsWith(`${name} `) || line.startsWith(`${name}{`),
    )
    .reduce((sum, line) => sum + Number(line.slice(line.lastIndexOf(' '))), 0);
}

const deadlocks = async (pool) =>
  Number(
    (
      await pool.query(
        'select deadlocks from pg_stat_database where datname = current_database()',
      )
    ).rows[0].deadlocks,
  );

/** Watches the connections of the load database while k6 runs. */
function watch(pool) {
  const seen = { samples: 0, active: 0, waiting: 0, lagMs: 0 };
  let running = true;
  const done = (async () => {
    while (running) {
      const [{ rows }, lag] = await Promise.all([
        pool.query(
          `select count(*) filter (where state <> 'idle')::int as active,
                  count(*) filter (where wait_event_type = 'Lock')::int as waiting
             from pg_stat_activity
            where datname = current_database() and pid <> pg_backend_pid()`,
        ),
        metric('nodejs_eventloop_lag_p99_seconds'),
      ]);
      seen.samples++;
      seen.active = Math.max(seen.active, rows[0].active);
      seen.waiting = Math.max(seen.waiting, rows[0].waiting);
      seen.lagMs = Math.max(seen.lagMs, lag * 1000);
      await sleep(SAMPLE_MS);
    }
  })();
  return async () => {
    running = false;
    await done;
    return seen;
  };
}

/** Waits until the worker has published every message; returns the seconds. */
async function drainOutbox(pool) {
  const started = Date.now();
  while (Date.now() - started < DRAIN_TIMEOUT_MS) {
    const { rows } = await pool.query(
      'select count(*)::int as n from nest_outbox.messages',
    );
    if (rows[0].n === 0) return (Date.now() - started) / 1000;
    await sleep(SAMPLE_MS);
  }
  throw new Error('The worker did not publish all outbox messages in time');
}

function verifyInvariants() {
  try {
    execFileSync(process.execPath, ['dist/seed/verify.js'], {
      cwd: ROOT,
      env,
      encoding: 'utf8',
    });
    return true;
  } catch (err) {
    console.error(err.stdout ?? '', err.stderr ?? err);
    return false;
  }
}

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
pool.on('error', () => undefined);
const problems = [];
try {
  await pool.query('select 1').catch(() => {
    throw new Error(
      `No database ${LOAD_DATABASE}: pnpm db:seed --profile demo --database ${LOAD_DATABASE}`,
    );
  });
  const staff = createStaff();
  const api = start('API', 'dist/main.js', { OUTBOX_RELAY: 'off' });
  const worker = start('worker', 'dist/worker.js', { OUTBOX_RELAY: 'on' });
  await waitFor(`http://127.0.0.1:${API_PORT}/health`, api);
  await waitFor(`http://127.0.0.1:${WORKER_METRICS_PORT}/metrics`, worker);

  const deadlocksBefore = await deadlocks(pool);
  const cpuBefore = await metric('process_cpu_seconds_total');
  const started = Date.now();
  const stopWatching = watch(pool);
  const k6Code = await runK6(staff);
  const seen = await stopWatching();
  const seconds = (Date.now() - started) / 1000;
  const cpu = (await metric('process_cpu_seconds_total')) - cpuBefore;
  const drained = await drainOutbox(pool);
  const newDeadlocks = (await deadlocks(pool)) - deadlocksBefore;

  if (k6Code !== 0) problems.push(`k6 failed (code ${k6Code})`);
  if (newDeadlocks) problems.push(`${newDeadlocks} deadlocks in PostgreSQL`);
  for (const { name, child } of children) {
    if (child.exitCode !== null) problems.push(`the ${name} crashed`);
  }
  await stopAll();
  if (!verifyInvariants()) problems.push('db:verify found violations');

  console.log(
    [
      '',
      `API process          ${((cpu / seconds) * 100).toFixed(0)}% of one core on average, event loop p99 lag up to ${seen.lagMs.toFixed(0)} ms`,
      `PostgreSQL           up to ${seen.active} busy connections, ${seen.waiting} waiting for a lock (${seen.samples} samples)`,
      `Outbox               empty ${drained.toFixed(1)} s after the load`,
      `Deadlocks            ${newDeadlocks}`,
    ].join('\n'),
  );
} catch (err) {
  problems.push(err instanceof Error ? err.message : String(err));
} finally {
  await stopAll();
  await pool.end();
}
if (problems.length) {
  console.error(`\n${scenario}: FAILED: ${problems.join('; ')}`);
  process.exit(1);
}
console.log(`\n${scenario}: passed, all invariants hold`);
