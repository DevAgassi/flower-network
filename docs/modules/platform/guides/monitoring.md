---
title: Watch the server
module: platform
kind: guide
audience: [owner]
---

# Watch the server

Open **Monitoring** in the menu, after **Settings**. The page shows whether every service of the system works, how busy the server is and whether there is a problem. Only the owner has access, because the page can show addresses of customers in the local mail.

The page updates itself: services and mail every 15 seconds, charts and alerts every 30 seconds. Press **Refresh** to do it now.

## Services

Each box is one service. A green dot means that it answered just now, and the time shows how fast. A red dot and **Down** mean that it did not answer within three seconds. Point at a box to read what the service is for.

Press the arrow in the box to open the service in a new tab. The database, Redis and the event queue have no page of their own; for the database, open **pgAdmin**.

Grafana and the file storage ask for a login. Press the key beside the arrow to see it, and press a line to copy it. The other services open without one. If the password of Grafana was changed in Grafana itself, the page still shows the one from the settings.

On the production server there are no arrows and no keys: the services are closed from the internet on purpose. The person who looks after the server opens them [through SSH](../runbook.md#logs-and-charts).

## Alerts

Prometheus checks rules, for example whether the stock figures agree with each other.

- **Quiet:** all is well.
- **Checking:** something looks wrong, but it has not lasted long enough to be sure.
- **Problem:** act on it. The text beside the rule says what it means.

A red box **No alert rule is loaded** means that nobody watches for problems. On your own computer run `docker compose up -d prometheus` in the project folder.

Alerts are shown on this page only. Nobody gets a message about them yet.

## Load

Choose the period: **1 hour**, **6 hours**, **24 hours** or **7 days**. Point at a chart to see the exact figures. A gap in a line means that nothing was measured then, for example because the server was off.

| Chart                      | What it shows                                                                         | When to worry                                 |
| -------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------- |
| **Requests per second**    | How often the site, the admin and the counter ask the server                          | It drops to zero during working hours         |
| **Share of server errors** | Requests that failed because of the server                                            | It stays above zero                           |
| **Response time**          | How fast half of the requests, and 95% of them, are answered                          | It grows and does not come back               |
| **Event queue**            | Work that waits to be done, such as mail, and work that failed for good               | **Waiting** keeps growing, or anything failed |
| **Memory**                 | Memory of the API and of the worker, the process that does the work in the background | It grows for days without falling             |
| **Event loop lag**         | How long a process is too busy to take the next task                                  | It stays above 100 ms                         |

**Metrics sources** lists the processes the figures come from: their state right now and how long it has lasted, for example **Down**, 1 h 40 min. **At least** means that the state did not change during the last seven days, or since the measurements began. On your own computer **worker** is usually **Down**: there the API does its work.

## Local mail

On a computer used for development no mail goes to real people. It is caught by Mailpit, and the latest ten messages are listed here. Press the subject to read the message. The list is not shown on the production server.
