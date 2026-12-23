import { SpanStatusCode } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { DrizzleQueryError } from 'drizzle-orm';
import {
  QueryParamsRedactor,
  withoutQueryParams,
} from './query-params-redactor.js';

const SQL = 'select "id" from "users" where "email" = $1';

/** What reaches the exporter for a span that recorded this error. */
async function exported(error: Error) {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [
      new QueryParamsRedactor(),
      new SimpleSpanProcessor({ exporter }),
    ],
  });
  const span = provider.getTracer('test').startSpan('handler');
  span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
  span.end();
  await provider.forceFlush();
  const [result] = exporter.getFinishedSpans();
  return { status: result.status, attributes: result.events[0].attributes! };
}

describe('QueryParamsRedactor', () => {
  it('removes the values of a failed query and keeps the SQL and the frames', async () => {
    const error = new DrizzleQueryError(
      SQL,
      ['anna@example.com', 'line one\n    at line two'],
      new Error('connection lost'),
    );
    const span = await exported(error);

    const dump = JSON.stringify(span);
    expect(dump).not.toContain('anna@example.com');
    expect(dump).not.toContain('line two');
    const clean = `Failed query: ${SQL}\nparams: [redacted]`;
    expect(span.status.message).toBe(clean);
    expect(span.attributes['exception.message']).toBe(clean);
    expect(span.attributes['exception.stacktrace']).toContain(clean);
    expect(span.attributes['exception.stacktrace']).toContain(
      'query-params-redactor.spec',
    );
  });

  it('removes the values from a stack that does not start with the message', async () => {
    const error = new DrizzleQueryError(SQL, ['anna@example.com']);
    error.message = 'Could not load the user';
    const span = await exported(error);

    expect(JSON.stringify(span)).not.toContain('anna@example.com');
    expect(span.status.message).toBe('Could not load the user');
  });

  it('finds a failed query inside a longer message', () => {
    expect(
      withoutQueryParams(`Refresh failed: Failed query: ${SQL}\nparams: a,b`),
    ).toBe(`Refresh failed: Failed query: ${SQL}\nparams: [redacted]`);
  });

  it('leaves other errors as they are', async () => {
    const error = new Error('Order 42 not found\nparams: none');
    const span = await exported(error);

    expect(span.status.message).toBe(error.message);
    expect(span.attributes['exception.stacktrace']).toBe(error.stack);
  });
});
