import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';
import {
  ATTR_EXCEPTION_MESSAGE,
  ATTR_EXCEPTION_STACKTRACE,
} from '@opentelemetry/semantic-conventions';

/**
 * Drizzle puts the values of a failed query into the error message
 * ("Failed query: <sql>\nparams: <values>"). A value may contain line breaks,
 * so everything after `params:` goes.
 */
const QUERY_PARAMS = /(Failed query: [\s\S]*?\nparams: )[\s\S]*$/;

/** The message without the values of a failed query. */
export function withoutQueryParams(message: string): string {
  return message.replace(QUERY_PARAMS, '$1[redacted]');
}

/** A stack trace starts with the message; its frames are kept. */
function stackWithoutQueryParams(stack: string, message: unknown): string {
  return typeof message === 'string' && message && stack.includes(message)
    ? stack.split(message).join(withoutQueryParams(message))
    : withoutQueryParams(stack);
}

/**
 * Removes query values (emails, phones, token hashes) from the errors that
 * instrumentations record on spans. Has to be registered before the processor
 * that exports: both receive the same span object.
 */
export class QueryParamsRedactor implements SpanProcessor {
  onStart(): void {}

  onEnd(span: ReadableSpan): void {
    if (span.status.message)
      span.status.message = withoutQueryParams(span.status.message);
    for (const { attributes } of span.events) {
      if (!attributes) continue;
      const message = attributes[ATTR_EXCEPTION_MESSAGE];
      const stack = attributes[ATTR_EXCEPTION_STACKTRACE];
      if (typeof stack === 'string')
        attributes[ATTR_EXCEPTION_STACKTRACE] = stackWithoutQueryParams(
          stack,
          message,
        );
      if (typeof message === 'string')
        attributes[ATTR_EXCEPTION_MESSAGE] = withoutQueryParams(message);
    }
  }

  async forceFlush(): Promise<void> {}

  async shutdown(): Promise<void> {}
}
