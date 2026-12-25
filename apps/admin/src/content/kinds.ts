import type { ContentKind } from './blocks';

// Where each kind of content lives: its screens here, its address on the site.

export const LIST_ROUTE = {
  page: '/pages',
  article: '/articles',
  news: '/news',
} as const satisfies Record<ContentKind, string>;

export const EDIT_ROUTE = {
  page: '/pages/$id',
  article: '/articles/$id',
  news: '/news/$id',
} as const satisfies Record<ContentKind, string>;

export const ADDRESS_PREFIX = {
  page: '/',
  article: '/blog/',
  news: '/news/',
} as const satisfies Record<ContentKind, string>;
