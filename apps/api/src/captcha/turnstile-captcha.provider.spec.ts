import { TurnstileCaptchaProvider } from './turnstile-captcha.provider.js';

const SECRET = 'secret-key-value';
const TOKEN = 'token-value';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

function create(answer: () => Response | Promise<Response>) {
  const fetchMock = vi.fn<typeof fetch>(async () => answer());
  const provider = new TurnstileCaptchaProvider({
    siteKey: 'site-key',
    secretKey: SECRET,
    fetch: fetchMock,
  });
  return { provider, fetchMock };
}

describe('TurnstileCaptchaProvider', () => {
  it('sends the secret and the token to siteverify, and no visitor address', async () => {
    const { provider, fetchMock } = create(() =>
      json(200, { success: true, 'error-codes': [] }),
    );
    await expect(provider.verify(TOKEN)).resolves.toBe('passed');

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    );
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({
      secret: SECRET,
      response: TOKEN,
    });
  });

  it.each([
    [['invalid-input-response']],
    [['timeout-or-duplicate']],
    [['missing-input-response']],
    // Could be provoked by a crafted token, so it must not count as an outage.
    [['bad-request']],
    [['a-code-added-later']],
    [[]],
  ])('rejects the token on %j', async (codes) => {
    const { provider } = create(() =>
      json(200, { success: false, 'error-codes': codes }),
    );
    await expect(provider.verify(TOKEN)).resolves.toBe('rejected');
  });

  it('rejects the token when an answer has no error codes', async () => {
    const { provider } = create(() => json(400, { success: false }));
    await expect(provider.verify(TOKEN)).resolves.toBe('rejected');
  });

  it.each([
    ['a refused key', () => json(400, failure('invalid-input-secret'))],
    ['a Cloudflare error', () => json(200, failure('internal-error'))],
    ['a 5xx', () => json(503, { success: true })],
    ['an answer that is not JSON', () => new Response('<html>')],
    ['an answer without a verdict', () => json(200, {})],
    ['a JSON null', () => json(200, null)],
    [
      'a network error',
      () => {
        throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }),
        });
      },
    ],
    [
      'a timeout',
      () => {
        throw new DOMException('timed out', 'TimeoutError');
      },
    ],
  ])('throws without a secret or a token on %s', async (_name, answer) => {
    const { provider } = create(answer);
    const error = await provider.verify(TOKEN).then(
      () => undefined,
      (e: unknown) => e as Error,
    );
    expect(error).toBeInstanceOf(Error);
    expect(error!.message).toMatch(/^Turnstile /);
    expect(error!.message).not.toContain(SECRET);
    expect(error!.message).not.toContain(TOKEN);
  });
});

function failure(code: string) {
  return { success: false, 'error-codes': [code] };
}
