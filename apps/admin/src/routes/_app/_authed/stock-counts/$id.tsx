import { useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useFormatter, useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { DocumentError } from '#/components/documents/document-error';
import { DocumentStatusBadge } from '#/components/documents/document-status-badge';
import {
  type CountFormValues,
  StockCountForm,
} from '#/components/stock-count-form';
import { StockCountView } from '#/components/stock-count-view';
import { Button } from '#/components/ui/button';
import { accessibleLocations, canAccessLocation } from '#/locations/accessible';
import type { ApiError, Failure, Shortage } from '#/server/failure';
import { listLocations } from '#/server/locations.functions';
import {
  type StockCount,
  cancelStockCount,
  getStockCount,
  postStockCount,
  updateStockCount,
} from '#/server/stock-counts.functions';
import { summarizeCount } from '#/stock/counts';

export const Route = createFileRoute('/_app/_authed/stock-counts/$id')({
  loader: async ({ params }) => {
    // Archived locations too: a count may name one.
    const [count, locations] = await Promise.all([
      getStockCount({ data: { id: params.id } }),
      listLocations({ data: { includeArchived: true } }),
    ]);
    if (!count) throw notFound();
    return { count, locations };
  },
  component: StockCountDetail,
});

type Action = 'post' | 'cancel';
type Result = { ok: true; count: StockCount } | Failure;

function StockCountDetail() {
  const { count, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('stockCounts.detail');
  const rejected = useTranslations('stockCounts.errors')('rejected');
  const common = useTranslations('common');
  const format = useFormatter();
  const router = useRouter();
  const update = useServerFn(updateStockCount);
  const post = useServerFn(postStockCount);
  const cancel = useServerFn(cancelStockCount);
  const [error, setError] = useState<ApiError | null>(null);
  const [shortages, setShortages] = useState<Shortage[]>([]);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState<Action | null>(null);

  const editable =
    count.status === 'draft' &&
    me.permissions.includes('inventory:count') &&
    canAccessLocation(me.locations, count.locationId);
  const showCosts = me.permissions.includes('inventory:costs');
  const locationName =
    locations.find((location) => location.id === count.locationId)?.name ??
    count.locationId.slice(0, 8);
  // From the saved lines: Post is only enabled while the form has no unsaved changes.
  const summary = summarizeCount(count.items);

  async function onSubmit(values: CountFormValues) {
    setSaved(false);
    setPending(true);
    setError(null);
    setShortages([]);
    try {
      // The whole document: `items` replaces the lines, `null` clears the note.
      const result = await update({ data: { id: count.id, ...values } });
      if (result.ok) {
        setSaved(true);
        await router.invalidate();
      } else {
        setError(result.error);
        if (result.error === 'documentNotDraft') await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  async function run(action: Action) {
    setPending(true);
    setError(null);
    setShortages([]);
    try {
      const result: Result = await (action === 'post' ? post : cancel)({
        data: { id: count.id },
      });
      setConfirm(null);
      if (!result.ok) {
        setError(result.error);
        setShortages(result.shortages ?? []);
      }
      // Also after a 409: reload shows what the document became meanwhile.
      if (result.ok || result.error === 'documentNotDraft') {
        setSaved(false);
        await router.invalidate();
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/stock-counts">{common('back')}</Link>
        </Button>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">{count.number}</h1>
          <DocumentStatusBadge status={count.status} />
        </div>
      </div>
      <DocumentError
        error={error}
        shortages={shortages}
        lines={count.items}
        rejectedMessage={rejected}
      />
      {saved && !error && (
        <p role="status" className="text-sm">
          {t('saved')}
        </p>
      )}
      {editable ? (
        <>
          <p className="text-muted-foreground">
            {t('countedAt', {
              date: format.dateTime(new Date(count.countedAt), {
                dateStyle: 'medium',
                timeStyle: 'short',
              }),
            })}
          </p>
          {/* key: a saved or reloaded draft starts the form from the server's values */}
          <StockCountForm
            key={`form:${count.id}:${count.updatedAt}`}
            count={count}
            locations={accessibleLocations(locations, me.locations)}
            allLocations={locations}
            submitLabel={common('save')}
            pending={pending}
            onSubmit={onSubmit}
            actions={({ dirty }) => (
              <>
                <Button
                  type="button"
                  disabled={pending || dirty}
                  onClick={() => {
                    setError(null);
                    setShortages([]);
                    setConfirm('post');
                  }}
                >
                  {t('post')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    setShortages([]);
                    setConfirm('cancel');
                  }}
                >
                  {t('cancel')}
                </Button>
                {dirty && (
                  <span className="text-muted-foreground text-sm">
                    {t('saveBeforePost')}
                  </span>
                )}
              </>
            )}
          />
        </>
      ) : (
        <StockCountView
          count={count}
          locationName={locationName}
          showCosts={showCosts}
        />
      )}
      <ConfirmDialog
        open={confirm === 'post'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('postTitle', { number: count.number })}
        description={
          summary.differing > 0
            ? t('postDifferences', {
                lines: summary.differing,
                short: summary.short,
                found: summary.found,
              })
            : t('postNoDifferences')
        }
        confirmLabel={t('post')}
        destructive={false}
        pending={pending}
        onConfirm={() => void run('post')}
      />
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('cancelTitle', { number: count.number })}
        description={t('cancelDescription')}
        confirmLabel={t('cancel')}
        pending={pending}
        onConfirm={() => void run('cancel')}
      />
    </div>
  );
}
