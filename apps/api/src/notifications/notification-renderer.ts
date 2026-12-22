import { Injectable } from '@nestjs/common';
import { createTranslator } from 'use-intl/core';
import { AppConfigService } from '../config/app-config.module.js';
import { SettingsService } from '../settings/settings.service.js';
import en from './messages/en.json' with { type: 'json' };
import uk from './messages/uk.json' with { type: 'json' };
import {
  InvalidNotificationError,
  isHttpUrl,
  isTemplateId,
  notificationTemplates,
  type NotificationTemplate,
  parseVariables,
} from './notification-templates.js';

/** The locale of last resort: its catalog always holds every template. */
const BASE_LOCALE = 'en';

export interface RenderedMessage {
  subject: string;
  text: string;
  html: string;
  /** The text of a phone message; missing when the template has none. */
  shortText?: string;
}

/** Longest value inside a phone message (a store address); links stay whole. */
const SHORT_VALUE_MAX = 120;

type Catalog = Record<string, unknown>;

/** Catalogs of the API's own messages by locale; `en` is the base. */
export const NOTIFICATION_CATALOGS: Readonly<Record<string, Catalog>> = {
  en,
  uk,
};

/** `&`, `<`, `>`, quotes: what makes a text safe inside HTML. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeValues(
  values: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      typeof value === 'string' ? escapeHtml(value) : value,
    ]),
  );
}

/**
 * Values for a phone message, where every 67 characters cost money: long ones
 * are cut, except links.
 */
function shortValues(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      typeof value === 'string' &&
      value.length > SHORT_VALUE_MAX &&
      !isHttpUrl(value)
        ? `${value.slice(0, SHORT_VALUE_MAX - 1)}…`
        : value,
    ]),
  );
}

/** The catalog locale for a BCP 47 tag: exact, then its language (`uk-UA` -> `uk`). */
export function catalogLocale(
  tag: string | null | undefined,
  catalogs: Readonly<Record<string, Catalog>> = NOTIFICATION_CATALOGS,
): string | undefined {
  if (!tag) return undefined;
  const lower = tag.toLowerCase();
  const names = Object.keys(catalogs);
  return (
    names.find((name) => name.toLowerCase() === lower) ??
    names.find((name) => name.toLowerCase() === lower.split('-')[0])
  );
}

/**
 * Locales to try, in order, without duplicates: the requested one when a
 * catalog exists for it, then `fallback` (the network default), then `en`.
 */
export function localeCandidates(
  requested: string | null | undefined,
  fallback: () => string | null | undefined,
  catalogs: Readonly<Record<string, Catalog>> = NOTIFICATION_CATALOGS,
): string[] {
  const first = catalogLocale(requested, catalogs);
  const list = first
    ? [first]
    : [catalogLocale(fallback(), catalogs)].filter(
        (locale): locale is string => locale !== undefined,
      );
  return [...new Set([...list, BASE_LOCALE])];
}

/** The call-to-action button of a message: a label and a link. */
interface Action {
  label: string;
  url: string;
}

/** The shared HTML frame around the paragraphs of a message. */
function layout(
  subject: string,
  paragraphs: string[],
  footer: string,
  action?: Action,
): string {
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 24px;background:#b0306a;color:#fff;text-decoration:none;border-radius:6px;font-weight:bold">${escapeHtml(action.label)}</a></p>`
    : '';
  const body = paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;line-height:1.5">${p.replaceAll('\n', '<br>')}</p>`,
    )
    .join('');
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(subject)}</title></head>`,
    '<body style="margin:0;padding:24px;background:#f6f4f1;font-family:Arial,Helvetica,sans-serif;color:#222">',
    '<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:8px;padding:32px">',
    `<h1 style="margin:0 0 24px;font-size:20px">${escapeHtml(subject)}</h1>`,
    body,
    button,
    `<p style="margin:24px 0 0;font-size:12px;color:#777">${escapeHtml(footer)}</p>`,
    '</div></body></html>',
  ].join('');
}

/**
 * Renders a template into subject, plain text and HTML. Pure: `candidates`
 * are the locales to try in order; the first whose catalog has the template
 * wins. Variables are validated; the template's `display` turns them into
 * what the message sees (formatted in the catalog's locale). In the HTML
 * every string value is escaped, the text part keeps them as they are. A
 * template with an `action` gets a button (HTML) or `label: url` (text). A
 * `phone` template also gets its short text, on one line.
 */
export function renderNotification(
  template: string,
  variables: unknown,
  candidates: readonly string[],
  catalogs: Readonly<Record<string, Catalog>> = NOTIFICATION_CATALOGS,
): RenderedMessage {
  const raw = parseVariables(template, variables);
  const definition: NotificationTemplate | undefined = isTemplateId(template)
    ? notificationTemplates[template]
    : undefined;
  const actionName = definition?.action;
  for (const locale of candidates) {
    const messages = catalogs[locale];
    if (!messages) continue;
    const values = definition?.display?.(raw, locale, messages) ?? raw;
    const t = createTranslator({
      locale,
      messages,
      onError: (error) => {
        throw error;
      },
    });
    // The typed keys come from the web catalogs; here keys are dynamic.
    const has = (key: string): boolean =>
      (t as unknown as { has(key: string): boolean }).has(key);
    const format = (key: string, v: Record<string, unknown>): string =>
      (
        t as unknown as (key: string, values: Record<string, unknown>) => string
      )(key, v);
    if (!has(`${template}.subject`) || !has(`${template}.body`)) continue;
    if (actionName && !has(`${template}.action`)) continue;
    if (definition?.phone && !has(`${template}.sms`)) continue;
    const action: Action | undefined = actionName
      ? {
          label: format(`${template}.action`, {}),
          url: String(raw[actionName]),
        }
      : undefined;
    // A header must be one line: a variable cannot inject another header.
    const subject = format(`${template}.subject`, values).replace(
      /[\r\n]+/g,
      ' ',
    );
    const text = format(`${template}.body`, values);
    const htmlBody = format(`${template}.body`, escapeValues(values));
    const footer = has('layout.footer') ? format('layout.footer', {}) : '';
    const textWithAction = action
      ? `${text}\n\n${action.label}: ${action.url}`
      : text;
    return {
      subject,
      text: footer ? `${textWithAction}\n\n--\n${footer}` : textWithAction,
      html: layout(subject, htmlBody.split(/\n{2,}/), footer, action),
      ...(definition?.phone && {
        // `\s` also covers the no-break spaces that `Intl` puts into amounts.
        shortText: format(`${template}.sms`, shortValues(values))
          .replace(/\s+/g, ' ')
          .trim(),
      }),
    };
  }
  throw new InvalidNotificationError(
    `No message text for template "${template}"`,
  );
}

/** Renders at send time, falling back to the network default locale, then English. */
@Injectable()
export class NotificationRenderer {
  constructor(
    private readonly settings: SettingsService,
    private readonly config: AppConfigService,
  ) {}

  async render(
    template: string,
    variables: unknown,
    locale: string,
  ): Promise<RenderedMessage> {
    let fallback: string | null | undefined;
    // The network default is read only when the requested locale has no catalog.
    if (!catalogLocale(locale)) {
      fallback =
        (await this.settings.get()).defaultLocale ??
        this.config.get('DEFAULT_LOCALE', { infer: true });
    }
    return renderNotification(
      template,
      variables,
      localeCandidates(locale, () => fallback),
    );
  }
}
