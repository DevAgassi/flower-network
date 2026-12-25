import { BadRequestException, ConflictException } from '@nestjs/common';

/** `409` with a `code`. */
export const conflict = (code: string, message: string, more: object = {}) =>
  new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message,
    code,
    ...more,
  });

/** `400` with a `code`. */
export const badRequest = (code: string, message: string) =>
  new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    message,
    code,
  });

function postgresCode(error: unknown): string | undefined {
  const { cause, code } = error as {
    cause?: { code?: string };
    code?: string;
  };
  return cause?.code ?? code;
}

/** A unique violation, from the driver or wrapped by Drizzle. */
export const isDuplicate = (error: unknown) => postgresCode(error) === '23505';

/** A foreign key violation: the other row is gone, or still used. */
export const isBrokenLink = (error: unknown) => postgresCode(error) === '23503';
