// A local monobank for development (docs/modules/payments/payments.md):
//   pnpm --filter @flower/api monobank:fake
// Run the API with PAYMENT_PROVIDERS=monobank, any MONOBANK_TOKEN and
// MONOBANK_API_URL set to the printed address.
import { FakeMonobankServer } from './fake-monobank-server.ts';

const PORT = 3190;

const server = new FakeMonobankServer(null);
await server.listen(PORT);
console.log(`Fake monobank: MONOBANK_API_URL=${server.url}`);
