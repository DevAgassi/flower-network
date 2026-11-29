import { z } from 'zod';

/** Phone number shared by every module that stores one. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{5,31}$/, 'Digits, spaces, (), - and a leading +')
  .meta({ example: '+380 44 123 45 67' });

/** Email address, trimmed; 254 is the SMTP path limit. */
export const emailSchema = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email())
  .meta({ example: 'orders@example.com' });
