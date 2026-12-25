import type { ApiSchemas } from '@flower/api-client';
import type { PageContent } from './blocks';

// The state of the page editor (CNT-02): the page as the API last answered,
// and every version as it is on the screen. Pure.

type ContentPage = ApiSchemas['ContentPage'];

/** The default version among the tabs of languages; no language tag is empty. */
export const MAIN = '';

export interface EditorState {
  page: ContentPage;
  /** Versions on the screen by language, `MAIN` for the default one. */
  versions: Readonly<Record<string, PageContent>>;
}

/** The version the API has; undefined for a language that was not saved yet. */
const storedOf = ({ draft }: ContentPage, tab: string) =>
  tab === MAIN ? draft.base : draft.translations[tab];

const storedTabs = ({ draft }: ContentPage) => [
  MAIN,
  ...Object.keys(draft.translations),
];

export function openPage(page: ContentPage): EditorState {
  return {
    page,
    versions: Object.fromEntries(
      storedTabs(page).map((tab) => [tab, storedOf(page, tab)!]),
    ),
  };
}

/** Whether a version on the screen is not saved. */
export const isUnsaved = ({ page, versions }: EditorState, tab: string) =>
  tab in versions && versions[tab] !== storedOf(page, tab);

export const unsavedTabs = (state: EditorState) =>
  Object.keys(state.versions).filter((tab) => isUnsaved(state, tab));

export function edited(
  state: EditorState,
  tab: string,
  change: (content: PageContent) => PageContent,
): EditorState {
  const { [tab]: content } = state.versions;
  if (!content) return state;
  return { ...state, versions: { ...state.versions, [tab]: change(content) } };
}

/** Adds a language; it is unsaved until the first save. */
export const added = (
  state: EditorState,
  tab: string,
  content: PageContent,
): EditorState => ({
  ...state,
  versions: { ...state.versions, [tab]: content },
});

/**
 * After the version of `tab` was saved or deleted: that one comes from the
 * answer, and so does every other that had no changes; the rest keep what is
 * on the screen.
 */
export function stored(
  state: EditorState,
  tab: string,
  page: ContentPage,
): EditorState {
  const kept = unsavedTabs(state).filter((other) => other !== tab);
  return {
    page,
    versions: {
      ...openPage(page).versions,
      ...Object.fromEntries(
        kept.map((other) => [other, state.versions[other]!]),
      ),
    },
  };
}

/**
 * After a call that names no version of the draft (unpublish, a new address):
 * its answer may already carry the draft of someone else. Only the state of
 * the page is taken, and the version on the screen stays the one it was made
 * from, so the next save is refused instead of overwriting theirs.
 */
export function restated(state: EditorState, page: ContentPage): EditorState {
  const { draft, draftVersion } = state.page;
  return { ...state, page: { ...page, draft, draftVersion } };
}

export const withMedia = (
  state: EditorState,
  change: (media: ContentPage['media']) => ContentPage['media'],
): EditorState => ({
  ...state,
  page: { ...state.page, media: change(state.page.media) },
});
