import { createServerFn } from '@tanstack/react-start';
import { getServerEnv } from '../env.server';
import { authMiddleware } from './auth-middleware';

/** Public address of the storefront without a trailing slash; null = not set. */
export const getStorefrontUrl = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .handler((): string | null => getServerEnv().STOREFRONT_URL ?? null);
