import { useId, useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { fromDateTimeLocal } from '#/documents/datetime';
import type { ContentPage } from '#/server/content.functions';
import { PageStatusBadge } from './page-status-badge';

/** The state of the page for visitors, and the buttons that change it. */
export function PublishCard({
  page,
  dirty,
  onPublish,
  onCancelSchedule,
  onUnpublish,
  onDelete,
}: {
  page: ContentPage;
  dirty: boolean;
  onPublish: (publishAt?: string) => void;
  onCancelSchedule: () => void;
  onUnpublish: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations('content.publishing');
  const format = useFormatter();
  const [at, setAt] = useState('');
  const id = useId();
  const time = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });
  const { live, scheduled } = page;
  const publishAt = fromDateTimeLocal(at);
  // The live revision is this draft: publishing again would change nothing.
  const upToDate =
    !dirty && !scheduled && live?.draftVersion === page.draftVersion;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1 text-sm">
          <PageStatusBadge page={page} />
          {live && <p>{t('live', { time: time(live.publishAt) })}</p>}
          {scheduled && (
            <p>{t('scheduled', { time: time(scheduled.publishAt) })}</p>
          )}
          {live && page.changed && <p>{t('changed')}</p>}
        </div>
        <Button disabled={upToDate} onClick={() => onPublish()}>
          {t('now')}
        </Button>
        <div className="flex flex-col gap-2">
          <Label htmlFor={id}>{t('at')}</Label>
          <Input
            id={id}
            type="datetime-local"
            value={at}
            aria-describedby={`${id}-hint`}
            onChange={(event) => setAt(event.target.value)}
          />
          <p id={`${id}-hint`} className="text-muted-foreground text-sm">
            {t('atHint')}
          </p>
          <Button
            variant="outline"
            disabled={publishAt === null}
            onClick={() => publishAt && onPublish(publishAt)}
          >
            {t('schedule')}
          </Button>
        </div>
        {scheduled && (
          <Button variant="outline" onClick={onCancelSchedule}>
            {t('cancel')}
          </Button>
        )}
        {live && (
          <Button variant="outline" onClick={onUnpublish}>
            {t('unpublish')}
          </Button>
        )}
        {!live && !scheduled && (
          <Button variant="outline" onClick={onDelete}>
            {t('delete')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
