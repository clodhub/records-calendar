import { createCalendar } from "../implementation/server/index.ts";

// Example Studio books a treatment on its own calendar, reads the day's busy times and the owner's iCalendar feed, then cancels.
export async function bookAndCancel(records?: { collection(name: string): unknown }) {
  const calendar = createCalendar({ records });
  const day = { from: new Date("2026-06-02T00:00:00Z"), to: new Date("2026-06-03T00:00:00Z") };
  const booking = await calendar.createEvent({
    calendar: "bookings",
    start: new Date("2026-06-02T08:00:00Z"),
    end: new Date("2026-06-02T09:00:00Z"),
    summary: "Relaxing Massage - Sam P.",
    description: "Client: Sam P.\nEmail: sam@example.com",
    timeZone: "Europe/Madrid",
  });
  if (booking === null) throw new Error("the booking was not kept");
  const busy = await calendar.busy({ calendars: ["bookings"], ...day });
  const feed = await calendar.ics("bookings", day.from, day.to);
  const cancelled = await calendar.deleteEvent({ calendar: booking.calendar, id: booking.id });
  return { busy, feed, cancelled };
}
