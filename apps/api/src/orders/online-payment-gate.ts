import { Injectable } from '@nestjs/common';

/**
 * Whether a new order may choose `online` payment. The payments module
 * imports this one, so it registers the check here (a provider accepts the
 * network currency) instead of orders reading the payment config. Nothing
 * registered = online payment off.
 */
@Injectable()
export class OnlinePaymentGate {
  private check: (() => Promise<boolean>) | null = null;

  register(check: () => Promise<boolean>): void {
    this.check = check;
  }

  async available(): Promise<boolean> {
    return this.check ? this.check() : false;
  }
}
