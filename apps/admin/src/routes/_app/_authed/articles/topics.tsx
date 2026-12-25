import { useState } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import {
  TopicDialog,
  type TopicTarget,
} from '#/components/content/topic-dialog';
import { Button } from '#/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { nativeName } from '#/i18n/native-name';
import { getContentLanguages } from '#/server/content.functions';
import {
  type ContentTopic,
  deleteContentTopic,
  listContentTopics,
} from '#/server/content-topics.functions';
import type { ApiError } from '#/server/failure';

export const Route = createFileRoute('/_app/_authed/articles/topics')({
  loader: () => getContentLanguages(),
  component: Topics,
});

const KINDS = ['rubric', 'tag'] as const;

/** Rubrics and tags of the blog (CNT-04). */
function Topics() {
  const t = useTranslations('content.topics');
  const common = useTranslations('common');
  const { others } = Route.useLoaderData();
  const queryClient = useQueryClient();
  const remove = useServerFn(deleteContentTopic);
  const list = useServerFn(listContentTopics);
  const topics = useQuery({
    queryKey: ['content', 'topics'],
    queryFn: () => list(),
  });
  const [target, setTarget] = useState<TopicTarget | null>(null);
  const [leaving, setLeaving] = useState<ContentTopic | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const reload = () =>
    queryClient.invalidateQueries({ queryKey: ['content', 'topics'] });

  async function onDelete({ id }: ContentTopic) {
    setPending(true);
    setError(null);
    try {
      const result = await remove({ data: { id } });
      if (!result.ok) return setError(result.error);
      await reload();
      setLeaving(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Button asChild variant="link" className="self-start px-0">
        <Link to="/articles">{common('back')}</Link>
      </Button>
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {topics.isError && (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void topics.refetch()}>
            {common('retry')}
          </Button>
        </div>
      )}
      {topics.data &&
        KINDS.map((kind) => {
          const items = topics.data.filter((topic) => topic.kind === kind);
          return (
            <section key={kind} className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold">
                    {t(`${kind}.title`)}
                  </h2>
                  <p className="text-muted-foreground text-sm">
                    {t(`${kind}.hint`)}
                  </p>
                </div>
                <Button onClick={() => setTarget({ kind })}>
                  {t(`${kind}.add`)}
                </Button>
              </div>
              {items.length === 0 ? (
                <p className="text-muted-foreground">{t(`${kind}.empty`)}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{common('name')}</TableHead>
                      <TableHead>{t('address')}</TableHead>
                      <TableHead>{t('languages')}</TableHead>
                      <TableHead>{t('position')}</TableHead>
                      <TableHead>
                        <span className="sr-only">{t('actions')}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((topic) => (
                      <TableRow key={topic.id}>
                        <TableCell className="font-medium">
                          {topic.name}
                        </TableCell>
                        <TableCell>
                          /blog/{kind}/{topic.slug}
                        </TableCell>
                        <TableCell>
                          {Object.keys(topic.translations)
                            .map(nativeName)
                            .join(', ') || '—'}
                        </TableCell>
                        <TableCell>{topic.position}</TableCell>
                        <TableCell className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={t('editNamed', { name: topic.name })}
                            onClick={() => setTarget({ kind, topic })}
                          >
                            {common('edit')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t('deleteNamed', { name: topic.name })}
                            onClick={() => {
                              setError(null);
                              setLeaving(topic);
                            }}
                          >
                            {common('delete')}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
          );
        })}
      <TopicDialog
        target={target}
        locales={others}
        onClose={() => setTarget(null)}
        onSaved={reload}
      />
      {leaving && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setLeaving(null);
          }}
          title={t(`${leaving.kind}.delete`)}
          description={t(`${leaving.kind}.deleteHint`, { name: leaving.name })}
          confirmLabel={common('delete')}
          pending={pending}
          error={error}
          onConfirm={() => void onDelete(leaving)}
        />
      )}
    </div>
  );
}
