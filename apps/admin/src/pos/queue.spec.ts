import { describe, expect, it } from 'vitest';
import {
  countLabel,
  groupQueue,
  isNewOrderEvent,
  leftQueue,
  nextAction,
  parseFeedEvent,
  slotOverdue,
} from './queue';

describe('nextAction', () => {
  it('walks a pickup order: assembly, ready, never a courier step', () => {
    expect(nextAction('confirmed', 'pickup')).toEqual({
      event: 'start_assembly',
      label: 'startAssembly',
    });
    expect(nextAction('assembling', 'pickup')).toEqual({
      event: 'mark_ready',
      label: 'readyForPickup',
    });
  });

  it('walks a courier order: assembly, dispatch, delivered', () => {
    expect(nextAction('confirmed', 'courier')?.event).toBe('start_assembly');
    expect(nextAction('assembling', 'courier')).toEqual({
      event: 'dispatch',
      label: 'handToCourier',
    });
    expect(nextAction('in_delivery', 'courier')).toEqual({
      event: 'complete',
      label: 'delivered',
    });
  });
});

describe('groupQueue', () => {
  it('splits by state and keeps the order inside a group', () => {
    const items = [
      { number: '1', state: 'assembling' as const },
      { number: '2', state: 'confirmed' as const },
      { number: '3', state: 'in_delivery' as const },
      { number: '4', state: 'confirmed' as const },
    ];
    const groups = groupQueue(items);
    expect(groups.new.map((i) => i.number)).toEqual(['2', '4']);
    expect(groups.assembling.map((i) => i.number)).toEqual(['1']);
    expect(groups.withCourier.map((i) => i.number)).toEqual(['3']);
  });

  it('returns empty groups for an empty queue', () => {
    expect(groupQueue([])).toEqual({
      new: [],
      assembling: [],
      withCourier: [],
    });
  });
});

describe('slotOverdue', () => {
  const now = new Date('2026-05-01T12:00:00Z');

  it('is overdue once the window has ended', () => {
    expect(slotOverdue('2026-05-01T11:59:59Z', now)).toBe(true);
    expect(slotOverdue('2026-05-01T12:00:01Z', now)).toBe(false);
  });

  it('is never overdue without a slot or with a bad date', () => {
    expect(slotOverdue(null, now)).toBe(false);
    expect(slotOverdue('nope', now)).toBe(false);
  });
});

describe('parseFeedEvent', () => {
  it('reads an order event', () => {
    const data = JSON.stringify({
      number: 'R123456789',
      event: 'confirm',
      previousState: 'placed',
      state: 'confirmed',
      shipmentMethod: null,
      occurredAt: '2026-05-01T12:00:00Z',
    });
    const event = parseFeedEvent(data);
    expect(event?.number).toBe('R123456789');
    expect(event && isNewOrderEvent(event)).toBe(true);
  });

  it('refuses anything else', () => {
    expect(parseFeedEvent('{}')).toBeNull();
    expect(parseFeedEvent('nope')).toBeNull();
    expect(parseFeedEvent(undefined)).toBeNull();
    expect(parseFeedEvent('"x"')).toBeNull();
  });

  it('announces only a confirmed order as new', () => {
    expect(isNewOrderEvent({ state: 'assembling' })).toBe(false);
  });
});

describe('countLabel', () => {
  it('marks a full page with a plus', () => {
    expect(countLabel(3, false)).toBe('3');
    expect(countLabel(200, true)).toBe('200+');
  });
});

describe('leftQueue', () => {
  it('keeps the states the queue shows', () => {
    expect(leftQueue('confirmed')).toBe(false);
    expect(leftQueue('assembling')).toBe(false);
    expect(leftQueue('in_delivery')).toBe(false);
  });

  it('drops a completed or returned order', () => {
    expect(leftQueue('completed')).toBe(true);
    expect(leftQueue('returned')).toBe(true);
  });

  it('does not announce a returned order as new', () => {
    const event = parseFeedEvent(
      JSON.stringify({
        number: 'R123456789',
        event: 'return',
        previousState: 'in_delivery',
        state: 'returned',
        shipmentMethod: 'courier',
        occurredAt: '2026-05-01T12:00:00Z',
      }),
    );
    expect(event?.state).toBe('returned');
    expect(event && isNewOrderEvent(event)).toBe(false);
  });
});
