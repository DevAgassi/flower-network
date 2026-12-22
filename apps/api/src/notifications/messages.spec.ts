import { checkCatalog } from '@flower/i18n/catalog';
import { NOTIFICATION_CATALOGS } from './notification-renderer.js';
import {
  type NotificationTemplateId,
  notificationTemplates,
  phoneTiming,
} from './notification-templates.js';

const { en, ...translations } = NOTIFICATION_CATALOGS;

describe('notification catalogs', () => {
  it('en is valid ICU', () => {
    expect(checkCatalog(en!, en!)).toEqual([]);
  });

  it.each(Object.entries(translations))(
    '%s has no unknown keys and no broken placeholders',
    (_locale, catalog) => {
      expect(checkCatalog(en!, catalog)).toEqual([]);
    },
  );

  it('en holds a subject and a body for every template', () => {
    for (const id of Object.keys(notificationTemplates)) {
      const node = id
        .split('.')
        .reduce<unknown>(
          (acc, key) => (acc as Record<string, unknown> | undefined)?.[key],
          en,
        ) as Record<string, unknown> | undefined;
      expect(typeof node?.subject, id).toBe('string');
      expect(typeof node?.body, id).toBe('string');
    }
  });

  it.each(Object.entries(NOTIFICATION_CATALOGS))(
    '%s holds a phone text exactly for the phone templates',
    (_locale, catalog) => {
      for (const id of Object.keys(notificationTemplates)) {
        const node = id
          .split('.')
          .reduce<unknown>(
            (acc, key) => (acc as Record<string, unknown> | undefined)?.[key],
            catalog,
          ) as Record<string, unknown> | undefined;
        expect(typeof node?.sms === 'string', id).toBe(
          phoneTiming(id as NotificationTemplateId) !== undefined,
        );
      }
    },
  );
});
