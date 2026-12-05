import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import {
  MAX_CASH_REASON,
  MAX_CLOSE_NOTE,
  shiftConflictError,
} from '#/pos/shift';
import { onUnauthorized } from './api';
import { authMiddleware } from './auth-middleware';
import { type Failure, failure } from './failure';

export type CashShift = ApiSchemas['CashShift'];
export type CurrentShift = ApiSchemas['CurrentShift'];
export type CashOperation = ApiSchemas['CashOperation'];
export type CashShiftPage = { items: CashShift[]; nextCursor: string | null };
export type CashOperationPage = {
  items: CashOperation[];
  nextCursor: string | null;
};

/** A failed shift call; `shiftId` / `expectedCash` come from the 409 body that has them. */
export type ShiftFailure = Failure & {
  shiftId?: string;
  expectedCash?: string;
};

// Validators mirror apps/api/src/pos/pos.contract.ts.
const idSchema = z.uuid();
// Minor units as a string, as the API takes them (the screen has parsed the text already).
const moneySchema = z.string().regex(/^\d{1,11}$/);

/** The error body of a shift call. */
type ShiftErrorBody = Pick<
  ApiSchemas['ApiError'],
  'code' | 'shiftId' | 'expectedCash'
>;

function shiftFailure(
  response: Response,
  error: ShiftErrorBody | undefined,
): ShiftFailure {
  const conflict =
    response.status === 409 ? shiftConflictError(error?.code) : undefined;
  const result = failure(response, conflict);
  return {
    ...result,
    ...(error?.shiftId ? { shiftId: error.shiftId } : {}),
    ...(error?.expectedCash ? { expectedCash: error.expectedCash } : {}),
  };
}

/** The open shift of a store (live X-report) and the last closed one. */
export const getCurrentShift = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ locationId: idSchema }))
  .handler(async ({ context, data: { locationId } }): Promise<CurrentShift> => {
    const { data, response } = await context.api.GET(
      '/pos/locations/{locationId}/shift',
      { params: { path: { locationId } } },
    );
    if (data) return data;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

export type ShiftResult = { ok: true; shift: CashShift } | ShiftFailure;

/** Opens the shift of a store; `409 shift_already_open` carries the open shift's id. */
export const openCashShift = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(z.object({ locationId: idSchema, openingCash: moneySchema }))
  .handler(
    async ({
      context,
      data: { locationId, openingCash },
    }): Promise<ShiftResult> => {
      const { data, error, response } = await context.api.POST(
        '/pos/locations/{locationId}/shift',
        { params: { path: { locationId } }, body: { openingCash } },
      );
      if (data) return { ok: true, shift: data };
      return shiftFailure(response, error);
    },
  );

export type OperationResult =
  { ok: true; operation: CashOperation } | ShiftFailure;

/**
 * Cash in or out of an open shift. `idempotencyKey` is one UUID per dialog: a
 * repeat with the same key returns the first operation instead of writing twice.
 */
export const addCashOperation = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      shiftId: idSchema,
      idempotencyKey: idSchema,
      kind: z.enum(['cash_in', 'cash_out']),
      amount: moneySchema,
      reason: z.string().trim().min(1).max(MAX_CASH_REASON),
    }),
  )
  .handler(
    async ({
      context,
      data: { shiftId, idempotencyKey, ...body },
    }): Promise<OperationResult> => {
      const { data, error, response } = await context.api.POST(
        '/pos/shifts/{shiftId}/operations',
        {
          params: {
            path: { shiftId },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          body,
        },
      );
      if (data) return { ok: true, operation: data };
      return shiftFailure(response, error);
    },
  );

/** Closes a shift; the answer is the Z-report. */
export const closeCashShift = createServerFn({ method: 'POST' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      shiftId: idSchema,
      countedCash: moneySchema,
      note: z.string().trim().min(1).max(MAX_CLOSE_NOTE).optional(),
    }),
  )
  .handler(
    async ({ context, data: { shiftId, ...body } }): Promise<ShiftResult> => {
      const { data, error, response } = await context.api.POST(
        '/pos/shifts/{shiftId}/close',
        { params: { path: { shiftId } }, body },
      );
      if (data) return { ok: true, shift: data };
      return shiftFailure(response, error);
    },
  );

/** Shifts, newest first; without `locationId` every store the user may access. */
export const listCashShifts = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      locationId: idSchema.optional(),
      state: z.enum(['open', 'closed']).optional(),
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(async ({ context, data }): Promise<CashShiftPage> => {
    const { data: page, response } = await context.api.GET('/pos/shifts', {
      params: { query: data },
    });
    if (page) return page;
    onUnauthorized(response);
    throw new Error(`API responded ${response.status}`);
  });

/** One shift with its totals, or null when the API answers 404. */
export const getCashShift = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(z.object({ id: idSchema }))
  .handler(async ({ context, data: { id } }): Promise<CashShift | null> => {
    const { data, response } = await context.api.GET('/pos/shifts/{shiftId}', {
      params: { path: { shiftId: id } },
    });
    if (data) return data;
    onUnauthorized(response);
    if (response.status === 404) return null;
    throw new Error(`API responded ${response.status}`);
  });

/** Operations of a shift (payments, cash in, cash out), newest first. */
export const listShiftOperations = createServerFn({ method: 'GET' })
  .middleware([authMiddleware])
  .validator(
    z.object({
      shiftId: idSchema,
      cursor: idSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  )
  .handler(
    async ({
      context,
      data: { shiftId, ...query },
    }): Promise<CashOperationPage> => {
      const { data, response } = await context.api.GET(
        '/pos/shifts/{shiftId}/operations',
        { params: { path: { shiftId }, query } },
      );
      if (data) return data;
      onUnauthorized(response);
      throw new Error(`API responded ${response.status}`);
    },
  );
