import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  type DocHit,
  type DocSummary,
  canRead,
  readableDocs,
  searchDocs as search,
  summarize,
} from '#/docs/library';
import { MAX_BODY, MAX_COMMENT } from '#/docs/limits';
import { authMiddleware } from './auth-middleware';
import { getLibrary } from './docs';
import { editingDeps, getDocsRepository } from './docs-editing';
import {
  type DocDraft,
  type DocEditFailure,
  canEditDocs,
  loadDraft,
  proposeEdit,
} from './docs-editing/editing';
import type { Proposal } from './docs-editing/repository';
import { currentUser } from './docs-reader';

export type { DocDraft, DocEditError } from './docs-editing/editing';
export type { Proposal } from './docs-editing/repository';

export interface DocPage extends DocSummary {
  /** Markdown without the frontmatter. */
  body: string;
  /** Editing is on and the user may propose changes. */
  canEdit: boolean;
}

const docPath = z.string().min(1).max(300);

/** Every document the user may read, without the text. */
export const listDocs = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<DocSummary[]> => {
    const { role } = await currentUser(context.api);
    return readableDocs(getLibrary().docs, role).map(summarize);
  });

/** One document, or null when it does not exist or the role may not read it (the same answer, so nothing leaks). */
export const getDoc = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ path: docPath }))
  .handler(async ({ context, data: { path } }): Promise<DocPage | null> => {
    const user = await currentUser(context.api);
    const doc = getLibrary().byPath.get(path);
    if (!doc || !canRead(user.role, doc)) return null;
    return {
      ...summarize(doc),
      body: doc.body,
      canEdit: canEditDocs(user, getDocsRepository()),
    };
  });

/** Search in the title and text of the documents the user may read. */
export const searchDocs = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ q: z.string().trim().min(1).max(100) }))
  .handler(async ({ context, data: { q } }): Promise<DocHit[]> => {
    const { role } = await currentUser(context.api);
    return search(readableDocs(getLibrary().docs, role), q);
  });

/** The current text of a document on the base branch, to edit. */
export const getDocDraft = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ path: docPath }))
  .handler(
    async ({
      context,
      data: { path },
    }): Promise<{ ok: true; draft: DocDraft } | DocEditFailure> =>
      loadDraft(editingDeps(), await currentUser(context.api), path),
  );

/** Opens a pull request with the new text. Repeating the call gives the same pull request. */
export const proposeDocEdit = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      path: docPath,
      body: z.string().max(MAX_BODY).regex(/\S/),
      blobId: z.string().regex(/^[0-9a-f]{40,64}$/),
      comment: z.string().max(MAX_COMMENT),
    }),
  )
  .handler(
    async ({
      context,
      data,
    }): Promise<{ ok: true; proposal: Proposal } | DocEditFailure> =>
      proposeEdit(editingDeps(), await currentUser(context.api), data),
  );
