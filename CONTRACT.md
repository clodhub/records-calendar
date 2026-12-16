# Records calendar component

## Purpose and facilities
The web shop books appointments into calendars and asks them which times are taken. This component is the shop's own calendar: each booking is an event document in the records store the shop already has, so it needs no outside account. Calendars are names the owner chooses, such as `bookings` and `travel`. `busy` gives the times taken within a range, cut to it and in time order; `createEvent` and `deleteEvent` add and remove bookings; `ics` writes one calendar's events as iCalendar text (RFC 5545), which the storefront serves at a secret address so the owner sees the bookings in any calendar application. It implements the calendar class, as google-calendar does, and both keep events in the same document shape (`interfaces/calendar-event.schema.json`), so a shop moves between the two with its events.

Facilities: `calendar` (Events on calendars the owner names, busy times within a range and deletion, kept in the shop's records store); `ics-feed` (One calendar's events as iCalendar text (RFC 5545), for subscribing from a calendar application).

## User inputs
`collection` names the records collection that holds the events (default `calendarEvents`, the name google-calendar uses for its copies). `privateKey` is part of the calendar class and is not used here.

- `privateKey` (string, identifier; optional; secret, supplied only by reference)
- `collection` (string, identifier; optional; default `calendarEvents`)

## Artefacts and dependencies
`component.json` maps every `implementation/` source into `components/records-calendar/`:

- `implementation/server/calendar.ts` -> `components/records-calendar/server/calendar.ts`
- `implementation/server/ics.ts` -> `components/records-calendar/server/ics.ts`
- `implementation/server/recovery.ts` -> `components/records-calendar/server/recovery.ts`
- `implementation/server/index.ts` -> `components/records-calendar/server/index.ts`
- `implementation/server/settings.ts` -> `components/records-calendar/server/settings.ts`

Dependencies: none.
`tools.lock.json` pins verification tools: node 26.5. Licence: `Apache-2.0` (`LICENCE`, `NOTICE`).

## Provided interfaces
- `interfaces/calendar.json` defines `calendar` (com.clodhub/calendar) version 1.1.0.

## Required interfaces
- `records` (com.clodhub/records) version 1.0.0, supplied by the recipe or application (optional; may stay unconnected).

## Integration
Use `createCalendar({records})` with shared durable records for hosted applications. Date arguments and stored instants use `YYYY-MM-DDTHH:mm:ss.sssZ` in Coordinated Universal Time. Persist `clientReference` and the complete event before creation; repeated creation resolves the same identifier, while changed payloads throw `CalendarConflictError` with code `CONFLICT`. Results include `status: active|deleted`; only active events authorize confirmation. Deletion retains a marker and returns true for confirmed absence, including repeated deletion. Unavailable operations return null or false and do not authorize booking. Serve calendar feeds only at protected addresses.

Persist `calendar.eventReference({calendar,clientReference})` before creation. Deletion stores a marker even for an absent event; later creation returns deleted without inserting an event.

## Visual definition and connected examples
`visual/definition.json` maps its ports to the provided and required interfaces. `visual/examples/connected.json` connects the component to an illustrative application consumer. Both image formats and a text description are retained under `visual/output/`.

## Infrastructure
No service or account: the events are documents in the shop's records store, about half a kilobyte each, with one index on calendar and end time that the component creates on first use. Load and storage are the records store's.

## Verification
Verification commands are declared in `component.json`; no tests or reviews were run for these changes.

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)

## Scenarios and presentation
A small shop takes bookings online: each booking lands in `bookings` in its records store, and the owner's phone shows them through the iCalendar subscription. Home visits book into `travel` as well, so the travel time is busy too. A shop without a Google account starts here; one that used google-calendar keeps the copies it made and goes on here with them.

## Updates and removal
Event documents follow `interfaces/calendar-event.schema.json`, including canonical instant strings, creation references and deletion markers. Removing the component leaves the records collection intact.
