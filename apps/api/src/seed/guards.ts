/** Every seed command is a development tool. */
export function assertNotProduction(nodeEnv: string | undefined): void {
  if (nodeEnv === 'production') {
    throw new Error('The seed never runs with NODE_ENV=production');
  }
}

/**
 * The refusals of `pnpm db:seed`, kept apart from the CLI so they can be
 * tested. Throws when seeding must not go ahead.
 */
export function assertCanSeed(input: {
  nodeEnv: string | undefined;
  /** Business tables that hold data (`nonEmptyTables`). */
  filledTables: readonly string[];
  reset: boolean;
  /** The first of `PAYMENT_PROVIDERS`: the seed pays its online orders there. */
  defaultPaymentProvider?: string;
  /** A process with scheduled jobs uses the database (`areJobsRunning`). */
  jobsRunning?: boolean;
}): void {
  assertNotProduction(input.nodeEnv);
  const provider = input.defaultPaymentProvider;
  if (provider === 'monobank' || provider === 'wayforpay') {
    throw new Error(
      `The seed would open a real ${provider} payment for every online order: run it with PAYMENT_PROVIDERS=fake`,
    );
  }
  if (input.jobsRunning) {
    throw new Error(
      'The API or the worker is running on this database: its scheduled jobs would expire the orders of the past while the seed writes them. Stop it (`pnpm dev`), run the seed, then start it again.',
    );
  }
  if (input.filledTables.length && !input.reset) {
    throw new Error(
      `The database already holds data: ${input.filledTables.join(', ')}.\nRun with --reset to empty the business tables and the seeded staff (other staff are kept), or use --database <name> for a separate database.`,
    );
  }
}
