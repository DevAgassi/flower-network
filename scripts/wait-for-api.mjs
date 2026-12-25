// Holds `pnpm dev` of the web apps until the API answers. All apps start at
// once, but the API compiles first, so a page opened (or reloaded by the
// browser) in the meantime failed with "API GET /settings is unreachable".
// Turborepo cannot wait for a task that never ends, hence this script.
//
// Without an API it gives up and exits 0: an app can be run alone.

const url = process.env.API_URL || 'http://localhost:3001';
const limitMs = Number(process.argv[2] ?? 60) * 1000;
const deadline = Date.now() + limitMs;

/** Any answer counts, a 503 too: the API listens, and reports its own problems. */
async function answers() {
  try {
    await fetch(new URL('/health', url), { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

let up = await answers();
if (!up) console.log(`Waiting for the API at ${url}…`);
while (!up && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 500));
  up = await answers();
}
if (!up) {
  console.warn(
    `The API did not answer in ${limitMs / 1000} s, starting without it.`,
  );
}
