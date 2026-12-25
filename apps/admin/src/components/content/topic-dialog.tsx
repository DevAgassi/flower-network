import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { NameSlugFields } from '#/components/name-slug-fields';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { LIMITS } from '#/content/blocks';
import { nativeName } from '#/i18n/native-name';
import {
  type ContentTopic,
  createContentTopic,
  type TopicKind,
  updateContentTopic,
} from '#/server/content-topics.functions';
import type { ApiError } from '#/server/failure';
import { TextField } from './fields';

export interface TopicTarget {
  kind: TopicKind;
  /** Nothing creates a new one. */
  topic?: ContentTopic;
}

/** Create or edit a rubric or a tag; its address is chosen once. */
export function TopicDialog({
  target,
  locales,
  onClose,
  onSaved,
}: {
  target: TopicTarget | null;
  /** Languages a name can be translated to. */
  locales: readonly string[];
  onClose: () => void;
  /** Called after a successful save, before the dialog closes. */
  onSaved: () => Promise<unknown>;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {/* Mounted only while open: every opening starts from the saved values. */}
        {target && (
          <TopicForm
            {...target}
            locales={locales}
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TopicForm({
  kind,
  topic,
  locales,
  onClose,
  onSaved,
}: TopicTarget & {
  locales: readonly string[];
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const t = useTranslations('content.topics');
  const common = useTranslations('common');
  const create = useServerFn(createContentTopic);
  const update = useServerFn(updateContentTopic);
  const [name, setName] = useState(topic?.name ?? '');
  const [slug, setSlug] = useState(topic?.slug ?? '');
  const [position, setPosition] = useState(String(topic?.position ?? 0));
  const [translated, setTranslated] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      locales.map((locale) => [
        locale,
        topic?.translations[locale]?.name ?? '',
      ]),
    ),
  );
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const body = { name: name.trim(), position: Number(position) };
    try {
      const result = topic
        ? await update({
            data: {
              id: topic.id,
              ...body,
              translations: Object.fromEntries(
                Object.entries(translated).map(([locale, text]) => [
                  locale,
                  text.trim() ? { name: text.trim() } : null,
                ]),
              ),
            },
          })
        : await create({ data: { kind, slug: slug.trim(), ...body } });
      if (!result.ok) return setError(result.error);
      await onSaved();
      onClose();
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>{t(`${kind}.${topic ? 'edit' : 'add'}`)}</DialogTitle>
      </DialogHeader>
      <FormError error={error} />
      {topic ? (
        <TextField
          label={common('name')}
          value={name}
          max={LIMITS.topicName}
          onChange={setName}
        />
      ) : (
        <NameSlugFields
          idPrefix="topic"
          name={name}
          slug={slug}
          maxName={LIMITS.topicName}
          maxSlug={LIMITS.slug}
          autoSlug
          onChange={(next) => {
            setName(next.name);
            setSlug(next.slug);
          }}
        />
      )}
      {topic ? (
        locales.map((locale) => (
          <TextField
            key={locale}
            label={t('nameIn', { language: nativeName(locale) })}
            value={translated[locale] ?? ''}
            max={LIMITS.topicName}
            onChange={(text) =>
              setTranslated((now) => ({ ...now, [locale]: text }))
            }
          />
        ))
      ) : (
        <p className="text-muted-foreground text-sm">{t('createHint')}</p>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="topic-position">{t('position')}</Label>
        <Input
          id="topic-position"
          type="number"
          inputMode="numeric"
          min={0}
          max={10000}
          step={1}
          value={position}
          required
          onChange={(event) => setPosition(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending || !name.trim()}>
          {common('save')}
        </Button>
      </DialogFooter>
    </form>
  );
}
