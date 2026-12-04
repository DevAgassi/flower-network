import { Module } from '@nestjs/common';
import { StateChanges } from './state-changes.service.js';

/**
 * History of state changes (ORD-05). Sits below orders, fulfillment and
 * payments, which all write through it, so none of them imports another to
 * record a transition.
 */
@Module({
  providers: [StateChanges],
  exports: [StateChanges],
})
export class StateChangesModule {}
