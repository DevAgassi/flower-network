import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#/env.server', () => ({
  getServerEnv: () => ({ API_URL: 'http://api.test' }),
}));

const request = vi.hoisted(() => ({
  header: undefined as string | undefined,
  ip: undefined as string | undefined,
  outside: false,
}));

vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeader: () => {
    if (request.outside) throw new Error('No request context');
    return request.header;
  },
  getRequestIP: () => {
    if (request.outside) throw new Error('No request context');
    return request.ip;
  },
}));

import { visitorApi } from './visitor-api.server';

/** The X-Forwarded-For header the client sends on one call. */
async function sentHeader(): Promise<string | null> {
  let sent: string | null = null;
  const api = visitorApi({
    fetch: async (req: Request) => {
      sent = req.headers.get('x-forwarded-for');
      return new Response('{}', {
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  await api.GET('/health' as never);
  return sent;
}

describe('visitorApi', () => {
  beforeEach(() => {
    request.header = undefined;
    request.ip = undefined;
    request.outside = false;
  });

  it('sends the visitor address when there is no incoming chain', async () => {
    request.ip = '203.0.113.7';

    expect(await sentHeader()).toBe('203.0.113.7');
  });

  it('appends the peer to the incoming chain', async () => {
    request.header = '203.0.113.7, 10.0.0.2';
    request.ip = '10.0.0.3';

    expect(await sentHeader()).toBe('203.0.113.7, 10.0.0.2, 10.0.0.3');
  });

  it('sends nothing when the request has no address at all', async () => {
    expect(await sentHeader()).toBeNull();
  });

  it('still works outside a request, without the header', async () => {
    request.outside = true;

    expect(await sentHeader()).toBeNull();
  });
});
