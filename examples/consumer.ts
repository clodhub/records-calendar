import { createCalendar } from "../implementation/server/index.ts";

// Example Shop books a service on its own calendar, reads the day's busy times and the owner's iCalendar feed, then cancels.
export async function bookAndCancel(records?: { collection(name: string): unknown }) {
  const calendar = createCalendar({ records });
  const day = { from: "2026-06-02T00:00:00.000Z", to: "2026-06-03T00:00:00.000Z" };
  const identity = { calendar: "bookings", clientReference: "example-installation/example-booking" };
  const reference = calendar.eventReference(identity);
  const booking = await calendar.createEvent({
    ...identity,
    start: "2026-06-02T08:00:00.000Z",
    end: "2026-06-02T09:00:00.000Z",
    summary: "Example service 1 - Sam P.",
    description: "Client: Sam P.\nEmail: sam@example.com",
    timeZone: "Europe/Madrid",
  });
  if (booking?.status !== "active") throw new Error("the booking is not active");
  const busy = await calendar.busy({ calendars: ["bookings"], ...day });
  const feed = await calendar.ics("bookings", day.from, day.to);
  const cancelled = await calendar.deleteEvent(reference);
  return { busy, feed, cancelled };
}
