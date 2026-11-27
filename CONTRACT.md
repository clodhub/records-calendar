# Records calendar component

## Purpose and facilities
The web shop books treatments into calendars and asks them which times are taken. This component is the shop's own calendar: each booking is an event document in the records store the shop already has, so it needs no outside account. Calendars are names the owner chooses, such as `bookings` and `travel`. `busy` gives the times taken within a range, cut to it and in time order; `createEvent` and `deleteEvent` add and remove bookings; `ics` writes one calendar's events as iCalendar text (RFC 5545), which the storefront serves at a secret address so the owner sees the bookings in any calendar application. It implements the calendar class, as google-calendar does, and both keep events in the same document shape (`interfaces/calendar-event.schema.json`), so a shop moves between the two with its events.

Facilities: `calendar` (Events on calendars the owner names, busy times within a range and deletion, kept in the shop's records store); `ics-feed` (One calendar's events as iCalendar text (RFC 5545), for subscribing from a calendar application).

## User inputs
`collection` names the records collection that holds the events (default `calendarEvents`, the name google-calendar uses for its copies). `privateKey` is part of the calendar class and is not used here.

- `privateKey` (string, identifier; optional; secret, supplied only by reference)
- `collection` (string, identifier; optional; default `calendarEvents`)

## Artefacts and dependencies
`component.json` maps every `implementation/` source into `components/records-calendar/`:

- `implementation/server/calendar.ts` -> `components/records-calendar/server/calendar.ts`
- `implementation/server/ics.ts` -> `components/records-calendar/server/ics.ts`
- `implementation/server/index.ts` -> `components/records-calendar/server/index.ts`
- `implementation/server/settings.ts` -> `components/records-calendar/server/settings.ts`

Dependencies: none.
`tools.lock.json` pins verification tools: node 26.5. Licence: `Apache-2.0` (`LICENCE`, `NOTICE`).

## Provided interfaces
- `interfaces/calendar.json` defines `calendar` (com.clodhub/calendar) version 1.0.0.

## Required interfaces
- `records` (com.clodhub/records) version 1.0.0, supplied by the recipe or application (optional; may stay unconnected).

## Integration
Server only. The application creates the calendar once per process with `createCalendar({ records })`, passing the store it opened for the records slot, and gives it to reservations with the calendar names to book into and to check (for example `calendars: { bookings: "bookings", travel: "travel", busy: ["bookings", "travel"] }`). Without a store, and with `simulate: true`, the events stay in the server process and are lost on restart: for trials and tests. Every operation fails open: when the store cannot be reached, `busy` and `createEvent` give null, `deleteEvent` false and `ics` null, each logged, and reservations goes ahead. Arguments outside their shape (a calendar list that is not a list, an end before its start, an unknown time zone) throw `RangeError`. The feed: the storefront answers a request for an address with a long random part (the feed holds client names) with `await calendar.ics("bookings", from, to)` and the content type `text/calendar; charset=utf-8`, for example for 30 days back to a year ahead.

## Visual definition and connected examples
`visual/definition.json` maps its ports to the provided and required interfaces. `visual/examples/connected.json` connects the component to an illustrative application consumer. Both image formats and a text description are retained under `visual/output/`.

## Infrastructure
No service or account: the events are documents in the shop's records store, about half a kilobyte each, with one index on calendar and end time that the component creates on first use. Load and storage are the records store's.

## Verification
`tests/web.test.ts` checks the settings template and its defaults, busy blocks cut to the range with touching events left out (the source's overlap rule), events in the process without a store, the stored documents against `interfaces/calendar-event.schema.json` and their index, busy over several calendars and days, calendars without names, deletes of another calendar's and of unknown events, a failing store (fail open, logged), the index tried again after a failure, simulated mode, argument errors, iCalendar escaping, folding at 75 octets and UTC times, an exact feed, the move to another store by export and import, copies written by google-calendar taken over, and the example. The calendar class's own suite (`classes/calendar-class/check.mjs`) checks the shared contract in simulated mode, including the feed.

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)

## Scenarios and presentation
A small studio books massages online: each booking lands in `bookings` in its records store, and the owner's phone shows them through the iCalendar subscription. Home visits book into `travel` as well, so the travel time is busy too. A shop without a Google account starts here; one that used google-calendar keeps the copies it made and goes on here with them.

## Updates and removal
Patch updates replace the files only; the event documents follow `interfaces/calendar-event.schema.json`, which every version reads. Removing the component leaves the events collection in the records store.
