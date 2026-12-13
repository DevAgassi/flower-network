---
title: Connect Checkbox
module: fiscal
kind: guide
audience: [owner, admin]
---

# Connect Checkbox

[Checkbox](https://checkbox.ua) is the software cash register (PRRO) service the app can register receipts with. Until it is connected, the app runs with fiscalization off or with a test stand-in whose numbers are not real. Connecting it needs a developer or whoever manages the server settings: the values below are server settings, not an admin screen.

## Prepare at Checkbox

1. **A register for each store** and **one more for online sales.** Each register has its own licence key.
2. **A cashier for each register,** never one cashier for two registers: Checkbox allows a cashier only one open shift. Give each cashier a signing key stored on the Checkbox server (the business's seal key is fine), so the app can sign without a file.
3. Note for each cashier a **PIN code**, or a **login and password**.
4. For a test run, ask Checkbox for a **test environment** and its web address.

A store without a register is simply not fiscalized: its cash shifts create no fiscal documents.

## Find a store's id

The settings name a store by its id. Open the store in the admin (**Locations**, then the store): the id is the last part of the page address, `/locations/<id>`. When fiscalization with Checkbox starts, the app also logs a warning that lists active stores without a register, each as `name (id)`.

## Write the settings

All three are server settings ([configuration](../../platform/configuration.md)). Never put real keys in documents, chats or the repository.

- `CHECKBOX_REGISTERS`: one JSON object. The key is `online` or a store id; the value is the licence key plus a PIN code, or a login and a password.

  ```json
  {
    "online": { "licenseKey": "<licence key>", "pinCode": "<pin>" },
    "<store id>": {
      "licenseKey": "<licence key>",
      "login": "<login>",
      "password": "<password>"
    }
  }
  ```

  The `online` entry is required while online payment is on.

- `CHECKBOX_TAX_CODES`: the tax codes printed on the goods, at most two, separated by commas. Leave it empty for a business that does not pay VAT. Ask your accountant which codes to use.
- `CHECKBOX_API_URL`: leave it unset for the real service. For the test environment, use the address Checkbox gave you.

## Switch on

Set `FISCAL_PROVIDER=checkbox` last, and only when **no fiscal document is waiting**: open **Fiscal documents**, filter by state **Pending** and make sure the list is empty for every store and for the online register. A shift keeps the provider it opened with, so a switch with open shifts leaves them on the old provider; close the cash shifts first, then switch, then open new ones. Then restart the API.

The app refuses to start when the settings are wrong:

- `CHECKBOX_REGISTERS` is missing or not valid JSON, a key is not `online` or a store id, or a register lacks its licence key or its PIN (or login and password);
- there is no `online` register while online payment is on;
- the network currency is not UAH: Checkbox registers hryvnias only.

A warning in the log, **Active stores without a Checkbox register are not fiscalized**, is not an error: it names the stores that will sell without fiscal receipts. Add their registers if that is not intended.

## Check the first documents

1. Open a cash shift in a store with a register, sell something (cash, then card), refund it, move some cash out and close the shift.
2. Open **Fiscal documents** and filter by that store. Every document should become **Registered** within a minute, with a real fiscal number (not starting with `STUB-`). The sale and return receipts have a link to the tax service's check page.
3. Make a test online payment and refund, and filter by **Online register**.
4. Compare the shift's Z-report number with the one in the Checkbox dashboard.

## When a document does not register

- **Pending for long.** The app keeps trying, first every 30 seconds, later every 10 minutes at most, and later documents of the same register wait. Read the error shown on the document: Checkbox may be down, the credentials may have changed, or a shift could not be opened. Fix the cause (for example the password in the settings, then restart the API) and the queue goes on by itself.
- **Failed.** Checkbox refused that one document. The rest of the register goes on. The error says why. It cannot be retried from the admin yet: sort it out with Checkbox support and the accountant, since the sale is already paid but has no fiscal receipt.
- **A shift left open at Checkbox.** If a shift close failed, the app closes the old shift (with its own Z-report) when the next shift opens. Checkbox also closes any shift itself after 23 hours 30 minutes, so a till left open never passes the legal 24 hours; the next receipt opens a new Checkbox shift.
