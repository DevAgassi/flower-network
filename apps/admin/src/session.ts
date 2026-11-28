import { queryOptions } from '@tanstack/react-query';
import { getSession } from '#/server/auth.functions';

/** Who is signed in and the locale. Always invalidated after sign-in, sign-out and a language change. */
export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: () => getSession(),
  staleTime: 5 * 60_000,
});
