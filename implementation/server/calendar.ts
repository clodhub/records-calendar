import { icsCalendar } from "./ics.ts";
import { rawSettings } from "./settings.ts";
import { CalendarConflictError, clientReference, eventReference, instant, requestHash, type NewEvent, type CreatedEvent, type EventIdentity } from "./recovery.ts";
export type { NewEvent, CreatedEvent, EventIdentity } from "./recovery.ts";

export type BusyBlock = { start: string; end: string };
export type BusyQuery = { calendars: readonly string[]; from: string; to: string };
export type EventReference = { calendar: string; id: string };
// One kept event: a document of the events collection (calendar-event.schema.json).
export type CalendarEvent = NewEvent & { _id: string; createdAt: string; deletedAt: string | null };
export type DeletionMarker = { _id: string; calendar: string; deletedAt: string };
type CalendarRecord = CalendarEvent | DeletionMarker;

// The calendar class's client; ics is optional in the class and always present here.
export interface Calendar {
  readonly kind: string;
  eventReference(identity: EventIdentity): EventReference;
  busy(query: BusyQuery): Promise<BusyBlock[] | null>;
  createEvent(event: NewEvent): Promise<CreatedEvent | null>;
  deleteEvent(event: EventReference): Promise<boolean>;
  ics?(calendar: string, from: string, to: string): Promise<string | null>;
}
export type RecordsCalendar = Calendar & { ics(calendar: string, from: string, to: string): Promise<string | null> };

export type RecordsCalendarSettings = { collection: string };

export const EVENTS_COLLECTION = "calendarEvents";
export const DEFAULT_SETTINGS: RecordsCalendarSettings = { collection: EVENTS_COLLECTION };

// A value still in its {{name}} form (the source, before installation renders it) takes the default.
const unrendered = (value: unknown) => typeof value === "string" && /^\{\{[A-Za-z][A-Za-z0-9_.-]*\}\}$/.test(value);

export function settingsFrom(raw: { collection?: unknown }): RecordsCalendarSettings {
  const collection = raw.collection === undefined || unrendered(raw.collection) ? DEFAULT_SETTINGS.collection : raw.collection;
  if (typeof collection !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(collection)) {
    throw new RangeError("collection is an identifier: a letter, then letters, digits and underscores");
  }
  return { collection };
}

export const installedSettings = (): RecordsCalendarSettings => settingsFrom(rawSettings);

export type CalendarOptions = {
  env?: Record<string, string | undefined>;
  settings?: Partial<RecordsCalendarSettings>;
  fetch?: unknown;
  records?: { collection(name: string): unknown } | null;
  now?: () => Date;
  simulate?: boolean;
};

// The part of a records collection this component uses.
type EventCollection = {
  insertOne(doc: CalendarRecord): Promise<unknown>;
  findOne(filter: Record<string, unknown>): Promise<CalendarRecord | null>;
  find(filter: Record<string, unknown>): Promise<unknown[]>;
  updateOne(filter: Record<string, unknown>, update: { $set: { deletedAt: string } }): Promise<unknown>;
  createIndexes(indexes: Array<{ key: Record<string, 1 | -1> }>): Promise<unknown>;
};

type Store = {
  insert(event: CalendarEvent): Promise<CalendarRecord>;
  overlapping(calendars: readonly string[], from: Date, to: Date): Promise<CalendarEvent[]>;
  remove(calendar: string, id: string, deletedAt: string): Promise<boolean>;
};

const REGISTRY = Symbol.for("clodhub.records-calendar");

// Without a records store the events stay in the server process, one set per collection name, shared by every calendar in it.
function inProcess(name: string): Store {
  const host = globalThis as unknown as Record<symbol, Map<string, Map<string, CalendarRecord>> | undefined>;
  const registry = (host[REGISTRY] ??= new Map());
  const kept = registry.get(name) ?? new Map<string, CalendarRecord>();
  registry.set(name, kept);
  return {
    async insert(event) {
      const previous = kept.get(event._id);
      if (previous) return structuredClone(previous);
      kept.set(event._id, structuredClone(event));
      return structuredClone(event);
    },
    async overlapping(calendars, from, to) {
      return [...kept.values()]
        .filter((event): event is CalendarEvent => "start" in event && event.deletedAt === null && calendars.includes(event.calendar)
          && event.start < to.toISOString() && event.end > from.toISOString())
        .map((event) => structuredClone(event));
    },
    async remove(calendar, id, deletedAt) {
      const found = kept.get(id);
      if (!found) kept.set(id, { _id: id, calendar, deletedAt });
      if (found?.calendar === calendar && found.deletedAt === null) found.deletedAt = deletedAt;
      return true;
    },
  };
}

function inRecords(records: { collection(name: string): unknown }, name: string): Store {
  let indexed: Promise<unknown> | null = null;
  async function events(): Promise<EventCollection> {
    const collection = records.collection(name) as EventCollection;
    // Busy queries look at events that end after the start of the range.
    indexed ??= collection.createIndexes([{ key: { calendar: 1, end: 1 } }]).catch((error: unknown) => {
      indexed = null;
      throw error;
    });
    await indexed;
    return collection;
  }
  return {
    async insert(event) {
      const collection = await events();
      try { await collection.insertOne(event); return event; }
      catch (error) {
        const found = await collection.findOne({ _id: event._id, calendar: event.calendar });
        if (found) return found;
        throw error;
      }
    },
    async overlapping(calendars, from, to) {
      return (await (await events()).find({ calendar: { $in: [...calendars] }, deletedAt: null,
        end: { $gt: from.toISOString() }, start: { $lt: to.toISOString() } })) as CalendarEvent[];
    },
    async remove(calendar, id, deletedAt) {
      const collection = await events();
      try { await collection.insertOne({ _id: id, calendar, deletedAt }); }
      catch (error) {
        const found = await collection.findOne({ _id: id });
        if (!found) throw error;
        if (found.calendar !== calendar) return true;
        await collection.updateOne({ _id: id, calendar, deletedAt: null }, { $set: { deletedAt } });
      }
      return true;
    },
  };
}

// The busy times of the events within the range, cut to it, in time order.
export function busyBlocks(events: ReadonlyArray<{ start: string; end: string }>, from: Date, to: Date): BusyBlock[] {
  return events
    .map((event) => [Math.max(instant(event.start, "start").getTime(), from.getTime()),
      Math.min(instant(event.end, "end").getTime(), to.getTime())] as const)
    .filter(([start, end]) => start < end)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([start, end]) => ({ start: new Date(start).toISOString(), end: new Date(end).toISOString() }));
}

function fieldsOf(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new RangeError(`${what} is an object`);
  return value as Record<string, unknown>;
}

function range(from: unknown, to: unknown): { from: Date; to: Date } {
  const range = { from: instant(from, "from"), to: instant(to, "to") };
  if (range.to.getTime() <= range.from.getTime()) throw new RangeError("to is after from");
  return range;
}

function timeZoneOf(value: unknown): string {
  if (typeof value !== "string" || value === "") throw new RangeError("timeZone is an IANA time zone name such as Europe/Madrid");
  try {
    return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    throw new RangeError(`timeZone ${JSON.stringify(value)} is not a known time zone`);
  }
}

const named = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

// Invalid calendar names make availability unknown.
function calendarNames(list: unknown[]): string[] | null {
  const names = list.filter(named);
  if (names.length !== list.length) {
    console.error("records-calendar: a calendar in the busy query has no name");
    return null;
  }
  return [...new Set(names)];
}

// The shop's own calendar: events in the records store when one is given, else in the server process.
export function createCalendar(options: CalendarOptions = {}): RecordsCalendar {
  const settings = settingsFrom({ ...installedSettings(), ...options.settings });
  const now = options.now ?? (() => new Date());
  const records = options.simulate ? null : options.records ?? null;
  if (records !== null && typeof (records as { collection?: unknown }).collection !== "function") {
    throw new RangeError("records is a records store: an object with collection(name)");
  }
  const store = records === null ? inProcess(settings.collection) : inRecords(records, settings.collection);
  const failed = (what: string, error: unknown) => console.error(`records-calendar: ${what}:`, error);

  return {
    kind: "records",
    eventReference,

    async busy(query) {
      const fields = fieldsOf(query, "the busy query");
      if (!Array.isArray(fields.calendars)) throw new RangeError("calendars is a list of calendar names");
      const { from, to } = range(fields.from, fields.to);
      const names = calendarNames(fields.calendars);
      if (names === null) return null;
      if (names.length === 0) return [];
      try {
        return busyBlocks(await store.overlapping(names, from, to), from, to);
      } catch (error) {
        failed("busy times are unavailable", error);
        return null;
      }
    },

    async createEvent(event) {
      const fields = fieldsOf(event, "the event");
      const { from: start, to: end } = range(fields.start, fields.end);
      if (typeof fields.summary !== "string") throw new RangeError("summary is text");
      if (typeof fields.description !== "string") throw new RangeError("description is text");
      const timeZone = timeZoneOf(fields.timeZone);
      const reference = clientReference(fields.clientReference);
      if (!named(fields.calendar)) {
        console.error("records-calendar: the event names no calendar; it is not kept");
        return null;
      }
      const wanted: NewEvent = { clientReference: reference, calendar: fields.calendar, start: start.toISOString(),
        end: end.toISOString(), summary: fields.summary, description: fields.description, timeZone };
      const kept: CalendarEvent = { _id: eventReference(wanted).id, ...wanted, createdAt: now().toISOString(), deletedAt: null };
      try {
        const found = await store.insert(kept);
        if (found.deletedAt !== null) return { id: found._id, link: null, calendar: found.calendar, status: "deleted" };
        if (!("start" in found)) throw new Error("The calendar event is invalid");
        if (requestHash(found) !== requestHash(wanted)) throw new CalendarConflictError();
        return { id: found._id, link: null, calendar: found.calendar, status: found.deletedAt === null ? "active" : "deleted" };
      } catch (error) {
        if (error instanceof CalendarConflictError) throw error;
        failed("the event could not be kept", error);
        return null;
      }
    },

    async deleteEvent(event) {
      const fields = fieldsOf(event, "the event");
      if (!named(fields.calendar) || !named(fields.id)) {
        console.error("records-calendar: the event to delete names no calendar or no id");
        return false;
      }
      try {
        return await store.remove(fields.calendar, fields.id, now().toISOString());
      } catch (error) {
        failed("the event could not be deleted", error);
        return false;
      }
    },

    async ics(calendar, from, to) {
      const window = range(from, to);
      if (!named(calendar)) {
        console.error("records-calendar: the iCalendar feed names no calendar");
        return null;
      }
      try {
        return icsCalendar(calendar, await store.overlapping([calendar], window.from, window.to));
      } catch (error) {
        failed("the iCalendar feed could not be read", error);
        return null;
      }
    },
  };
}
