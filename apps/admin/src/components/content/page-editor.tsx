import { type ReactNode, useMemo, useState } from 'react';
import { isRedirect, useBlocker, useRouter } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { photoFileProblem } from '#/catalog/photo-files';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import {
  copyContent,
  emptyContent,
  LIMITS,
  type PageContent,
  saveProblem,
  type SaveProblem,
} from '#/content/blocks';
import {
  added,
  edited,
  type EditorState,
  isUnsaved,
  MAIN,
  openPage,
  restated,
  stored,
  unsavedTabs,
  withMedia,
} from '#/content/editor';
import { LIST_ROUTE } from '#/content/kinds';
import { type ArticleLinks, linksOf, sameLinks } from '#/content/links';
import { nativeName } from '#/i18n/native-name';
import {
  cancelContentSchedule,
  type ContentLanguages,
  type ContentMedia,
  type ContentPage,
  deleteContentPage,
  deleteContentPhoto,
  deleteContentVersion,
  previewContentPage,
  publishContentPage,
  saveContentDraft,
  unpublishContentPage,
  updateContentPage,
  uploadContentPhoto,
} from '#/server/content.functions';
import type { ContentTopic } from '#/server/content-topics.functions';
import type { ApiError, Failure, PageProblem } from '#/server/failure';
import type { CategoryTree } from '#/server/taxonomies.functions';
import { AddressCard } from './address-card';
import { BlockList, blockAnchor } from './block-list';
import { OptionalTextField, TextField } from './fields';
import { FooterCard } from './footer-card';
import { LinksCard } from './links-card';
import { PageProblems } from './page-problems';
import { PagePhotosContext, PhotoField } from './photo-field';
import { PublishCard } from './publish-card';

type EditorError = ApiError | SaveProblem | 'signedOut' | 'unavailable';
type Notice = 'saved' | 'published' | 'scheduled' | 'unpublished' | 'cancelled';

/** What a confirmation is asked for. */
type Question =
  | { kind: 'reload' | 'unpublish' | 'deletePage' }
  | { kind: 'deleteVersion'; tab: string }
  | { kind: 'deletePhoto'; photo: ContentMedia };

interface Props {
  /** The page as it was when it was opened; later changes of this prop are ignored on purpose. */
  initial: ContentPage;
  languages: ContentLanguages;
  trees: readonly CategoryTree[];
  /** Rubrics and tags; only an article needs them. */
  topics: readonly ContentTopic[];
  /** Opens the page again as the API has it now. */
  onReload: () => Promise<unknown>;
}

/** Writes a page or an article: its versions, blocks and photos, and publishes it (CNT-02). */
export function PageEditor({
  initial,
  languages,
  trees,
  topics,
  onReload,
}: Props) {
  const t = useTranslations('content.editor');
  const errors = useTranslations('errors');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [state, setState] = useState<EditorState>(() => openPage(initial));
  const [links, setLinks] = useState<ArticleLinks | null>(() =>
    linksOf(initial),
  );
  const [tab, setTab] = useState(MAIN);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<EditorError | null>(null);
  const [problems, setProblems] = useState<PageProblem[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);

  const { page, versions } = state;
  const { id } = page;
  const content = versions[tab] ?? versions[MAIN]!;
  const unsaved = unsavedTabs(state);
  const linksChanged = !sameLinks(links, linksOf(page));
  const dirty = unsaved.length > 0 || linksChanged;
  const blocker = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  const languageName = (of: string) =>
    nativeName(of === MAIN ? languages.main : of);
  const absent = languages.others.filter((locale) => !(locale in versions));

  // Server functions are called directly here, without `useServerFn`: it would
  // follow the redirect of an expired session to /login, away from the
  // unsaved text. Everything is disabled while one runs, so `state` of this
  // render is the current one.
  async function run(work: () => Promise<void>): Promise<void> {
    setPending(true);
    setError(null);
    setProblems([]);
    setNotice(null);
    try {
      await work();
    } catch (reason) {
      setError(isRedirect(reason) ? 'signedOut' : 'unavailable');
    } finally {
      setPending(false);
    }
  }

  function refuse({ error: reason, problems: places }: Failure) {
    setError(reason);
    setProblems(places ?? []);
  }

  async function changed(next: EditorState, done?: Notice) {
    setState(next);
    if (done) setNotice(done);
    await queryClient.invalidateQueries({ queryKey: ['content', 'list'] });
  }

  /** Saves the links and every unsaved version; null when something was refused. */
  async function save(): Promise<EditorState | null> {
    let current = state;
    if (links && linksChanged) {
      const result = await answer(
        updateContentPage({ data: { id, ...links } }),
      );
      if (!result.ok) {
        refuse(result);
        return null;
      }
      current = restated(current, result.page);
      setLinks(linksOf(result.page));
      await changed(current);
    }
    for (const next of unsavedTabs(state)) {
      const version = current.versions[next]!;
      const problem = saveProblem(version);
      if (problem) {
        setTab(next);
        setError(problem);
        return null;
      }
      const result = await answer(
        saveContentDraft({
          data: {
            id,
            locale: next === MAIN ? null : next,
            version: current.page.draftVersion,
            content: version,
          },
        }),
      );
      if (!result.ok) {
        setTab(next);
        refuse(result);
        return null;
      }
      current = stored(current, next, result.page);
      await changed(current);
    }
    return current;
  }

  const onSave = () =>
    run(async () => {
      if (await save()) setNotice('saved');
    });

  const onPublish = (publishAt?: string) =>
    run(async () => {
      const current = await save();
      if (!current) return;
      const result = await answer(
        publishContentPage({
          data: { id, version: current.page.draftVersion, publishAt },
        }),
      );
      if (result.ok) {
        await changed(
          restated(current, result.page),
          publishAt ? 'scheduled' : 'published',
        );
      } else refuse(result);
    });

  function onPreview() {
    // Opened at once: a browser blocks a tab that opens after an answer.
    const preview = window.open('', '_blank');
    if (preview) preview.opener = null;
    void run(async () => {
      let url: string | null = null;
      try {
        if (!(await save())) return;
        const locale = tab === MAIN ? languages.main : tab;
        const result = await answer(
          previewContentPage({ data: { id, locale } }),
        );
        if (result.ok) url = result.url;
        else refuse(result);
      } finally {
        if (url && preview) preview.location.href = url;
        else preview?.close();
      }
    });
  }

  /** A call that changes the state of the page and not its draft. */
  const restate = (
    call: Promise<{ ok: true; page: ContentPage } | Failure>,
    done?: Notice,
  ) =>
    run(async () => {
      const result = await answer(call);
      if (result.ok) await changed(restated(state, result.page), done);
      else refuse(result);
    });

  const upload = async (file: File): Promise<ContentMedia | null> => {
    let photo: ContentMedia | null = null;
    await run(async () => {
      const problem = photoFileProblem(file);
      if (problem) return setError(problem);
      const body = new FormData();
      body.set('id', id);
      body.set('file', file, file.name);
      const result = await answer(uploadContentPhoto({ data: body }));
      if (!result.ok) return refuse(result);
      photo = result.media;
      setState((now) => withMedia(now, (media) => [...media, result.media]));
    });
    return photo;
  };

  function onConfirm({ kind, ...what }: Question) {
    void run(async () => {
      switch (kind) {
        case 'reload':
          await onReload();
          break;
        case 'unpublish': {
          const result = await answer(unpublishContentPage({ data: { id } }));
          if (result.ok) {
            await changed(restated(state, result.page), 'unpublished');
          } else refuse(result);
          break;
        }
        case 'deletePage': {
          const result = await answer(deleteContentPage({ data: { id } }));
          if (!result.ok) return refuse(result);
          await queryClient.invalidateQueries({
            queryKey: ['content', 'list'],
          });
          await router.navigate({
            to: LIST_ROUTE[page.kind],
            ignoreBlocker: true,
          });
          break;
        }
        case 'deleteVersion': {
          const { tab: locale } = what as { tab: string };
          setTab(MAIN);
          if (!(locale in page.draft.translations)) {
            // Never saved: there is nothing to delete at the API.
            const { [locale]: _, ...rest } = versions;
            setState({ page, versions: rest });
            break;
          }
          const result = await answer(
            deleteContentVersion({
              data: { id, locale, version: page.draftVersion },
            }),
          );
          if (result.ok) await changed(stored(state, locale, result.page));
          else refuse(result);
          break;
        }
        case 'deletePhoto': {
          const { photo } = what as { photo: ContentMedia };
          const result = await answer(
            deleteContentPhoto({ data: { id, mediaId: photo.id } }),
          );
          if (!result.ok) return refuse(result);
          setState(
            withMedia(state, (media) =>
              media.filter((other) => other.id !== photo.id),
            ),
          );
        }
      }
    }).then(() => setQuestion(null));
  }

  const photos = useMemo(
    () => ({ media: page.media, upload }),
    // `upload` uses only the id of the page and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page.media],
  );
  const change = (next: (content: PageContent) => PageContent) => {
    setNotice(null);
    setState((now) => edited(now, tab, next));
  };

  function addLanguage(locale: string, from: PageContent | null) {
    setState(
      added(
        state,
        locale,
        from ? copyContent(from, () => crypto.randomUUID()) : emptyContent(),
      ),
    );
    setTab(locale);
  }

  function goTo({ locale, blockId }: PageProblem) {
    setTab(locale ?? MAIN);
    // After the tab is drawn.
    requestAnimationFrame(() =>
      document
        .getElementById(blockId ? blockAnchor(blockId) : 'page-texts')
        ?.scrollIntoView({ block: 'start' }),
    );
  }

  return (
    <PagePhotosContext value={photos}>
      <div className="flex flex-col gap-4">
        <div className="bg-background sticky top-0 z-10 flex flex-col gap-2 border-b py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={pending || !dirty} onClick={() => void onSave()}>
              {t('save')}
            </Button>
            <Button variant="outline" disabled={pending} onClick={onPreview}>
              {t('preview')}
            </Button>
            <span role="status" className="text-muted-foreground text-sm">
              {pending
                ? t('working')
                : notice
                  ? t(`notices.${notice}`)
                  : dirty
                    ? t('unsaved')
                    : ''}
            </span>
          </div>
          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>
                <p>
                  {error === 'signedOut' ||
                  error === 'unavailable' ||
                  error === 'badLink' ||
                  error === 'tooLong'
                    ? t(`errors.${error}`)
                    : errors(error)}
                </p>
                {error === 'draftChanged' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setQuestion({ kind: 'reload' })}
                  >
                    {t('reload')}
                  </Button>
                )}
                <PageProblems
                  problems={problems}
                  versions={versions}
                  languageName={(locale) => languageName(locale ?? MAIN)}
                  onOpen={goTo}
                />
              </AlertDescription>
            </Alert>
          )}
        </div>

        <fieldset
          disabled={pending}
          className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
        >
          <div className="flex min-w-0 flex-col gap-4">
            <div
              role="group"
              aria-label={t('languages')}
              className="flex flex-wrap items-center gap-2"
            >
              {Object.keys(versions).map((locale) => (
                <Button
                  key={locale}
                  variant={locale === tab ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={locale === tab}
                  onClick={() => setTab(locale)}
                >
                  {languageName(locale)}
                  {isUnsaved(state, locale) && (
                    <span aria-label={t('unsaved')}>•</span>
                  )}
                </Button>
              ))}
              {absent.map((locale) => (
                <span key={locale} className="flex gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => addLanguage(locale, versions[MAIN]!)}
                  >
                    {t('copyLanguage', { language: nativeName(locale) })}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => addLanguage(locale, null)}
                  >
                    {t('emptyLanguage', { language: nativeName(locale) })}
                  </Button>
                </span>
              ))}
              {tab !== MAIN && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setQuestion({ kind: 'deleteVersion', tab })}
                >
                  {t('deleteLanguage', { language: languageName(tab) })}
                </Button>
              )}
            </div>

            <Section
              id="page-texts"
              title={t('texts.title')}
              description={t('texts.description')}
            >
              <TextField
                label={t('texts.heading')}
                value={content.title}
                max={LIMITS.title}
                onChange={(title) => change((now) => ({ ...now, title }))}
              />
              {page.kind !== 'page' && (
                <>
                  <OptionalTextField
                    label={t('texts.summary')}
                    hint={t('texts.summaryHint')}
                    value={content.summary ?? null}
                    max={LIMITS.summary}
                    rows={3}
                    onChange={(summary) =>
                      change((now) => ({ ...now, summary }))
                    }
                  />
                  <PhotoField
                    label={t(
                      page.kind === 'news'
                        ? 'texts.coverOptional'
                        : 'texts.cover',
                    )}
                    mediaId={content.coverId ?? null}
                    onChange={(coverId) =>
                      change((now) => ({ ...now, coverId }))
                    }
                  />
                </>
              )}
              <OptionalTextField
                label={t('texts.seoTitle')}
                hint={t('texts.seoTitleHint')}
                value={content.seoTitle}
                max={LIMITS.title}
                onChange={(seoTitle) => change((now) => ({ ...now, seoTitle }))}
              />
              <OptionalTextField
                label={t('texts.seoDescription')}
                hint={t('texts.seoDescriptionHint')}
                value={content.seoDescription}
                max={LIMITS.seoDescription}
                rows={2}
                onChange={(seoDescription) =>
                  change((now) => ({ ...now, seoDescription }))
                }
              />
            </Section>

            <BlockList
              // Another language is another list.
              key={tab}
              blocks={content.blocks}
              trees={trees}
              onChange={(next) =>
                change((now) => ({ ...now, blocks: next(now.blocks) }))
              }
            />
          </div>

          <div className="flex flex-col gap-4">
            <PublishCard
              page={page}
              dirty={dirty}
              onPublish={(at) => void onPublish(at)}
              onCancelSchedule={() =>
                void restate(
                  cancelContentSchedule({ data: { id } }),
                  'cancelled',
                )
              }
              onUnpublish={() => setQuestion({ kind: 'unpublish' })}
              onDelete={() => setQuestion({ kind: 'deletePage' })}
            />
            <AddressCard
              slug={page.slug}
              locked={page.slugLocked}
              onSave={(slug) =>
                void restate(updateContentPage({ data: { id, slug } }), 'saved')
              }
            />
            {links && (
              <LinksCard
                links={links}
                topics={topics}
                trees={trees}
                products={page.links?.products ?? []}
                onChange={(next) => {
                  setNotice(null);
                  setLinks(next);
                }}
              />
            )}
            {page.kind === 'page' && (
              <FooterCard
                position={page.footerPosition}
                onSave={(footerPosition) =>
                  void restate(
                    updateContentPage({ data: { id, footerPosition } }),
                    'saved',
                  )
                }
              />
            )}
            <Section title={t('photos.title')} description={t('photos.hint')}>
              <ul className="flex flex-wrap gap-2">
                {page.media.map((photo, index) => (
                  <li key={photo.id} className="flex flex-col gap-1">
                    <img
                      src={photo.url}
                      alt={t('photos.number', { number: index + 1 })}
                      loading="lazy"
                      className="size-20 rounded-md object-cover"
                    />
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={t('photos.delete', { number: index + 1 })}
                      onClick={() =>
                        setQuestion({ kind: 'deletePhoto', photo })
                      }
                    >
                      {t('photos.deleteShort')}
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>
          </div>
        </fieldset>
      </div>

      {question && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setQuestion(null);
          }}
          title={t(`confirm.${question.kind}.title`)}
          description={t(`confirm.${question.kind}.description`)}
          confirmLabel={t(`confirm.${question.kind}.confirm`)}
          pending={pending}
          onConfirm={() => onConfirm(question)}
        />
      )}
      <ConfirmDialog
        open={blocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
        title={t('confirm.leave.title')}
        description={t('confirm.leave.description')}
        confirmLabel={t('confirm.leave.confirm')}
        pending={false}
        onConfirm={() => blocker.proceed?.()}
      />
    </PagePhotosContext>
  );
}

/** A redirect to the sign-in page comes as a value when a server function is called directly. */
async function answer<T>(call: Promise<T>): Promise<T> {
  const result = await call;
  if (isRedirect(result)) throw result;
  return result;
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id?: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Card id={id} className="scroll-mt-32">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}
