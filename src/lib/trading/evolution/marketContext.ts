export type MarketSession = "sydney" | "asia" | "london" | "new_york" | "overlap";
export type NewsImpact = "high" | "medium" | "low";

export interface ScheduledNewsEvent {
  timestamp: number;
  impact: NewsImpact;
  event: string;
  beforeMinutes?: number;
  afterMinutes?: number;
}

type ClockParts = { minuteOfDay: number; weekday: string; hour: number; minute: number };

const sydneyClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Australia/Sydney", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
});
const tokyoClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
});
const londonClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
});
const newYorkClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
});

function localClock(formatter: Intl.DateTimeFormat, timestamp: number): ClockParts {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  return { minuteOfDay: hour * 60 + minute, weekday: parts.weekday, hour, minute };
}

function isWeekday(clock: ClockParts): boolean {
  return clock.weekday !== "Sat" && clock.weekday !== "Sun";
}

/**
 * Session windows are market-activity proxies, not exchange opening guarantees:
 * Sydney 07:00-16:00 local, Tokyo/Asia 09:00-18:00 JST,
 * London 08:00-17:00 local, and New York 09:30-16:00 local.
 * IANA time zones account for daylight-saving changes automatically.
 */
export function getMarketSession(timestamp: number) {
  if (!Number.isFinite(timestamp)) throw new RangeError("session timestamp must be finite");

  const sydney = localClock(sydneyClock, timestamp);
  const asia = localClock(tokyoClock, timestamp);
  const london = localClock(londonClock, timestamp);
  const newYork = localClock(newYorkClock, timestamp);

  const inWindow = (clock: ClockParts, start: number, end: number) =>
    isWeekday(clock) && clock.minuteOfDay >= start && clock.minuteOfDay < end;

  const sydneyActive = inWindow(sydney, 7 * 60, 16 * 60);
  const asiaActive = inWindow(asia, 9 * 60, 18 * 60);
  const londonActive = inWindow(london, 8 * 60, 17 * 60);
  const newYorkActive = inWindow(newYork, 9 * 60 + 30, 16 * 60);

  return {
    sydney: sydneyActive,
    asia: asiaActive,
    london: londonActive,
    newYork: newYorkActive,
    overlap: londonActive && newYorkActive,
    sydneyHour: sydney.hour + sydney.minute / 60,
    asiaHour: asia.hour + asia.minute / 60,
    londonHour: london.hour + london.minute / 60,
    newYorkHour: newYork.hour + newYork.minute / 60,
  };
}

export function isSessionAllowed(timestamp: number, allowed?: readonly MarketSession[]): boolean {
  if (allowed === undefined) return true;
  const sessions = getMarketSession(timestamp);
  return allowed.some((session) => {
    switch (session) {
      case "sydney": return sessions.sydney;
      case "asia": return sessions.asia;
      case "london": return sessions.london;
      case "new_york": return sessions.newYork;
      case "overlap": return sessions.overlap;
      default: return false;
    }
  });
}

export function inferCandleIntervalMs(timestamps: number[]): number {
  let interval = Infinity;
  for (let i = 1; i < timestamps.length; i++) {
    const difference = timestamps[i] - timestamps[i - 1];
    if (Number.isFinite(difference) && difference > 0) interval = Math.min(interval, difference);
  }
  if (!Number.isFinite(interval)) throw new RangeError("cannot infer candle interval");
  return interval;
}

/** Block entries when a candle intersects a high-impact scheduled-event window. */
export function isNewsBlackout(
  start: number,
  end: number,
  events: readonly ScheduledNewsEvent[] = [],
  defaultBeforeMinutes = 30,
  defaultAfterMinutes = 30,
): boolean {
  if (![start, end, defaultBeforeMinutes, defaultAfterMinutes].every(Number.isFinite) ||
      end <= start || defaultBeforeMinutes < 0 || defaultAfterMinutes < 0 ||
      defaultBeforeMinutes > 10080 || defaultAfterMinutes > 10080) {
    throw new RangeError("invalid news blackout interval");
  }

  return events.some((event) => {
    const before = event.beforeMinutes ?? defaultBeforeMinutes;
    const after = event.afterMinutes ?? defaultAfterMinutes;
    if (!Number.isFinite(event.timestamp) || !["high", "medium", "low"].includes(event.impact) ||
        !event.event.trim() || !Number.isFinite(before) || !Number.isFinite(after) ||
        before < 0 || after < 0 || before > 10080 || after > 10080) {
      throw new RangeError("invalid scheduled news event");
    }
    return event.impact === "high" &&
      start < event.timestamp + after * 60_000 &&
      end > event.timestamp - before * 60_000;
  });
}

function splitCsvLine(line: string): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const character = line[i];
    if (character === '"' && quoted && line[i + 1] === '"') {
      value += '"';
      i++;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      values.push(value.trim());
      value = "";
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("Unclosed quote in news calendar CSV");
  values.push(value.trim());
  return values;
}

/**
 * CSV contract: timestamp_utc,impact,event; timestamps must include Z or an explicit offset.
 * Optional columns: before_minutes,after_minutes. Event timestamps are normalized to UTC.
 */
export function parseNewsEventsCsv(csv: string): ScheduledNewsEvent[] {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) throw new Error("News calendar CSV is empty");

  const headers = splitCsvLine(lines[0]).map((value) => value.toLowerCase());
  const timestampIndex = headers.indexOf("timestamp_utc");
  const impactIndex = headers.indexOf("impact");
  const eventIndex = headers.indexOf("event");
  const beforeIndex = headers.indexOf("before_minutes");
  const afterIndex = headers.indexOf("after_minutes");

  if (timestampIndex < 0 || impactIndex < 0 || eventIndex < 0) {
    throw new Error("News calendar CSV requires timestamp_utc,impact,event columns");
  }

  return lines.slice(1).map((line, index) => {
    const columns = splitCsvLine(line);
    const rawTimestamp = columns[timestampIndex] ?? "";
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(rawTimestamp)) {
      throw new Error(`News event row ${index + 2} must use an explicit UTC offset`);
    }

    const timestamp = Date.parse(rawTimestamp);
    const impact = (columns[impactIndex] ?? "").toLowerCase() as NewsImpact;
    const event = columns[eventIndex] ?? "";
    const beforeRaw = beforeIndex >= 0 ? columns[beforeIndex] ?? "" : "";
    const afterRaw = afterIndex >= 0 ? columns[afterIndex] ?? "" : "";
    const beforeMinutes = beforeRaw.trim() ? Number(beforeRaw) : undefined;
    const afterMinutes = afterRaw.trim() ? Number(afterRaw) : undefined;

    if (!Number.isFinite(timestamp) || !["high", "medium", "low"].includes(impact) || !event.trim() ||
        (beforeMinutes !== undefined && (!Number.isInteger(beforeMinutes) || beforeMinutes < 0 || beforeMinutes > 10080)) ||
        (afterMinutes !== undefined && (!Number.isInteger(afterMinutes) || afterMinutes < 0 || afterMinutes > 10080))) {
      throw new Error(`Invalid news event on CSV row ${index + 2}`);
    }

    return { timestamp, impact, event, beforeMinutes, afterMinutes };
  }).sort((left, right) => left.timestamp - right.timestamp);
}
