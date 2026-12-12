import { describe, expect, it } from 'vitest';
import {
  returnAuthorizationState,
  type ReturnAuthorizationState,
} from './orders.schema.js';
import {
  nextReturnState,
  RETURN_EVENTS,
  type ReturnEvent,
} from './return-state-machine.js';

const ALLOWED: Partial<
  Record<
    ReturnAuthorizationState,
    Partial<Record<ReturnEvent, ReturnAuthorizationState>>
  >
> = {
  authorized: { receive: 'received', cancel: 'cancelled' },
};

describe('return state machine', () => {
  const pairs = returnAuthorizationState.enumValues.flatMap((state) =>
    RETURN_EVENTS.map((event) => [state, event] as const),
  );

  it.each(pairs)('%s + %s', (state, event) => {
    expect(nextReturnState(state, event)).toBe(ALLOWED[state]?.[event] ?? null);
  });

  it('has no way out of received or cancelled', () => {
    for (const state of ['received', 'cancelled'] as const) {
      expect(RETURN_EVENTS.map((e) => nextReturnState(state, e))).toEqual(
        RETURN_EVENTS.map(() => null),
      );
    }
  });
});
