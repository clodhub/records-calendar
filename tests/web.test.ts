import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createCalendar, DEFAULT_SETTINGS, EVENTS_COLLECTION, installedSettings, settingsFrom, type CalendarEvent } from "../implementation/server/index.ts";
import { busyBlocks } from "../implementation/server/calendar.ts";
import { escapeText, foldLine, icsCalendar, utcDateTime } from "../implementation/server/ics.ts";
import { createStore } from "./fixtures/records.ts";
import { importRendered, placeholders } from "./render.ts";
import { bookAndCancel } from "../examples/consumer.ts";

const template = new URL("../implementation/server/settings.ts", import.meta.url);
const at = (time: string, day = "05") => new Date(`2026-05-${day}T${time}:00.000Z`);
const block = (start: string, end: string, day = "05") => ({ start: at(start, day).toISOString(), end: at(end, day).toISOString() });
const day = { from: at("00:00"), to: at("00:00", "06") };
const now = () => new Date("2026-05-01T12:30:00.000Z");
const event = (fields: Record<string, unknown> = {}) => ({
  calendar: "bookings", start: at("09:00"), end: at("10:00"), summary: "Relaxing Massage - Sam P.", description: "Client: Sam P.",
  timeZone: "Europe/Madrid", ...fields,
}) as never;
let collections = 0;
const fresh = () => ({ collection: `testEvents${++collections}` });

async function captured<T>(action: () => Promise<T>): Promise<{ value: T; logged: string[] }> {
  const saved = { warn: console.warn, error: console.error };
  const logged: string[] = [];
  console.warn = console.error = (...parts: unknown[]) => logged.push(parts.map(String).join(" "));
  try {
    return { value: await action(), logged };
  } finally {
    Object.assign(console, saved);
  }
}

test("the settings template names only declared plain settings and renders to the defaults", async () => {
  assert.deepEqual(placeholders(template), ["collection"]);
  // The default declared in authoring/spec.json collect.
  const rendered = await importRendered<{ rawSettings: Record<string, string> }>(template, { collection: "calendarEvents" });
  assert.deepEqual(rendered.rawSettings, { collection: "calendarEvents" });
  assert.deepEqual(settingsFrom(rendered.rawSettings), DEFAULT_SETTINGS);
  assert.deepEqual(installedSettings(), DEFAULT_SETTINGS);
  assert.equal(DEFAULT_SETTINGS.collection, EVENTS_COLLECTION);
  assert.deepEqual(settingsFrom({ collection: "{{collection}}" }), DEFAULT_SETTINGS);
  assert.deepEqual(settingsFrom({ collection: "studio_events" }), { collection: "studio_events" });
  for (const collection of ["studio-events", "1events", "", 5]) assert.throws(() => settingsFrom({ collection }), RangeError);
  assert.throws(() => createCalendar({ settings: { collection: "no spaces" } }), RangeError);
  assert.throws(() => createCalendar({ records: {} as never }), RangeError);
});

test("busy blocks are cut to the range and sorted; an event that only touches it is not busy", () => {
  const events = [
    { start: at("15:00"), end: at("16:00") },
    { start: at("08:30"), end: at("09:30") },
    { start: at("08:30"), end: at("09:00") },
    { start: at("06:00"), end: at("08:00") },
    { start: at("18:00"), end: at("19:00") },
  ];
  assert.deepEqual(busyBlocks(events, at("08:00"), at("18:00")),
    [block("08:30", "09:00"), block("08:30", "09:30"), block("15:00", "16:00")]);
  assert.deepEqual(busyBlocks(events, at("09:00"), at("15:30")), [block("09:00", "09:30"), block("15:00", "15:30")]);
  assert.deepEqual(busyBlocks([], at("08:00"), at("18:00")), []);
});

test("without a store the events stay in the process, shared by every calendar with the same collection", async () => {
  const settings = fresh();
  const calendar = createCalendar({ settings, now });
  assert.equal(calendar.kind, "records");
  const created = await calendar.createEvent(event());
  assert.deepEqual(Object.keys(created ?? {}).sort(), ["calendar", "id", "link"]);
  assert.match(created!.id, /^[0-9a-f-]{36}$/);
  assert.equal(created!.link, null);
  assert.equal(created!.calendar, "bookings");
  assert.deepEqual(await createCalendar({ settings }).busy({ calendars: ["bookings"], ...day }), [block("09:00", "10:00")]);
  assert.deepEqual(await createCalendar({ settings: fresh() }).busy({ calendars: ["bookings"], ...day }), []);
  assert.equal(await createCalendar({ settings }).deleteEvent({ calendar: "bookings", id: created!.id }), true);
  assert.deepEqual(await calendar.busy({ calendars: ["bookings"], ...day }), []);
});

test("events are documents of the records collection in the shape of calendar-event.schema.json, with an index for busy queries", async () => {
  const store = createStore({ now });
  const calendar = createCalendar({ records: store, now });
  const created = await calendar.createEvent(event({ timeZone: "europe/madrid", description: "Client: Sam P.\nPhone: +44 20 7946 0000" }));
  const documents = await store.collection(EVENTS_COLLECTION).find({});
  assert.deepEqual(documents, [{
    _id: created!.id, calendar: "bookings", start: at("09:00"), end: at("10:00"), summary: "Relaxing Massage - Sam P.",
    description: "Client: Sam P.\nPhone: +44 20 7946 0000", timeZone: "Europe/Madrid", createdAt: now(),
  }]);
  assert.deepEqual((await store.collection(EVENTS_COLLECTION).listIndexes()).map((index) => index.key), [{ calendar: 1, end: 1 }]);
  const schema = JSON.parse(readFileSync(new URL("../interfaces/calendar-event.schema.json", import.meta.url), "utf8"));
  const line = store.exportAll().trim().split("\n").map((text) => JSON.parse(text)).find((item) => item.document);
  assert.equal(line.collection, EVENTS_COLLECTION);
  assert.deepEqual(Object.keys(line.document).sort(), [...schema.required].sort());
  for (const key of Object.keys(line.document)) assert.ok(key in schema.properties, key);
  for (const key of ["start", "end", "createdAt"]) assert.deepEqual(Object.keys(line.document[key]), ["$date"]);
  const other = createCalendar({ records: store, settings: { collection: "studioEvents" } });
  await other.createEvent(event());
  assert.equal(await store.collection("studioEvents").countDocuments({}), 1);
  assert.equal(await store.collection(EVENTS_COLLECTION).countDocuments({}), 1);
});

test("busy reads the store: blocks of the named calendars overlapping the range", async () => {
  const store = createStore({ now });
  const calendar = createCalendar({ records: store, now });
  for (const [calendarName, start, end, date] of [["bookings", "09:00", "10:00", "05"], ["bookings", "23:30", "23:59", "04"],
    ["travel", "08:00", "09:15", "05"], ["bookings", "11:00", "12:00", "06"], ["room-2", "09:30", "11:00", "05"]]) {
    await calendar.createEvent(event({ calendar: calendarName, start: at(start, date), end: at(end, date) }));
  }
  assert.deepEqual(await calendar.busy({ calendars: ["bookings", "travel"], ...day }), [block("08:00", "09:15"), block("09:00", "10:00")]);
  assert.deepEqual(await calendar.busy({ calendars: ["bookings", "bookings"], ...day }), [block("09:00", "10:00")]);
  assert.deepEqual(await calendar.busy({ calendars: ["room-2"], from: at("10:00"), to: at("18:00") }), [block("10:00", "11:00")]);
  assert.deepEqual(await calendar.busy({ calendars: ["bookings"], from: at("10:00"), to: at("11:00", "06") }), []);
  assert.deepEqual(await calendar.busy({ calendars: ["holidays"], ...day }), []);
  // An empty list asks nothing of the store.
  const unreachable = createCalendar({ records: { collection() { throw new Error("not reached"); } } });
  assert.deepEqual(await unreachable.busy({ calendars: [], ...day }), []);
});

test("a calendar without a name is left out, and with none the query is null", async () => {
  const calendar = createCalendar({ settings: fresh() });
  await calendar.createEvent(event());
  const some = await captured(() => calendar.busy({ calendars: ["", "bookings", 7 as never], ...day }));
  assert.deepEqual(some.value, [block("09:00", "10:00")]);
  assert.equal(some.logged.length, 1);
  const none = await captured(() => calendar.busy({ calendars: ["", " "], ...day }));
  assert.equal(none.value, null);
  assert.equal(none.logged.length, 2);
  const unnamed = await captured(() => calendar.createEvent(event({ calendar: "" })));
  assert.equal(unnamed.value, null);
  assert.ok(unnamed.logged[0].includes("no calendar"));
  assert.equal((await captured(() => calendar.deleteEvent({ calendar: "bookings", id: "" }))).value, false);
});

test("deleting removes only that calendar's event; unknown and repeated deletes are false", async () => {
  const store = createStore({ now });
  const calendar = createCalendar({ records: store });
  const massage = await calendar.createEvent(event());
  const travel = await calendar.createEvent(event({ calendar: "travel", start: at("08:00"), end: at("09:00") }));
  assert.equal(await calendar.deleteEvent({ calendar: "travel", id: massage!.id }), false);
  assert.equal(await calendar.deleteEvent({ calendar: "bookings", id: "0b6c3a52-2a43-4c38-9d1f-000000000000" }), false);
  assert.equal(await calendar.deleteEvent({ calendar: "bookings", id: massage!.id }), true);
  assert.equal(await calendar.deleteEvent({ calendar: "bookings", id: massage!.id }), false);
  assert.deepEqual(await calendar.busy({ calendars: ["bookings", "travel"], ...day }), [block("08:00", "09:00")]);
  assert.equal(await calendar.deleteEvent({ calendar: travel!.calendar, id: travel!.id }), true);
  assert.equal(await store.collection(EVENTS_COLLECTION).countDocuments({}), 0);
});

test("a store failure is logged and the calendar fails open: busy null, createEvent null, deleteEvent false, ics null", async () => {
  const failure = () => Promise.reject(new Error("store unavailable"));
  const records = { collection: () => ({ insertOne: failure, find: failure, deleteOne: failure, createIndexes: failure }) };
  const calendar = createCalendar({ records });
  for (const [operation, expected] of [
    [() => calendar.busy({ calendars: ["bookings"], ...day }), null],
    [() => calendar.createEvent(event()), null],
    [() => calendar.deleteEvent({ calendar: "bookings", id: "x" }), false],
    [() => calendar.ics("bookings", day.from, day.to), null],
  ] as const) {
    const result = await captured(operation as () => Promise<unknown>);
    assert.equal(result.value, expected);
    assert.equal(result.logged.length, 1);
    assert.ok(result.logged[0].includes("store unavailable"));
  }
});

test("the index is created once per calendar, and again after a failure", async () => {
  const store = createStore({ now });
  let calls = 0;
  let failNext = true;
  const records = {
    collection(name: string) {
      const collection = store.collection(name);
      return {
        ...collection,
        async createIndexes(indexes: Parameters<typeof collection.createIndexes>[0]) {
          calls++;
          if (failNext) {
            failNext = false;
            throw new Error("index not ready");
          }
          return collection.createIndexes(indexes);
        },
      };
    },
  };
  const calendar = createCalendar({ records });
  assert.equal((await captured(() => calendar.createEvent(event()))).value, null);
  assert.notEqual(await calendar.createEvent(event()), null);
  await calendar.busy({ calendars: ["bookings"], ...day });
  await calendar.createEvent(event({ start: at("11:00"), end: at("12:00") }));
  assert.equal(calls, 2);
  assert.equal(await store.collection(EVENTS_COLLECTION).countDocuments({}), 2);
});

test("simulated mode keeps the events in the process and never touches the store", async () => {
  const store = createStore({ now });
  const settings = fresh();
  const calendar = createCalendar({ simulate: true, records: store, settings });
  const created = await calendar.createEvent(event());
  assert.deepEqual(await calendar.busy({ calendars: ["bookings"], ...day }), [block("09:00", "10:00")]);
  assert.equal(await store.collection(settings.collection).countDocuments({}), 0);
  assert.deepEqual(await createCalendar({ simulate: true, settings }).busy({ calendars: ["bookings"], ...day }), [block("09:00", "10:00")]);
  assert.equal(await calendar.deleteEvent({ calendar: "bookings", id: created!.id }), true);
});

test("arguments outside their shape are RangeErrors and keep nothing", async () => {
  const store = createStore({ now });
  const calendar = createCalendar({ records: store });
  await assert.rejects(calendar.busy(null as never), RangeError);
  await assert.rejects(calendar.busy({ calendars: "bookings" as never, ...day }), RangeError);
  await assert.rejects(calendar.busy({ calendars: [], from: day.to, to: day.from }), RangeError);
  await assert.rejects(calendar.busy({ calendars: ["bookings"], from: new Date(Number.NaN), to: day.to }), RangeError);
  await assert.rejects(calendar.createEvent(event({ end: at("08:00") })), RangeError);
  await assert.rejects(calendar.createEvent(event({ start: "2026-05-05T09:00:00Z" })), RangeError);
  await assert.rejects(calendar.createEvent(event({ description: null })), RangeError);
  await assert.rejects(calendar.createEvent(event({ timeZone: "Mars/Olympus_Mons" })), RangeError);
  await assert.rejects(calendar.createEvent(event({ timeZone: "" })), RangeError);
  await assert.rejects(calendar.deleteEvent("x" as never), RangeError);
  await assert.rejects(calendar.ics("bookings", day.from, "2026-05-06" as never), RangeError);
  assert.equal(await store.collection(EVENTS_COLLECTION).countDocuments({}), 0);
});

test("iCalendar text: escaped values, UTC times and lines folded at 75 octets without splitting a character (RFC 5545)", () => {
  assert.equal(escapeText("a\\b; c, d\r\ne\nf\rg\u0007\th"), "a\\\\b\\; c\\, d\\ne\\nf\\ng\th");
  assert.equal(utcDateTime(new Date("2026-05-05T09:00:00.000Z")), "20260505T090000Z");
  assert.equal(utcDateTime(new Date("2026-12-31T23:59:59.999Z")), "20261231T235959Z");
  assert.equal(foldLine("SUMMARY:short"), "SUMMARY:short");
  const exact = "S".repeat(75);
  assert.equal(foldLine(exact), exact);
  for (const line of ["SUMMARY:" + "a".repeat(200), "DESCRIPTION:" + "é".repeat(40), "SUMMARY:" + "🏠".repeat(30) + "x"]) {
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    assert.ok(parts.length > 1);
    for (const part of parts) assert.ok(new TextEncoder().encode(part).length <= 75, part);
    for (const part of parts.slice(1)) assert.ok(part.startsWith(" "));
    assert.equal(folded.replace(/\r\n /g, ""), line);
  }
  assert.deepEqual(foldLine("DESCRIPTION:" + "é".repeat(40)).split("\r\n").map((part) => new TextEncoder().encode(part).length), [74, 19]);
});

test("the feed of one event is exactly this text", () => {
  const kept: CalendarEvent = {
    _id: "6f1c8f5e-3d0a-4c56-9a9e-1b2c3d4e5f60", calendar: "bookings", start: at("09:00"), end: at("10:00"),
    summary: "Relaxing Massage, 60 min; Sam P.", description: "Client: Sam P.\nNotes: back\\neck", timeZone: "Europe/Madrid", createdAt: now(),
  };
  assert.equal(icsCalendar("bookings", [kept]), [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//clodhub//records-calendar//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:bookings",
    "BEGIN:VEVENT", "UID:6f1c8f5e-3d0a-4c56-9a9e-1b2c3d4e5f60", "DTSTAMP:20260501T123000Z", "DTSTART:20260505T090000Z",
    "DTEND:20260505T100000Z", "SUMMARY:Relaxing Massage\\, 60 min\\; Sam P.", "DESCRIPTION:Client: Sam P.\\nNotes: back\\\\neck",
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n"));
  const empty = icsCalendar("travel", [{ ...kept, description: "" }]);
  assert.equal(empty.includes("DESCRIPTION"), false);
});

test("the feed holds one calendar's events that overlap the range, in time order", async () => {
  const calendar = createCalendar({ records: createStore({ now }), now });
  const late = await calendar.createEvent(event({ start: at("15:00"), end: at("16:00"), summary: "Deep Facial - Jo K." }));
  const early = await calendar.createEvent(event());
  await calendar.createEvent(event({ calendar: "travel" }));
  await calendar.createEvent(event({ start: at("09:00", "06"), end: at("10:00", "06") }));
  const text = await calendar.ics("bookings", day.from, day.to);
  const lines = text!.replace(/\r\n /g, "").split("\r\n");
  assert.deepEqual(lines.filter((line) => line.startsWith("UID:")), [`UID:${early!.id}`, `UID:${late!.id}`]);
  assert.ok(text!.endsWith("END:VCALENDAR\r\n"));
  assert.equal((await captured(() => calendar.ics(" ", day.from, day.to))).value, null);
});

test("the events move to another records store with exportAll and importAll (migration.json)", async () => {
  const source = createStore({ now });
  const before = createCalendar({ records: source, now });
  const kept = await before.createEvent(event());
  await before.createEvent(event({ calendar: "travel", start: at("08:00"), end: at("08:45") }));
  const destination = createStore({ now });
  assert.deepEqual(destination.importAll(source.exportAll()), { collections: 1, records: 2 });
  const after = createCalendar({ records: destination, now });
  assert.deepEqual(await after.busy({ calendars: ["bookings", "travel"], ...day }), [block("08:00", "08:45"), block("09:00", "10:00")]);
  assert.equal(await after.ics("bookings", day.from, day.to), await before.ics("bookings", day.from, day.to));
  assert.equal(await after.deleteEvent({ calendar: "bookings", id: kept!.id }), true);
});

test("the copies google-calendar keeps are events this calendar takes over", async () => {
  const store = createStore({ now });
  await store.collection(EVENTS_COLLECTION).insertOne({
    _id: "a1b2c3d4e5f6g7h8", calendar: "studio@group.calendar.google.com", start: at("12:00"), end: at("13:00"),
    summary: "Deep Facial - Jo K.", description: "", timeZone: "Europe/Madrid", createdAt: now(), provider: "google",
  });
  const calendar = createCalendar({ records: store });
  assert.deepEqual(await calendar.busy({ calendars: ["studio@group.calendar.google.com"], ...day }), [block("12:00", "13:00")]);
  assert.equal(await calendar.deleteEvent({ calendar: "studio@group.calendar.google.com", id: "a1b2c3d4e5f6g7h8" }), true);
});

test("the example books a treatment, reads the feed and cancels", async () => {
  const store = createStore();
  const result = await bookAndCancel(store);
  assert.deepEqual(result.busy, [{ start: "2026-06-02T08:00:00.000Z", end: "2026-06-02T09:00:00.000Z" }]);
  assert.ok(result.feed?.includes("SUMMARY:Relaxing Massage - Sam P.\r\n"));
  assert.equal(result.cancelled, true);
  assert.equal(await store.collection(EVENTS_COLLECTION).countDocuments({}), 0);
});
