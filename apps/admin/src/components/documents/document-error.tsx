import { useRouter } from '@tanstack/react-router';
import { useFormatter, useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { nameShortages } from '#/documents/shortages';
import type { ApiError, Shortage } from '#/server/failure';

interface DocumentErrorProps {
  error: ApiError | null;
  /** The short lines of an `insufficientStock` failure. */
  shortages?: Shortage[];
  /** Lines of the document, to name the short variants. */
  lines?: {
    variantId: string;
    sku: string;
    productName: string;
    batchId?: string | null;
  }[];
  /** Receipt date (ISO) per batch id, to name a pinned-batch shortage. */
  batchDates?: Record<string, string>;
  /** What a 400 means for this document (its own "document rejected" text). */
  rejectedMessage: string;
}

/**
 * Failure of a stock document call: the "rejected" text for a 400, a reload
 * button when the document changed status meanwhile (409), the short lines
 * for insufficient stock, the standard message otherwise.
 */
export function DocumentError({
  error,
  shortages = [],
  lines = [],
  batchDates,
  rejectedMessage,
}: DocumentErrorProps) {
  const errors = useTranslations('errors');
  const documents = useTranslations('documents');
  const common = useTranslations('common');
  const format = useFormatter();
  const router = useRouter();
  if (!error) return null;
  return (
    <Alert variant="destructive" role="alert" className="max-w-3xl">
      <AlertDescription>
        <p>{error === 'invalid' ? rejectedMessage : errors(error)}</p>
        {error === 'insufficientStock' && shortages.length > 0 && (
          <ul className="list-disc pl-5">
            {nameShortages(shortages, lines, batchDates).map((line) => (
              <li key={line.key}>
                {line.isBatch && line.name !== null && line.sku !== null
                  ? line.receivedAt
                    ? documents('batchShortage', {
                        name: line.name,
                        sku: line.sku,
                        date: format.dateTime(new Date(line.receivedAt), {
                          dateStyle: 'medium',
                        }),
                        available: line.available,
                        requested: line.requested,
                      })
                    : documents('batchShortageNoDate', {
                        name: line.name,
                        sku: line.sku,
                        available: line.available,
                        requested: line.requested,
                      })
                  : line.name !== null && line.sku !== null
                    ? documents('shortage', {
                        name: line.name,
                        sku: line.sku,
                        available: line.available,
                        requested: line.requested,
                      })
                    : documents('shortageUnnamed', {
                        id: line.id,
                        available: line.available,
                        requested: line.requested,
                      })}
              </li>
            ))}
          </ul>
        )}
        {(error === 'documentNotDraft' ||
          error === 'documentStatusChanged') && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void router.invalidate()}
          >
            {common('reload')}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
