// A local WayForPay for development (docs/modules/payments/payments.md):
//   pnpm --filter @flower/api wayforpay:fake
// Run the API with PAYMENT_PROVIDERS=wayforpay and the printed variables.
import { FakeWayForPayServer } from './fake-wayforpay-server.ts';

const PORT = 3191;

const server = new FakeWayForPayServer('fake_shop', 'fake-secret');
await server.listen(PORT);
console.log(`Fake WayForPay:
  WAYFORPAY_MERCHANT_ACCOUNT=fake_shop
  WAYFORPAY_SECRET_KEY=fake-secret
  WAYFORPAY_API_URL=${server.apiUrl}
  WAYFORPAY_PAY_URL=${server.payUrl}`);
