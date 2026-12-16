# Records calendar instructions

## For the agent
Select this component for the calendar slot unless the owner wants the bookings in Google Calendar; the recipe's calendar job chooses it as the profile `shop`. Connect the records store to its optional `records` port and leave `collection` at its default. Give reservations the calendar names to book into and to check (for example `bookings`, and `travel` for home visits). Leave `privateKey` unset: it is not used.

- Select package `pkg:clod/com.clodhub/records-calendar` at the version declared in `component.json`.
- Pass canonical instant strings and persist an immutable `clientReference` before creation. Reuse its exact payload; only an active result authorizes confirmation.
- Connect shared durable records for hosted deployments. Retain deletion markers and never retry creation after recording deletion intent.
- Persist `calendar.eventReference({calendar,clientReference})` before creation; deleting an absent event still retains its marker.
- Settings to configure:
  - `privateKey` (string, identifier; optional; secret, supplied only by reference)
  - `collection` (string, identifier; optional; default `calendarEvents`)
- Connect the provided `calendar` (com.clodhub/calendar 1.1.0) to the consumer that needs it.
- Connect `records` from the records slot. It is optional: without it the events stay in the server process and are lost on restart.
- Secrets are given by reference (`secretRef`) only, never by value; this component has none it uses.

## For the developer
Nothing to supply. Serve the feed at a secret address, for example `GET /calendar/<long random part>.ics` answering `await calendar.ics("bookings", from, to)` with `Content-Type: text/calendar; charset=utf-8`, and give the owner that address to subscribe to (Google Calendar: Other calendars, From URL; Apple Calendar: File, New Calendar Subscription). To move to google-calendar, first import the feed's text into the Google calendar as a file (google-calendar reads busy times from Google only), then switch.

## How to check
From the component directory:

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)
- The calendar class's own suite runs in review: `node classes/calendar-class/check.mjs` (simulated mode).
- `python3 -m clod review <digest> --store STORE --policy POLICY --trusted --allow-network` runs the packaged checks.
