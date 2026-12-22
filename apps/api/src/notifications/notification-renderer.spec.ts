import {
  catalogLocale,
  escapeHtml,
  localeCandidates,
  renderNotification,
} from './notification-renderer.js';
import { InvalidNotificationError } from './notification-templates.js';

const catalogs = {
  en: {
    layout: { footer: 'Automatic message.' },
    staff: {
      test: {
        subject: 'Hello {name}',
        body: 'Hi, {name}!\n\nSecond paragraph.',
        sms: 'Hi,\n  test\u00a0message ',
      },
    },
  },
  uk: {
    staff: {
      test: { subject: 'Вітаю {name}', body: 'Привіт, {name}!', sms: 'Тест' },
    },
  },
  de: { layout: { footer: 'Automatisch.' } },
};

const render = (
  variables: unknown,
  candidates: string[] = ['en'],
  c: Record<string, Record<string, unknown>> = catalogs,
) => renderNotification('staff.test', variables, candidates, c);

describe('renderNotification', () => {
  it('renders subject, text and html', () => {
    const message = render({ name: 'Olena' });
    expect(message.subject).toBe('Hello Olena');
    expect(message.text).toBe(
      'Hi, Olena!\n\nSecond paragraph.\n\n--\nAutomatic message.',
    );
    expect(message.html).toContain('<h1');
    expect(message.html).toContain('Hello Olena');
    expect(message.html.match(/<p /g)).toHaveLength(3);
    expect(message.html).toContain('Automatic message.');
  });

  it('escapes every variable in the html and keeps the text as is', () => {
    const name = '<script>alert("x")</script> & \'q\'';
    const message = render({ name });
    expect(message.html).not.toContain('<script>');
    expect(message.html).toContain(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;',
    );
    expect(message.text).toContain(name);
    expect(message.subject).toBe(`Hello ${name}`);
  });

  it('keeps the subject on one line', () => {
    const message = render({ name: 'A\r\nBcc: x@example.com\n\nB' });
    expect(message.subject).toBe('Hello A Bcc: x@example.com B');
    expect(message.subject).not.toMatch(/[\r\n]/);
  });

  it('puts the phone text on one line with plain spaces', () => {
    expect(render({ name: 'A' }).shortText).toBe('Hi, test message');
  });

  it('skips a locale without the phone text of a phone template', () => {
    const { sms: _sms, ...withoutSms } = catalogs.uk.staff.test;
    const message = render({ name: 'A' }, ['uk', 'en'], {
      ...catalogs,
      uk: { staff: { test: withoutSms } },
    });
    expect(message.subject).toBe('Hello A');
  });

  it('escapes the subject in the html title and heading', () => {
    expect(render({ name: '<b>' }).html).not.toContain('<b>');
  });

  it('uses the first locale whose catalog has the template', () => {
    expect(render({ name: 'A' }, ['de', 'uk', 'en']).subject).toBe('Вітаю A');
    expect(render({ name: 'A' }, ['uk', 'en']).subject).toBe('Вітаю A');
  });

  it('rejects an unknown template and invalid variables', () => {
    expect(() => renderNotification('nope', {}, ['en'], catalogs)).toThrow(
      InvalidNotificationError,
    );
    expect(() => render({})).toThrow(InvalidNotificationError);
    expect(() => render({ name: 'A', extra: 1 })).toThrow(
      InvalidNotificationError,
    );
    expect(() => render({ name: 42 })).toThrow(InvalidNotificationError);
  });

  it('throws when no candidate has the text', () => {
    expect(() => render({ name: 'A' }, ['de'])).toThrow(/No message text/);
  });
});

describe('locale fallback', () => {
  it('matches a tag by language', () => {
    expect(catalogLocale('uk-UA')).toBe('uk');
    expect(catalogLocale('UK')).toBe('uk');
    expect(catalogLocale('pl')).toBeUndefined();
    expect(catalogLocale(null)).toBeUndefined();
  });

  it('prefers the requested locale, then the network default, then en', () => {
    expect(localeCandidates('uk', () => 'en')).toEqual(['uk', 'en']);
    expect(localeCandidates('pl', () => 'uk')).toEqual(['uk', 'en']);
    expect(localeCandidates('pl', () => 'de')).toEqual(['en']);
    expect(localeCandidates('', () => null)).toEqual(['en']);
  });

  it('does not ask for the default when the requested locale is known', () => {
    const fallback = vi.fn(() => 'uk');
    localeCandidates('en', fallback);
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe('escapeHtml', () => {
  it('escapes the five special characters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});
