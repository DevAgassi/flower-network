/**
 * Cursor of the public list of articles (CNT-04): when the last one first
 * became live, in milliseconds, and its id for those of the same moment. It
 * holds the place in the list also when that article is taken down.
 */
export const ARTICLE_CURSOR =
  /^\d{1,14}_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const articleCursor = (publishedAt: Date, id: string): string =>
  `${publishedAt.getTime()}_${id}`;

/** Reads a cursor that matches `ARTICLE_CURSOR`. */
export function parseArticleCursor(cursor: string): {
  publishedAt: Date;
  id: string;
} {
  const [ms, id] = cursor.split('_');
  return { publishedAt: new Date(Number(ms)), id };
}
