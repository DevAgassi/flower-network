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

## On a local computer

Mail is not sent to real addresses on a local installation. Open http://localhost:8025 (Mailpit) to read every message the system sent.
