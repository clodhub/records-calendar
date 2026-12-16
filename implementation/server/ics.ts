// iCalendar text (RFC 5545) of one calendar's events: CRLF line ends, lines folded at 75 octets, UTC times, escaped text.
import type { CalendarEvent } from "./calendar.ts";

const encoder = new TextEncoder();

// A TEXT value (RFC 5545 3.3.11): backslash, semicolon, comma and line breaks escaped; other control characters dropped.
export function escapeText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

// A content line as lines of at most 75 octets, each continuation starting with a space (RFC 5545 3.1); a character is never split.
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (octets + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = "";
      octets = 0;
    }
    current += character;
    octets += size;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

// A date and time in UTC (RFC 5545 3.3.5, form 2), such as 20260505T090000Z.
export function utcDateTime(instant: Date): string {
  return instant.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
}

export function icsCalendar(name: string, events: readonly CalendarEvent[]): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//clodhub//records-calendar//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${escapeText(name)}`];
  const ordered = [...events].sort((a, b) =>
    Date.parse(a.start) - Date.parse(b.start) || Date.parse(a.end) - Date.parse(b.end) || (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
  for (const event of ordered) {
    lines.push("BEGIN:VEVENT", `UID:${escapeText(event._id)}`, `DTSTAMP:${utcDateTime(new Date(event.createdAt))}`, `DTSTART:${utcDateTime(new Date(event.start))}`,
      `DTEND:${utcDateTime(new Date(event.end))}`, `SUMMARY:${escapeText(event.summary)}`);
    if (event.description !== "") lines.push(`DESCRIPTION:${escapeText(event.description)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
