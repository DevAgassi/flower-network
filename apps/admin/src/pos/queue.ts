import type { ApiSchemas } from '@flower/api-client';

export type QueueState = ApiSchemas['PosQueueState'];
export type ShipmentMethod = ApiSchemas['ShipmentMethod'];
/** The order events the counter fires (`POST /orders/{number}/transitions`). */
export type QueueEvent =
  'start_assembly' | 'mark_ready' | 'dispatch' | 'complete';

/** The states the queue shows; an order in any other state (completed, cancelled, returned, ...) has left it. */
const QUEUE_STATES: readonly string[] = [
  'confirmed',
  'assembling',
  'in_delivery',
];

/** The order is no longer in the queue: nothing to show on its card. */
export function leftQueue(state: string): boolean {
  return !QUEUE_STATES.includes(state);
}

/** The queue groups, in screen order. */
export const QUEUE_GROUPS = ['new', 'assembling', 'withCourier'] as const;
export type QueueGroup = (typeof QUEUE_GROUPS)[number];

const GROUP_OF: Record<QueueState, QueueGroup> = {
  confirmed: 'new',
  assembling: 'assembling',
  in_delivery: 'withCourier',
};

/** The next step of an order: the event to send and the label key under `pos.orders.actions`. */
export interface NextAction {
  event: QueueEvent;
  label: 'startAssembly' | 'readyForPickup' | 'handToCourier' | 'delivered';
}

/** One button per order: what moves it forward, from its state and shipment method. */
export function nextAction(
  state: QueueState,
  method: ShipmentMethod,
): NextAction | null {
  switch (state) {
    case 'confirmed':
      return { event: 'start_assembly', label: 'startAssembly' };
    case 'assembling':
      return method === 'pickup'
        ? { event: 'mark_ready', label: 'readyForPickup' }
        : { event: 'dispatch', label: 'handToCourier' };
    case 'in_delivery':
      return { event: 'complete', label: 'delivered' };
  }
}

/** Splits the queue into its three groups, keeping the order (oldest first). */
export function groupQueue<T extends { state: QueueState }>(
  items: readonly T[],
): Record<QueueGroup, T[]> {
  const groups: Record<QueueGroup, T[]> = {
    new: [],
    assembling: [],
    withCourier: [],
  };
  for (const item of items) groups[GROUP_OF[item.state]].push(item);
  return groups;
}

/** The courier slot window has ended and the order is not delivered yet. */
export function slotOverdue(
  slotEnd: string | null,
  now: Date = new Date(),
): boolean {
  if (slotEnd === null) return false;
  const end = Date.parse(slotEnd);
  return Number.isFinite(end) && end < now.getTime();
}

/** An `order` event of the feed (`PosFeedEvent` of the API; SSE data is not in the OpenAPI schemas). */
export interface PosFeedEvent {
  number: string;
  event: string;
  previousState: string;
  state: string;
  shipmentMethod: ShipmentMethod | null;
  occurredAt: string;
}

/** Parses the data of an `order` event; null when it is not one. */
export function parseFeedEvent(data: unknown): PosFeedEvent | null {
  if (typeof data !== 'string') return null;
  try {
    const value: unknown = JSON.parse(data);
    if (
      typeof value === 'object' &&
      value !== null &&
      'number' in value &&
      typeof value.number === 'string' &&
      'state' in value &&
      typeof value.state === 'string'
    ) {
      return value as PosFeedEvent;
    }
  } catch {
    // not JSON
  }
  return null;
}

/** A new order for the florists: it just became `confirmed`. */
export function isNewOrderEvent(event: { state: string }): boolean {
  return event.state === 'confirmed';
}

/** Counts shown on the tab labels: capped by the page size, so a full page reads "200+". */
export const COUNT_LIMIT = 200;
export function countLabel(count: number, hasMore: boolean): string {
  return hasMore ? `${count}+` : String(count);
}
