import { renderNotification } from './notification-renderer.js';
import {
  InvalidNotificationError,
  parseVariables,
} from './notification-templates.js';

const url = 'https://shop.example/uk/account/sign-in/confirm#abc';

describe('customer.sign_in_link', () => {
  it.each(['en', 'uk'])(
    'renders a button, the link and the lifetime in %s',
    (locale) => {
      const out = renderNotification(
        'customer.sign_in_link',
        { url, minutes: 15 },
        [locale],
      );
      expect(out.subject).toBeTruthy();
      expect(out.text).toContain(url);
      expect(out.text).toContain('15');
      expect(out.html).toContain(`href="${url}"`);
      expect(out.text).not.toMatch(/\{|\}/);
    },
  );

  it('accepts only an http(s) URL and a positive lifetime', () => {
    expect(
      parseVariables('customer.sign_in_link', { url, minutes: 15 }),
    ).toEqual({ url, minutes: 15 });
    for (const variables of [
      { url: 'javascript:alert(1)', minutes: 15 },
      { url: 'not a url', minutes: 15 },
      { url, minutes: 0 },
      { url, minutes: 15, extra: 1 },
    ]) {
      expect(() => parseVariables('customer.sign_in_link', variables)).toThrow(
        InvalidNotificationError,
      );
    }
  });
});
