/** Articles on one page of the blog. */
export const ARTICLES_PAGE_SIZE = 12;

/** `nextCursor` of the API's list of articles. */
export const ARTICLE_CURSOR =
  /^\d{1,14}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface BlogSearch {
  cursor?: string;
}

/** `?cursor=` of a later page; a broken one opens the first page. */
export function parseBlogSearch(raw: Record<string, unknown>): BlogSearch {
  return typeof raw.cursor === 'string' && ARTICLE_CURSOR.test(raw.cursor)
    ? { cursor: raw.cursor }
    : {};
}

/** A tag with fewer articles repeats them more than it adds: search engines skip it. */
export const INDEXED_TAG_ARTICLES = 5;
