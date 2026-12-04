import { type FormEvent, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { useFormatter, useTranslations } from 'use-intl';
import { BatchDialog } from '#/components/promotion-batch-dialog';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { FormError } from '#/components/form-error';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import {
  type CodeProblem,
  MAX_CODE_BATCH,
  batchRequest,
  singleCodeRequest,
} from '#/promotions/codes';
import type { ApiError } from '#/server/failure';
import {
  type CouponCode,
  createCodes,
  deleteCode,
  listCodes,
} from '#/server/promotions.functions';

/** Coupon codes of one promotion: the list, add one, generate a batch, delete an unused code. */
export function PromotionCodes({ promotionId }: { promotionId: string }) {
  const t = useTranslations('promotions.codes');
  const problems = useTranslations('promotions.codes.problems');
  const common = useTranslations('common');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const list = useServerFn(listCodes);
  const create = useServerFn(createCodes);
  const remove = useServerFn(deleteCode);

  const [code, setCode] = useState('');
  const [codeLimit, setCodeLimit] = useState('');
  const [count, setCount] = useState('');
  const [prefix, setPrefix] = useState('');
  const [batchLimit, setBatchLimit] = useState('');
  const [singleProblem, setSingleProblem] = useState<CodeProblem | null>(null);
  const [batchProblem, setBatchProblem] = useState<CodeProblem | null>(null);
  const [singleError, setSingleError] = useState<ApiError | null>(null);
  const [batchError, setBatchError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const [generated, setGenerated] = useState<CouponCode[] | null>(null);
  const [toDelete, setToDelete] = useState<CouponCode | null>(null);
  const [deleteError, setDeleteError] = useState<ApiError | null>(null);

  const queryKey = ['promotion-codes', promotionId];
  const codes = useInfiniteQuery({
    queryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      list({ data: { id: promotionId, cursor: pageParam } }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = codes.data?.pages.flatMap((page) => page.items) ?? [];

  async function addOne(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSingleError(null);
    const parsed = singleCodeRequest({ code, usageLimit: codeLimit });
    if (!parsed.ok) {
      setSingleProblem(parsed.problem);
      return;
    }
    setSingleProblem(null);
    setPending(true);
    try {
      const result = await create({
        data: { id: promotionId, ...parsed.request },
      });
      if (result.ok) {
        setCode('');
        setCodeLimit('');
        await queryClient.invalidateQueries({ queryKey });
      } else {
        setSingleError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBatchError(null);
    const parsed = batchRequest({ count, prefix, usageLimit: batchLimit });
    if (!parsed.ok) {
      setBatchProblem(parsed.problem);
      return;
    }
    setBatchProblem(null);
    setPending(true);
    try {
      const result = await create({
        data: { id: promotionId, ...parsed.request },
      });
      if (result.ok) {
        setGenerated(result.codes);
        await queryClient.invalidateQueries({ queryKey });
      } else {
        setBatchError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setPending(true);
    setDeleteError(null);
    try {
      const result = await remove({
        data: { id: promotionId, codeId: toDelete.id },
      });
      if (result.ok) {
        setToDelete(null);
        await queryClient.invalidateQueries({ queryKey });
      } else {
        setDeleteError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <form onSubmit={addOne} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t('addOne')}</h3>
          <FormError error={singleError} />
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="code-new">{t('code')}</Label>
              <Input
                id="code-new"
                value={code}
                maxLength={32}
                className="w-48 uppercase"
                autoComplete="off"
                onChange={(event) => setCode(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="code-new-limit">{t('limit')}</Label>
              <Input
                id="code-new-limit"
                inputMode="numeric"
                value={codeLimit}
                className="w-32"
                onChange={(event) => setCodeLimit(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={pending}>
              {t('add')}
            </Button>
          </div>
          <p className="text-muted-foreground text-sm">{t('codeHint')}</p>
          {singleProblem && (
            <p className="text-destructive text-sm" role="alert">
              {problems(singleProblem)}
            </p>
          )}
        </form>

        <form onSubmit={generate} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t('generate')}</h3>
          <FormError error={batchError} />
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-count">{t('count')}</Label>
              <Input
                id="batch-count"
                inputMode="numeric"
                value={count}
                className="w-28"
                onChange={(event) => setCount(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-prefix">{t('prefix')}</Label>
              <Input
                id="batch-prefix"
                value={prefix}
                maxLength={10}
                className="w-36 uppercase"
                autoComplete="off"
                onChange={(event) => setPrefix(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-limit">{t('limit')}</Label>
              <Input
                id="batch-limit"
                inputMode="numeric"
                value={batchLimit}
                className="w-32"
                onChange={(event) => setBatchLimit(event.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" disabled={pending}>
              {t('generateButton')}
            </Button>
          </div>
          <p className="text-muted-foreground text-sm">
            {t('batchHint', { max: MAX_CODE_BATCH })}
          </p>
          {batchProblem && (
            <p className="text-destructive text-sm" role="alert">
              {problems(batchProblem)}
            </p>
          )}
        </form>

        {codes.isPending ? null : codes.isError ? (
          <div className="flex items-center gap-2">
            <p className="text-destructive">{t('loadFailed')}</p>
            <Button variant="outline" onClick={() => void codes.refetch()}>
              {common('retry')}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground">{t('empty')}</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.code')}</TableHead>
                  <TableHead>{t('columns.uses')}</TableHead>
                  <TableHead>{t('columns.created')}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t('columns.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono font-medium">
                      {item.code}
                    </TableCell>
                    <TableCell>
                      {item.usageLimit === null
                        ? t('usesUnlimited', { count: item.usageCount })
                        : t('uses', {
                            count: item.usageCount,
                            limit: item.usageLimit,
                          })}
                    </TableCell>
                    <TableCell>
                      {format.dateTime(new Date(item.createdAt), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setDeleteError(null);
                          setToDelete(item);
                        }}
                      >
                        {common('delete')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {codes.hasNextPage && (
              <div>
                <Button
                  variant="outline"
                  disabled={codes.isFetchingNextPage}
                  onClick={() => void codes.fetchNextPage()}
                >
                  {common('showMore')}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
      <BatchDialog codes={generated} onClose={() => setGenerated(null)} />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
        title={t('deleteTitle')}
        description={t('deleteDescription', { code: toDelete?.code ?? '' })}
        confirmLabel={common('delete')}
        pending={pending}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
      />
    </Card>
  );
}
