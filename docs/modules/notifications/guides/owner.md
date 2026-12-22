---
title: Check that messages reach customers
module: notifications
kind: guide
audience: [owner]
---

# Check that messages reach customers

The system writes to customers by email and, when the server is set up for it, by Viber or SMS. After installation, or after the mail settings changed, send a test email to be sure it arrives.

## Send a test email

1. Open **Settings** in the menu.
2. Find the **Test email** block.
3. Press **Send test email**. The message goes to your own address.
4. Wait up to a minute, then open your inbox. Look in the spam folder too.

The screen tells you what happened:

- **The test email is on its way:** it was queued. If nothing arrives, the mail server settings are wrong; ask the person who runs the server to check them.
- **Email is turned off on this server:** nothing was sent.
- **Could not queue the test email:** try again; if it keeps failing, ask the person who runs the server.

## Send a test SMS or Viber message

1. On the same page find **Test SMS or Viber message**.
2. Type a mobile number, for example your own, and press **Send test message**. It costs as much as a normal message.
3. Wait up to a few minutes. With Viber turned on, the message comes to Viber first; if Viber does not deliver it within 2 minutes, an SMS comes instead.

If the screen says the message is on its way and the phone stays silent, open your TurboSMS account: check the balance, the token, and that the sender name is active.

## What customers get on the phone

- One message goes over one channel. Whether email or the phone comes first is a setting of the server.
- An order paid in the store without an email gets no message when it is placed: anyone can type any number. The first message comes when your staff mark it ready or hand it to the courier. An order paid online gets its confirmation at once.
- From 21:00 to 08:00 only urgent messages go out: payment received, on its way, delivered. The others wait until 08:00.
- Fiscal receipts go by email only.
- When messages to phones are on, customers can sign in to their account by phone: they get a message with a link, at any hour. Each one costs you a message. One number gets at most 5 in 24 hours, and the whole site sends a limited number per hour (200, a setting of the server).

If you register your Viber texts with TurboSMS as templates, register the sign-in text too, in every language of the site. Otherwise TurboSMS refuses it, and customers cannot sign in by phone.

## Check order emails

A customer who leaves an email at checkout gets a mail when the order is confirmed, ready for pickup, handed to the courier, delivered, cancelled, or when the pickup time ran out. Without an email the message goes to the phone, if messages to phones are turned on.

1. Place an order on the storefront with an email address.
2. Move it through its steps in the admin (confirm, mark ready, and so on).
3. Open the mailbox of that address. Each step sends one mail, with a button to the order page.

The mail is in the language the customer ordered in. If nothing arrives, check that the storefront address (`STOREFRONT_URL`) is set on the server and ask the person who runs it to look at the mail settings.

## On a local computer

Mail is not sent to real addresses on a local installation. Open http://localhost:8025 (Mailpit) to read every message the system sent, including order mails. SMS and Viber messages appear there too, addressed to `<number>@phone.invalid`.
