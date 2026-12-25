import { useState } from 'react';
import { Link, createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { ChoiceField } from '#/components/content/fields';
import { FormError } from '#/components/form-error';
import { NameSlugFields } from '#/components/name-slug-fields';
import { Button } from '#/components/ui/button';
import { LIMITS } from '#/content/blocks';
import { createContentPage } from '#/server/content.functions';
import { listContentTopics } from '#/server/content-topics.functions';
import type { ApiError } from '#/server/failure';

export const Route = createFileRoute('/_app/_authed/articles/new')({
  loader: async () => {
    const topics = await listContentTopics();
    return topics.filter(({ kind }) => kind === 'rubric');
  },
  component: NewArticle,
});

function NewArticle() {
  const t = useTranslations('content.createArticle');
  const rubrics = Route.useLoaderData();
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useServerFn(createContentPage);
  const [fields, setFields] = useState({ name: '', slug: '' });
  const [rubricId, setRubricId] = useState(rubrics[0]?.id ?? '');
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          kind: 'article',
          title: fields.name,
          slug: fields.slug,
          rubricId,
        },
      });
      if (!result.ok) return setError(result.error);
      await queryClient.invalidateQueries({ queryKey: ['content', 'list'] });
      await router.navigate({
        to: '/articles/$id',
        params: { id: result.page.id },
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      {rubrics.length === 0 ? (
        <p>
          {t('noRubrics')}{' '}
          <Link to="/articles/topics" className="underline">
            {t('addRubric')}
          </Link>
        </p>
      ) : (
        <form
          className="flex max-w-xl flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <NameSlugFields
            idPrefix="article"
            name={fields.name}
            slug={fields.slug}
            maxName={LIMITS.title}
            maxSlug={LIMITS.slug}
            autoSlug
            disabled={pending}
            onChange={setFields}
          />
          <ChoiceField
            label={t('rubric')}
            value={rubricId}
            options={rubrics.map(({ id, name }) => ({
              value: id,
              label: name,
            }))}
            onChange={setRubricId}
          />
          <FormError error={error} />
          <Button type="submit" className="self-start" disabled={pending}>
            {t('submit')}
          </Button>
        </form>
      )}
    </div>
  );
}
