import { createPublicKey, type KeyObject, verify } from 'node:crypto';

/** The key is asked for at most once in this time, whatever the webhooks say. */
export const KEY_REQUEST_INTERVAL_MS = 60_000;

/**
 * The public key monobank signs its webhooks with (PAY-04), loaded on first
 * use and kept in memory. monobank may change it at any time, so a signature
 * that does not match loads the key again and is checked once more.
 *
 * Anyone can post a forged webhook, so `load` runs at most once a minute and
 * concurrent checks share one request. While the last request failed, a
 * signature that cannot be confirmed throws instead of being called wrong:
 * the key may have changed, and monobank repeats a webhook it got an error
 * for.
 */
export class MonobankWebhookKey {
  private key: KeyObject | null = null;
  private loading: Promise<KeyObject> | null = null;
  private requestedAt: number | null = null;
  private lastFailed = false;

  /** `load` returns the key as the API sends it: base64 of a PEM document. */
  constructor(private readonly load: () => Promise<string>) {}

  /** Whether `signature` (DER, ECDSA over SHA-256) signs `body`. */
  async verifies(body: Buffer, signature: Buffer): Promise<boolean> {
    const known = this.key;
    if (known && matches(known, body, signature)) return true;
    const current = await this.current();
    return current !== known && matches(current, body, signature);
  }

  /** The newest key that may be had now; throws when there is none to trust. */
  private current(): Promise<KeyObject> {
    if (this.loading) return this.loading;
    if (
      this.requestedAt !== null &&
      Date.now() - this.requestedAt < KEY_REQUEST_INTERVAL_MS
    ) {
      return this.key && !this.lastFailed
        ? Promise.resolve(this.key)
        : Promise.reject(new Error('The monobank public key is not available'));
    }
    this.requestedAt = Date.now();
    this.loading = this.request().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async request(): Promise<KeyObject> {
    this.lastFailed = true;
    const pem = Buffer.from(await this.load(), 'base64').toString('utf8');
    const key = createPublicKey(pem);
    if (key.asymmetricKeyType !== 'ec') {
      throw new Error('The monobank public key is not an EC key');
    }
    this.key = key;
    this.lastFailed = false;
    return key;
  }
}

function matches(key: KeyObject, body: Buffer, signature: Buffer): boolean {
  try {
    return verify('sha256', body, key, signature);
  } catch {
    return false;
  }
}
