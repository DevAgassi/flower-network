import { renderNotification } from './notification-renderer.js';
import {
  InvalidNotificationError,
  parseVariables,
} from './notification-templates.js';

const url = 'https://shop.example/uk/account/sign-in/confirm#abc';

describe('customer.contact_link', () => {
  it.each(['en', 'uk'])('renders the email and a short SMS in %s', (locale) => {
    const short = `https://flowers.example/uk/a#${'t'.repeat(43)}`;
    const out = renderNotification(
      'customer.contact_link',
      { url: short, minutes: 15 },
      [locale],
    );
    expect(out.html).toContain(`href="${short}"`);
    expect(out.text).toContain('15');
    expect(out.shortText).toContain(short);
    expect(out.shortText!.length).toBeLessThanOrEqual(2 * 67);
  });
});

describe('customer.contact_changed', () => {
  const cases = ['added', 'joined', 'removed'].flatMap((change) =>
    ['email', 'phone'].map((contact) => ({ change, contact })),
  );

  it.each(['en', 'uk'])(
    'says something different each time in %s',
    (locale) => {
      const texts = cases.map(({ change, contact }) => {
        const out = renderNotification(
          'customer.contact_changed',
          parseVariables('customer.contact_changed', {
            change,
            contact,
            url: 'https://shop.example/uk/account',
          }),
          [locale],
        );
        expect(out.text).not.toMatch(/[{}]/);
        // No text for a phone: this message would go around the SMS limits.
        expect(out.shortText).toBeFalsy();
        return out.text;
      });
      expect(new Set(texts).size).toBe(cases.length);
    },
  );
});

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

  it.each(['en', 'uk'])('fits two parts of an SMS in %s', (locale) => {
    const short = `https://flowers.example/uk/s#${'t'.repeat(43)}`;
    const { shortText } = renderNotification(
      'customer.sign_in_link',
      { url: short, minutes: 15 },
      [locale],
    );
    expect(shortText).toContain(short);
    // A Cyrillic message has 67 characters per part.
    expect(shortText!.length).toBeLessThanOrEqual(2 * 67);
    expect(shortText).not.toMatch(/[\r\n{}]/);
  });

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
