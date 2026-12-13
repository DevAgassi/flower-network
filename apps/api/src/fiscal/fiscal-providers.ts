import { Inject, Injectable } from '@nestjs/common';
import { FISCAL_PROVIDER, type FiscalProvider } from './fiscal-provider.js';

/**
 * The provider enabled by `FISCAL_PROVIDER` (FSC-01). One register provider
 * runs at a time; `null` means fiscalization is off and nothing is recorded.
 */
@Injectable()
export class FiscalProviders {
  constructor(
    @Inject(FISCAL_PROVIDER) private readonly provider: FiscalProvider | null,
  ) {}

  /** The provider new documents are recorded for; null when off. */
  current(): FiscalProvider | null {
    return this.provider;
  }

  /**
   * The provider that registers a document recorded for `name`; null when
   * it is no longer enabled (the document then waits, see `FiscalRegistrar`).
   */
  get(name: string): FiscalProvider | null {
    return this.provider?.name === name ? this.provider : null;
  }
}
