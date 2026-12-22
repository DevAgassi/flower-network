import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeScript {
  src: string;
  onload: () => void;
  onerror: () => void;
  remove: () => void;
}

describe('loadTurnstile', () => {
  let scripts: FakeScript[];
  let page: { turnstile?: object };
  let loadTurnstile: typeof import('./turnstile').loadTurnstile;

  beforeEach(async () => {
    scripts = [];
    page = {};
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', {
      createElement: () => {
        const script = {
          remove: () => scripts.splice(scripts.indexOf(script), 1),
        } as unknown as FakeScript;
        return script;
      },
      head: { append: (script: FakeScript) => scripts.push(script) },
    });
    // A fresh module: it remembers the loaded script.
    vi.resetModules();
    ({ loadTurnstile } = await import('./turnstile'));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds the script once for several callers', async () => {
    const calls = [loadTurnstile(), loadTurnstile()];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.src).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    );
    page.turnstile = {};
    scripts[0]!.onload();
    await expect(Promise.all(calls)).resolves.toEqual([{}, {}]);
    await loadTurnstile();
    expect(scripts).toHaveLength(1);
  });

  it('tries again after a failure', async () => {
    const failed = loadTurnstile();
    scripts[0]!.onerror();
    await expect(failed).rejects.toThrow('could not be loaded');
    expect(scripts).toHaveLength(0);

    const second = loadTurnstile();
    expect(scripts).toHaveLength(1);
    page.turnstile = {};
    scripts[0]!.onload();
    await expect(second).resolves.toBe(page.turnstile);
  });

  it('gives up on a script that hangs, and uses it when it arrives later', async () => {
    vi.useFakeTimers();
    try {
      const hung = loadTurnstile();
      const rejected = expect(hung).rejects.toThrow('could not be loaded');
      await vi.advanceTimersByTimeAsync(20_000);
      await rejected;
      expect(scripts).toHaveLength(0);

      page.turnstile = {};
      await expect(loadTurnstile()).resolves.toBe(page.turnstile);
      expect(scripts).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails when the script loads without the API', async () => {
    const call = loadTurnstile();
    scripts[0]!.onload();
    await expect(call).rejects.toThrow('could not be loaded');
  });
});
