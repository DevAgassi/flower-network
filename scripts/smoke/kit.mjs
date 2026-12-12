// Building blocks for browser smoke tests of the local dev servers. The
// `smoke-tester` agent writes a short scratch script on top of this kit
// instead of re-inventing login, waits, labels and logging every time
// (STF-03, POS-03..05 spent most reruns on exactly that).
//
//   import { startSmoke } from 'file:///C:/…/product_tech/scripts/smoke/kit.mjs';
//   const s = await startSmoke({ name: 'stf04' });          // admin by default
//   await s.step('1-login', () => s.login('owner'));
//   await s.step('2-list', async () => {
//     await s.page.goto(s.url('/suppliers'));
//     await s.page.getByRole('heading', { name: s.t('suppliers.title') }).waitFor();
//   });
//   const api = await s.api('owner');                        // test data through the API
//   const stores = await api.get('/locations?type=store');
//   await s.finish();                                        // summary, exit code
//
// Environment (all optional):
//   SMOKE_DIR         scratch folder for screenshots and progress.log (default %TEMP%/smoke-<name>)
//   SMOKE_CREDS       JSON { "<role>": { "email", "password" } } (default %TEMP%/flower-smoke/creds.json)
//   SMOKE_PLAYWRIGHT  folder whose node_modules holds playwright-core (default: this repository)
//   SMOKE_CHANNEL     browser channel, default chrome (falls back to msedge)
//   SMOKE_API_URL     API origin, default http://localhost:3001
//   SMOKE_ADMIN_URL   admin origin, default http://localhost:3002
//   SMOKE_WEB_URL     storefront origin, default http://localhost:3000 — set these
//                     when the caller started servers on other ports
//   RUN               rerun number written to progress.log
// Dev servers keep an HMR connection open: `waitForLoadState('networkidle')`
// never settles, wait for an element instead.
// The credentials are never printed.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const URLS = {
  api: process.env.SMOKE_API_URL ?? 'http://localhost:3001',
  admin: process.env.SMOKE_ADMIN_URL ?? 'http://localhost:3002',
  web: process.env.SMOKE_WEB_URL ?? 'http://localhost:3000',
};

/** Origins the kit talks to, after the environment overrides. */
export const SMOKE_URLS = Object.freeze({ ...URLS });

function loadPlaywright() {
  const dirs = [process.env.SMOKE_PLAYWRIGHT, ROOT].filter(Boolean);
  for (const dir of dirs) {
    try {
      return createRequire(join(dir, 'package.json'))('playwright-core');
    } catch {
      // try the next folder
    }
  }
  throw new Error(
    `playwright-core not found in ${dirs.join(', ')}: set SMOKE_PLAYWRIGHT to a folder that has it installed`,
  );
}

/** Message catalogs of an app, keyed by locale. */
function catalogs(app) {
  const dir = join(ROOT, 'apps', app, 'messages');
  return Object.fromEntries(
    ['en', 'uk']
      .filter((l) => existsSync(join(dir, `${l}.json`)))
      .map((l) => [
        l,
        JSON.parse(readFileSync(join(dir, `${l}.json`), 'utf8')),
      ]),
  );
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Index of the `}` that closes the `{` at `start`. */
function closing(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return text.length;
}

/**
 * An ICU message as a regex source. A simple argument `{name}` matches any
 * text; `plural` / `select` match any of their branches, with `#` as a number.
 */
function icuToPattern(message, inPlural = false) {
  let out = '';
  let i = 0;
  while (i < message.length) {
    const c = message[i];
    if (c === '{') {
      const end = closing(message, i);
      const inner = message.slice(i + 1, end);
      const kind = inner.match(
        /^\s*\w+\s*,\s*(plural|selectordinal|select)\s*,/,
      );
      if (kind) {
        const branches = [];
        let rest = inner.slice(kind[0].length);
        for (
          let open = rest.indexOf('{');
          open >= 0;
          open = rest.indexOf('{')
        ) {
          const close = closing(rest, open);
          branches.push(
            icuToPattern(rest.slice(open + 1, close), kind[1] !== 'select'),
          );
          rest = rest.slice(close + 1);
        }
        out += `(?:${branches.join('|')})`;
      } else {
        out += '.*?';
      }
      i = end + 1;
    } else {
      out += c === '#' && inPlural ? '\\d[\\d\\s]*' : escape(c);
      i++;
    }
  }
  return out;
}

export async function startSmoke({
  name,
  app = 'admin',
  viewport = { width: 1400, height: 1000 },
} = {}) {
  if (!name) throw new Error('startSmoke({ name }) is required');
  const dir = process.env.SMOKE_DIR ?? join(tmpdir(), `smoke-${name}`);
  mkdirSync(dir, { recursive: true });
  const credsPath =
    process.env.SMOKE_CREDS ?? join(tmpdir(), 'flower-smoke', 'creds.json');
  const run = process.env.RUN ?? '1';
  const messages = catalogs(app);
  const results = [];
  const errors = [];

  const log = (stepName, status, detail = '') => {
    const line =
      `${new Date().toISOString()} run ${run} ${stepName} ${status} ${detail}`.trim();
    appendFileSync(join(dir, 'progress.log'), `${line}\n`);
    console.log(`${status} ${stepName} ${detail}`.trim());
  };

  const { chromium } = loadPlaywright();
  const channel = process.env.SMOKE_CHANNEL ?? 'chrome';
  const browser = await chromium
    .launch({ channel, headless: true })
    .catch(() => chromium.launch({ channel: 'msedge', headless: true }));
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const watch = (p) => {
    p.on(
      'console',
      (m) =>
        m.type() === 'error' &&
        errors.push(`console: ${m.text().slice(0, 200)}`),
    );
    p.on('pageerror', (e) =>
      errors.push(`pageerror: ${e.message.slice(0, 200)}`),
    );
    p.on('response', (r) => {
      if (
        r.status() >= 500 ||
        (r.status() === 404 && !r.url().endsWith('/favicon.ico'))
      )
        errors.push(`HTTP ${r.status()} ${r.url().slice(0, 120)}`);
    });
  };
  watch(page);

  let failed = false;
  const s = {
    page,
    context,
    browser,
    dir,
    url: (path = '/') => `${URLS[app]}${path}`,
    apiUrl: (path = '/') => `${URLS.api}${path}`,

    /**
     * A regex for a UI text by message key that matches the English and the
     * Ukrainian text, so a step does not depend on the user's locale.
     */
    t(key, { exact = true } = {}) {
      const texts = Object.values(messages)
        .map((catalog) =>
          key.split('.').reduce((node, part) => node?.[part], catalog),
        )
        .filter((v) => typeof v === 'string');
      if (!texts.length)
        throw new Error(`No message "${key}" in apps/${app}/messages`);
      const body = [...new Set(texts.map(icuToPattern))].join('|');
      return new RegExp(exact ? `^\\s*(?:${body})\\s*$` : `(?:${body})`, 'i');
    },

    credentials(role) {
      const all = JSON.parse(readFileSync(credsPath, 'utf8'));
      if (!all[role])
        throw new Error(`No credentials for role "${role}" in the creds file`);
      return all[role];
    },

    /** Signs in through the admin login form (staff roles). */
    async login(role, target = page) {
      const { email, password } = s.credentials(role);
      await target.goto(`${URLS.admin}/login`);
      await target
        .locator('input[type=email],input[name=email]')
        .first()
        .fill(email);
      await target.locator('input[type=password]').first().fill(password);
      await target.locator('button[type=submit]').click();
      await target.waitForURL((u) => !u.pathname.startsWith('/login'), {
        timeout: 15000,
      });
      return `signed in as ${role}`;
    },

    /** A second page in its own context (another user at the same time). */
    async newPage() {
      const ctx = await browser.newContext({ viewport });
      const p = await ctx.newPage();
      watch(p);
      return p;
    },

    /** A small API client with a staff session, for test data and lookups. */
    async api(role) {
      const { email, password } = s.credentials(role);
      const res = await fetch(`${URLS.api}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok)
        throw new Error(`API login as ${role} failed: ${res.status}`);
      const { token } = await res.json();
      const call = async (method, path, body) => {
        const r = await fetch(`${URLS.api}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await r.text();
        if (!r.ok)
          throw new Error(
            `${method} ${path} → ${r.status} ${text.slice(0, 200)}`,
          );
        return text ? JSON.parse(text) : null;
      };
      return {
        get: (path) => call('GET', path),
        post: (path, body) => call('POST', path, body),
        patch: (path, body) => call('PATCH', path, body),
        put: (path, body) => call('PUT', path, body),
        delete: (path) => call('DELETE', path),
      };
    },

    shot: (shotName, target = page) =>
      target.screenshot({ path: join(dir, `${shotName}.png`), fullPage: true }),

    /** Runs a step once; after the first failure the remaining steps are skipped. */
    async step(stepName, fn) {
      if (failed) {
        results.push([stepName, 'skipped']);
        return;
      }
      try {
        const detail = await fn();
        await s.shot(stepName).catch(() => {});
        results.push([stepName, 'ok']);
        log(stepName, 'ok', typeof detail === 'string' ? detail : '');
      } catch (error) {
        failed = true;
        await s.shot(`fail-${stepName}`).catch(() => {});
        const first = String(error?.message ?? error).split('\n')[0];
        results.push([stepName, 'FAIL', first]);
        log(stepName, 'FAIL', first);
      }
    },

    /** Prints the summary and the collected browser errors, closes the browser, sets the exit code. */
    async finish() {
      await browser.close();
      console.log('\nstep | result | detail');
      for (const [stepName, status, detail = ''] of results)
        console.log(`${stepName} | ${status} | ${detail}`);
      if (errors.length)
        console.log(
          `\nBrowser errors (${errors.length}):\n${[...new Set(errors)].slice(0, 20).join('\n')}`,
        );
      console.log(`\nScreenshots and progress.log: ${dir}`);
      log(
        'run',
        failed ? 'FAIL' : 'ok',
        `${results.filter((r) => r[1] === 'ok').length}/${results.length} steps`,
      );
      process.exitCode = failed ? 1 : 0;
    },
  };
  return s;
}
