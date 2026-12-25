/**
 * A URL without its query. Staff search for customers and orders by name,
 * email and phone, and personal data must reach neither logs nor traces.
 * In a file without imports: `tracing.ts` loads before everything else.
 */
export function pathOf(url: string | undefined): string | undefined {
  return url?.split('?', 1)[0];
}
