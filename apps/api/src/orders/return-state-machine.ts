import type { Machine } from './order-state-machine.js';
import type { ReturnAuthorizationState } from './orders.schema.js';

/**
 * Lifecycle of a return authorization (ORD-04). `received` and `cancelled`
 * are final. Changed only by `ReturnsService`; editing an `authorized`
 * return does not move its state.
 */
export const RETURN_STATE_MACHINE = {
  receive: { from: ['authorized'], to: 'received' },
  cancel: { from: ['authorized'], to: 'cancelled' },
} as const satisfies Machine<ReturnAuthorizationState, string>;

export type ReturnEvent = keyof typeof RETURN_STATE_MACHINE;
export const RETURN_EVENTS = Object.keys(RETURN_STATE_MACHINE) as ReturnEvent[];

/** The return state `event` leads to from `current`; `null` if not allowed. */
export function nextReturnState(
  current: ReturnAuthorizationState,
  event: ReturnEvent,
): ReturnAuthorizationState | null {
  const transition: Machine<
    ReturnAuthorizationState,
    ReturnEvent
  >[ReturnEvent] = RETURN_STATE_MACHINE[event];
  return transition.from.includes(current) ? transition.to : null;
}
