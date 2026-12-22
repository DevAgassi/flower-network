/** What a request knows about the signed-in customer. */
export interface AuthenticatedCustomer {
  id: string;
  /** Lowercased and verified by a sign-in link; null without one. */
  email: string | null;
  /** E.164, verified by a sign-in link (IAM-05); null without one. */
  verifiedPhone: string | null;
}

declare global {
  // Express merges this namespace into its Request type.
  namespace Express {
    interface Request {
      /** Set by `CustomerGuard` / `OptionalCustomerGuard`. */
      customer?: AuthenticatedCustomer;
      /** The `X-Customer-Token` of the current session (for logout). */
      customerToken?: string;
    }
  }
}
