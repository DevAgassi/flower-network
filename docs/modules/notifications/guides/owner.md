---
title: Check that email delivery works
module: notifications
kind: guide
audience: [owner]
---

# Check that email delivery works

The system sends email to customers and staff. After installation, or after the mail settings changed, send a test email to be sure it arrives.

## Send a test email

1. Open **Settings** in the menu.
2. Find the **Test email** block.
3. Press **Send test email**. The message goes to your own address.
4. Wait up to a minute, then open your inbox. Look in the spam folder too.

The screen tells you what happened:

- **The test email is on its way:** it was queued. If nothing arrives, the mail server settings are wrong; ask the person who runs the server to check them.
- **Notifications are turned off on this server:** email sending is disabled, nothing was sent.
- **Could not queue the test email:** try again; if it keeps failing, ask the person who runs the server.

## Check order emails

A customer who leaves an email at checkout gets a mail when the order is confirmed, ready for pickup, handed to the courier, delivered, cancelled, or when the pickup time ran out. Orders without an email get nothing.

1. Place an order on the storefront with an email address.
2. Move it through its steps in the admin (confirm, mark ready, and so on).
3. Open the mailbox of that address. Each step sends one mail, with a button to the order page.

The mail is in the language the customer ordered in. If nothing arrives, check that the storefront address (`STOREFRONT_URL`) is set on the server and ask the person who runs it to look at the mail settings.

## On a local computer

Mail is not sent to real addresses on a local installation. Open http://localhost:8025 (Mailpit) to read every message the system sent, including order mails.
