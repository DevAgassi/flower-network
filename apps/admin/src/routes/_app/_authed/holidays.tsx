import { useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import {
  HolidayDialog,
  type HolidayTarget,
} from '#/components/content/holiday-dialog';
import { FormError } from '#/components/form-error';
import { RouteNotFound } from '#/components/route-not-found';
import { Button } from '#/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { calendarNames, type HolidayRule, nthOf } from '#/content/holiday-rule';
import { requirePermission } from '#/lib/require-permission';
import { getContentLanguages } from '#/server/content.functions';
import type { ApiError, Failure } from '#/server/failure';
import {
  deleteHoliday,
  type Holiday,
  importHolidays,
  listArticleChoices,
  listHolidays,
  updateHoliday,
} from '#/server/holidays.functions';
import { listCategoryTrees } from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/holidays')({
  beforeLoad: ({ context }) => requirePermission(context, 'content:manage'),
  loader: async () => {
    const [languages, trees, articles] = await Promise.all([
      getContentLanguages(),
      listCategoryTrees(),
      listArticleChoices(),
    ]);
    return { languages, trees, articles };
  },
  notFoundComponent: RouteNotFound,
  component: Holidays,
});

/** The holiday calendar of the country of the network (CNT-05). */
function Holidays() {
  const t = useTranslations('content.holidays');
  const common = useTranslations('common');
  const locale = useLocale();
  const { languages, trees, articles } = Route.useLoaderData();
  const queryClient = useQueryClient();
  const list = useServerFn(listHolidays);
  const addReady = useServerFn(importHolidays);
  const update = useServerFn(updateHoliday);
  const remove = useServerFn(deleteHoliday);
  const calendar = useQuery({
    queryKey: ['content', 'holidays'],
    queryFn: () => list(),
  });
  const [target, setTarget] = useState<HolidayTarget | null>(null);
  const [leaving, setLeaving] = useState<Holiday | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const names = calendarNames(locale);
  const { items = [], readyMissing = 0, country } = calendar.data ?? {};
  const countryName =
    country && new Intl.DisplayNames(locale, { type: 'region' }).of(country);

  const reload = () =>
    queryClient.invalidateQueries({ queryKey: ['content', 'holidays'] });

  /** Runs one write; whether it went well. */
  async function run(write: () => Promise<{ ok: true } | Failure>) {
    setPending(true);
    setError(null);
    try {
      const result = await write();
      if (!result.ok) setError(result.error);
      await reload();
      return result.ok;
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t('title')}</h1>
          {countryName && (
            <p className="text-muted-foreground text-sm">
              {t('hint', { country: countryName })}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          {readyMissing > 0 && (
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => void run(() => addReady())}
            >
              {t('import', { count: readyMissing })}
            </Button>
          )}
          <Button onClick={() => setTarget({})}>{t('add')}</Button>
        </div>
      </div>
      {!leaving && <FormError error={error} />}
      {calendar.isError && (
        <div className="flex items-center gap-2">
          <p className="text-destructive">{t('loadFailed')}</p>
          <Button variant="outline" onClick={() => void calendar.refetch()}>
            {common('retry')}
          </Button>
        </div>
      )}
      {calendar.data && items.length === 0 && (
        <p className="text-muted-foreground">{t('empty')}</p>
      )}
      {items.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{common('name')}</TableHead>
              <TableHead>{t('when')}</TableHead>
              <TableHead>{t('next')}</TableHead>
              <TableHead>{t('visible')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((holiday) => {
              const { id, name, rule, nextDate, shown } = holiday;
              return (
                <TableRow key={id}>
                  <TableCell className="font-medium">{name}</TableCell>
                  <TableCell>
                    <RuleText rule={rule} />
                  </TableCell>
                  <TableCell>{names.date(nextDate)}</TableCell>
                  <TableCell>{t(shown ? 'shown' : 'hidden')}</TableCell>
                  <TableCell className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t('editNamed', { name })}
                      onClick={() => setTarget({ holiday })}
                    >
                      {common('edit')}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      aria-label={t(shown ? 'hideNamed' : 'showNamed', {
                        name,
                      })}
                      onClick={() =>
                        void run(() => update({ data: { id, shown: !shown } }))
                      }
                    >
                      {t(shown ? 'hide' : 'show')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('deleteNamed', { name })}
                      onClick={() => {
                        setError(null);
                        setLeaving(holiday);
                      }}
                    >
                      {common('delete')}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <HolidayDialog
        target={target}
        locales={languages.others}
        trees={trees}
        articles={articles}
        onClose={() => setTarget(null)}
        onSaved={reload}
      />
      {leaving && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setLeaving(null);
          }}
          title={t('delete')}
          description={t('deleteHint', { name: leaving.name })}
          confirmLabel={common('delete')}
          pending={pending}
          error={error}
          onConfirm={() =>
            void run(() => remove({ data: { id: leaving.id } })).then(
              (done) => {
                if (done) setLeaving(null);
              },
            )
          }
        />
      )}
    </div>
  );
}

function RuleText({ rule }: { rule: HolidayRule }) {
  const t = useTranslations('content.holidays');
  const names = calendarNames(useLocale());
  switch (rule.type) {
    case 'fixed':
      return names.day(rule.month, rule.day);
    case 'weekday':
      return t('ruleWeekday', {
        month: names.month(rule.month),
        weekday: names.weekday(rule.weekday),
        nth: nthOf(rule.nth),
      });
    case 'easter':
      return t('ruleEaster', {
        calendar: t(`calendars.${rule.calendar}`),
        side: Math.sign(rule.offset),
        days: Math.abs(rule.offset),
      });
  }
}
