import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  type DocHit,
  type DocSummary,
  type ReaderRole,
  canRead,
  readableDocs,
  searchDocs as search,
  summarize,
} from '#/docs/library';
import { onUnauthorized, type requestApi } from './api';
import { authMiddleware } from './auth-middleware';
import { getLibrary } from './docs';

export interface DocPage extends DocSummary {
  /** Markdown without the frontmatter. */
  body: string;
}

/**
 * The reader's role, asked from the API on every call: the API validates the
 * session, so the browser cannot claim a role it does not have.
 */
async function readerRole(
  api: ReturnType<typeof requestApi>,
): Promise<ReaderRole> {
  const { data, response } = await api.GET('/auth/me');
  if (data) return data.role;
  onUnauthorized(response);
  throw new Error(`API responded ${response.status}`);
}

/** Every document the user may read, without the text. */
export const listDocs = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<DocSummary[]> => {
    const role = await readerRole(context.api);
    return readableDocs(getLibrary().docs, role).map(summarize);
  });

/** One document, or null when it does not exist or the role may not read it (the same answer, so nothing leaks). */
export const getDoc = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ path: z.string().min(1).max(300) }))
  .handler(async ({ context, data: { path } }): Promise<DocPage | null> => {
    const role = await readerRole(context.api);
    const doc = getLibrary().byPath.get(path);
    if (!doc || !canRead(role, doc)) return null;
    return { ...summarize(doc), body: doc.body };
  });

/** Search in the title and text of the documents the user may read. */
export const searchDocs = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ q: z.string().trim().min(1).max(100) }))
  .handler(async ({ context, data: { q } }): Promise<DocHit[]> => {
    const role = await readerRole(context.api);
    return search(readableDocs(getLibrary().docs, role), q);
  });
