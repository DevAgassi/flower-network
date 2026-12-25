import { describe, expect, it } from 'vitest';
import { emptyContent } from './blocks';
import {
  added,
  edited,
  type EditorState,
  MAIN,
  openPage,
  restated,
  stored,
  unsavedTabs,
} from './editor';

type Page = EditorState['page'];

/** A page as an answer of the API: every object in it is new. */
const page = (
  draftVersion: number,
  base: string,
  translations: Record<string, string> = {},
): Page => ({
  id: 'p',
  kind: 'page',
  slug: 'delivery',
  rubricId: null,
  links: null,
  status: 'draft',
  live: null,
  scheduled: null,
  draftVersion,
  changed: true,
  footerPosition: null,
  updatedAt: '2026-12-25T10:00:00.000Z',
  slugLocked: false,
  draft: {
    base: emptyContent(base),
    translations: Object.fromEntries(
      Object.entries(translations).map(([tab, title]) => [
        tab,
        emptyContent(title),
      ]),
    ),
  },
  media: [],
});
const retitle = (state: EditorState, tab: string, title: string) =>
  edited(state, tab, (content) => ({ ...content, title }));
const titles = ({ versions }: EditorState) =>
  Object.fromEntries(
    Object.entries(versions).map(([tab, { title }]) => [tab, title]),
  );

describe('editor of a page', () => {
  it('knows which versions are not saved', () => {
    const opened = openPage(page(1, 'Main', { en: 'English' }));
    expect(unsavedTabs(opened)).toEqual([]);
    expect(unsavedTabs(retitle(opened, 'en', 'New'))).toEqual(['en']);
    expect(unsavedTabs(added(opened, 'de', emptyContent()))).toEqual(['de']);
  });

  it('keeps the unsaved text of other languages when one is saved', () => {
    let state = openPage(page(1, 'Main', { en: 'English', de: 'Deutsch' }));
    state = retitle(retitle(state, MAIN, 'Main 2'), 'en', 'English 2');
    state = stored(
      state,
      MAIN,
      page(2, 'Main 2', { en: 'English', de: 'Deutsch' }),
    );
    expect(titles(state)).toEqual({
      [MAIN]: 'Main 2',
      en: 'English 2',
      de: 'Deutsch',
    });
    expect(unsavedTabs(state)).toEqual(['en']);
    expect(state.page.draftVersion).toBe(2);
  });

  it('drops a deleted language', () => {
    const state = openPage(page(1, 'Main', { en: 'English' }));
    expect(titles(stored(state, 'en', page(2, 'Main')))).toEqual({
      [MAIN]: 'Main',
    });
  });

  it('never takes the version of a draft it does not show', () => {
    const state = openPage(page(1, 'Mine'));
    const answer: Page = { ...page(5, 'Theirs'), status: 'published' };
    const next = restated(state, answer);
    expect(next.page).toMatchObject({ status: 'published', draftVersion: 1 });
    expect(titles(next)).toEqual({ [MAIN]: 'Mine' });
    expect(unsavedTabs(next)).toEqual([]);
  });
});
