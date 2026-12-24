import { requestApi } from './api';

// Server only: whether the network has its first owner (first-run setup).

/** An owner never disappears again, so a "yes" is remembered for good. */
let seen = false;

/**
 * Asks the API until the first "yes". When the API gives no answer, the caller
 * gets "yes": the sign-in page is the safe page to show in doubt.
 */
export async function ownerExists(): Promise<boolean> {
  if (seen) return true;
  try {
    const { data } = await requestApi().GET('/setup');
    if (!data) return true;
    seen = data.ownerExists;
    return seen;
  } catch {
    return true;
  }
}
