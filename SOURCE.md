# Source mapping

Reference revision: `219d7dc979278f850fe0efd83c5e11eee26c3217` of `george-mcintyre/totalsculpt` (the totalsculpt.com web monorepo). Paths below are relative to that repository's root.

The source keeps its bookings in Google Calendar only (`web/apps/beauty-center/src/lib/google-calendar.ts`). This component gives the same three calendar operations over the shop's own records store, so a shop needs no outside account; google-calendar is the extraction of the Google side.

- `implementation/server/calendar.ts` <- the calendar operations of `web/apps/beauty-center/src/lib/google-calendar.ts` and their callers:
  - `busy` <- `fetchBusyBlocks` (`:45-92`): calendars without an id are left out with a warning (`:56-64`), none left gives null (`:66-69`), a failure is logged and gives null (`:88-91`); the overlap rule, a block that only touches the range is not busy, is `hasOverlap` (`:134-145`); callers go ahead when it is null: `isSlotStillFree` (`:147-161`), `web/apps/beauty-center/src/app/api/reserve/route.ts:260-272`;
  - `createEvent` <- `createBookingEvent` (`:224-383`): no calendar gives null (`:249-254`), the id, link and calendar returned (`:374-378`), a failure logged and null (`:379-382`); the caller keeps the id and calendar on the reservation: `web/apps/beauty-center/src/lib/reservation-fulfilment.ts:47-66`, `web/apps/beauty-center/src/lib/collections.ts:79,91`;
  - `deleteEvent` <- `deleteBookingEvent` (`:385-402`): no calendar gives false (`:389-392`), a failure is logged and false (`:398-401`); the caller: `web/apps/beauty-center/src/app/api/reservations/cancel/route.ts:144-150`.
  - Generalised: events are documents in a records collection (`calendarEvents`, the `collection` setting) instead of Google Calendar, in the shape both calendar components keep (`interfaces/calendar-event.schema.json`); calendars are names the caller passes instead of three environment variables (`:16-18`); busy blocks are cut to the range, sorted and in UTC; a delete names its calendar; arguments outside their shape throw `RangeError`; without a store, or with `simulate`, the events stay in the server process.
  - Left behind: the Google client and service account (google-calendar's); the event title and description lines (`:274-352`), which reservations writes; the free slots of a day (`:94-222`, appointment-slots); the Madrid offset (`:29-43`, opening-hours).
- `implementation/server/ics.ts`: new, not in the source (the owner saw bookings in Google Calendar there); RFC 5545: content lines folded at 75 octets (3.1), UTC date-times (3.3.5), escaped text (3.3.11), and VEVENT with UID, DTSTAMP, DTSTART, DTEND, SUMMARY and DESCRIPTION (3.6.1).
- `implementation/server/settings.ts`: new; the settings template clod renders at install.
- `implementation/server/index.ts`: new; the entry module.
- `tests/web.test.ts`: new; the source's rules it repeats are named in the test names.
- `tests/fixtures/records.ts`: a byte copy of memory-records' `implementation/server/engine.ts`, the records store the tests use.
- `examples/consumer.ts`: new.
