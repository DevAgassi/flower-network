import { onUnauthorized } from './api';

/** Keys of the `errors` namespace that a catalog or location call can fail with. */
export type ApiError =
  | 'forbidden'
  | 'invalid'
  | 'notFound'
  | 'slugOrSkuTaken'
  | 'skuTaken'
  | 'slugTaken'
  | 'nameTaken'
  | 'optionInUse'
  | 'optionTypesConflict'
  | 'variantTaken'
  | 'usedInRecipe'
  | 'componentCannotBeKit'
  | 'supplierTaken'
  | 'documentNotDraft'
  | 'currencyLocked';

/** Errors a 409 can map to. */
export type ConflictError = Exclude<
  ApiError,
  'forbidden' | 'invalid' | 'notFound'
>;

export type Failure = { ok: false; error: ApiError };

/**
 * Maps a non-2xx API answer to a typed failure; anything unexpected throws
 * (route error screen). `conflict` is what a 409 means for this call; a call
 * the API documents no 409 for passes none, so an unexpected 409 throws.
 */
export function failure(response: Response, conflict?: ConflictError): Failure {
  onUnauthorized(response);
  switch (response.status) {
    case 400:
      return { ok: false, error: 'invalid' };
    case 403:
      return { ok: false, error: 'forbidden' };
    case 404:
      return { ok: false, error: 'notFound' };
    case 409:
      if (!conflict) throw new Error('API responded 409');
      return { ok: false, error: conflict };
    default:
      throw new Error(`API responded ${response.status}`);
  }
}
