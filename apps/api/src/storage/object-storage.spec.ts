import type { AppConfigService } from '../config/app-config.module.js';
import { parseEnv } from '../config/env.schema.js';
import { ObjectStorage } from './object-storage.js';

function storage(publicUrl = 'http://localhost:9000/flower-media') {
  const env = parseEnv({ S3_PUBLIC_URL: publicUrl });
  const config = {
    get: (key: keyof typeof env) => env[key],
  } as unknown as AppConfigService;
  return new ObjectStorage(config);
}

describe('ObjectStorage.publicUrl', () => {
  it('joins the public base URL and the key', () => {
    expect(storage().publicUrl('media/products/p1/m1.webp')).toBe(
      'http://localhost:9000/flower-media/media/products/p1/m1.webp',
    );
  });

  it('works with a CDN base URL', () => {
    expect(
      storage('https://cdn.example.com').publicUrl('media/products/p/m.webp'),
    ).toBe('https://cdn.example.com/media/products/p/m.webp');
  });

  it('encodes each path segment but keeps the slashes', () => {
    expect(storage().publicUrl('media/products/a b/c#d?e.webp')).toBe(
      'http://localhost:9000/flower-media/media/products/a%20b/c%23d%3Fe.webp',
    );
  });

  it('refuses keys outside media/', () => {
    expect(() => storage().publicUrl('private/secret.webp')).toThrow(
      /not under media\//,
    );
    expect(() => storage().publicUrl('/media/x.webp')).toThrow();
    expect(() => storage().publicUrl('xmedia/x.webp')).toThrow();
  });
});
