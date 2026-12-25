import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { NameSlugFields } from '#/components/name-slug-fields';
import { Button } from '#/components/ui/button';
import { LIMITS } from '#/content/blocks';
import { createContentPage } from '#/server/content.functions';
import type { ApiError } from '#/server/failure';

export const Route = createFileRoute('/_app/_authed/pages/new')({
  component: NewPage,
});

function NewPage() {
  const t = useTranslations('content.create');
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useServerFn(createContentPage);
  const [fields, setFields] = useState({ name: '', slug: '' });
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: { title: fields.name, slug: fields.slug },
      });
      if (!result.ok) return setError(result.error);
      await queryClient.invalidateQueries({ queryKey: ['content', 'list'] });
      await router.navigate({
        to: '/pages/$id',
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
      <form
        className="flex max-w-xl flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <NameSlugFields
          idPrefix="page"
          name={fields.name}
          slug={fields.slug}
          maxName={LIMITS.title}
          maxSlug={LIMITS.slug}
          autoSlug
          disabled={pending}
          onChange={setFields}
        />
        {/* The form itself lets only well-formed values through: what is left is a word the storefront uses. */}
        {error === 'invalid' ? (
          <p role="alert" className="text-destructive text-sm">
            {t('reserved')}
          </p>
        ) : (
          <FormError error={error} />
        )}
        <Button type="submit" className="self-start" disabled={pending}>
          {t('submit')}
        </Button>
      </form>
    </div>
  );
}
