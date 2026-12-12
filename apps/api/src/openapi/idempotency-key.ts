import {
  BadRequestException,
  createParamDecorator,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';

/** Header that carries the idempotency key of a request that moves money or stock. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

export const idempotencyKeySchema = z.uuid();

/** The `Idempotency-Key` header as a UUID; `400` when missing or malformed. */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => {
    const value = ctx.switchToHttp().getRequest<Request>().headers[
      IDEMPOTENCY_KEY_HEADER
    ];
    const parsed = idempotencyKeySchema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException(
        'Missing or malformed Idempotency-Key header (a UUID)',
      );
    }
    // z.uuid() accepts upper case, Postgres returns lower case.
    return parsed.data.toLowerCase();
  },
);
