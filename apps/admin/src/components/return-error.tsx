import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import type { Failure } from '#/server/failure';

/** The failure of the last return call, above the form; nothing when there is none. */
export function ReturnError({ failure }: { failure: Failure | null }) {
  const errors = useTranslations('errors');
  if (!failure) return null;
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{errors(failure.error)}</AlertDescription>
    </Alert>
  );
}

/** Open pieces per order line from a `return_qty_exceeded` failure. */
export function returnableOf(failure: Failure | null): Record<string, number> {
  return Object.fromEntries(
    (failure?.returnable ?? []).map((line) => [
      line.orderItemId.toLowerCase(),
      line.returnable,
    ]),
  );
}

/** Lines of a `not_restockable` failure, lower case. */
export function refusedOf(failure: Failure | null): string[] {
  return (failure?.orderItemIds ?? []).map((id) => id.toLowerCase());
}
