// Infrared sauna — settings, defaults and time-slot math. Browser-safe (no
// database imports) so the CRM settings form and the booking screen share it.
//
// Times are naive studio wall-clock values held in a Date's UTC fields, like
// class times (see lib/time.ts).

import { type ProgramSetting, normalizeProgramSettings } from "./saunaPrograms";

// Up to 4 open-hours windows a day (e.g. 6–9 AM, 11 AM–1 PM, 4–8 PM). No
// windows = closed that day.
export type SaunaWindow = { open: string; close: string };
export type SaunaDayHours = { windows: SaunaWindow[] };
export const MAX_WINDOWS = 4;

export type SaunaSettings = {
  enabled: boolean;
  name: string;
  description: string;
  // Default session length (the first of `lengths`).
  sessionMinutes: number;
  // Session lengths members can choose from (e.g. 30 or 45 minutes) when
  // they book "just sauna" without a program.
  lengths: number[];
  // Sunlighten health programs: on/off and minutes (see saunaPrograms.ts).
  programs: ProgramSetting[];
  // Time between sessions to wipe down, restock towels and let it reheat.
  bufferMinutes: number;
  // Index 0 = Sunday … 6 = Saturday.
  hours: SaunaDayHours[];
  // Most people allowed in one booking (the member + guests).
  maxPeople: number;
  // How many people the sauna holds at once. An open session can be joined
  // by other members until it's full; a private one takes the whole sauna.
  capacity: number;
  bookAheadDays: number;
  minNoticeMinutes: number;
  // Cancel at least this many hours ahead to get the session back.
  cancelHours: number;
  // Sauna sessions one member may book per day (0 = no limit).
  dailyLimit: number;
  guidelines: string;
  // Liability waiver members sign once before their first session, and the
  // inbox each signed copy is emailed to.
  waiverText: string;
  waiverEmail: string;
};

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export const DEFAULT_SAUNA_GUIDELINES = `• Drink water before and after your session.
• Most people start with 15–20 minutes; step out any time you feel dizzy or unwell.
• Please check with your doctor first if you're pregnant or nursing, have a heart condition or blood-pressure concerns, take medications affected by heat, or have any other medical condition.
• Not recommended after alcohol or if you feel ill.
• Wipe down the bench with the towel provided when you're done.`;

// Health & safety points follow Sunlighten's published contraindications for
// its saunas (sunlighten.com/contraindications). Editable in CRM → Sauna.
export const DEFAULT_SAUNA_WAIVER = `INFRARED SAUNA — ASSUMPTION OF RISK & RELEASE OF LIABILITY

Health & safety (based on Sunlighten's guidance for its saunas):
• Do not use the sauna if you have a pacemaker, an implanted medical device, or a metal prosthesis.
• If you are pregnant or may be pregnant, please consult your physician before using an infrared sauna.
• If you take prescription medication, ask your physician first — some medications cause drowsiness or affect heart rate, blood pressure, and circulation.
• Do not use the sauna after drinking alcohol or using drugs; alcohol, drugs, or medications taken before a session may lead to unconsciousness.
• Do not use the sauna if you have a fever, or if you have reduced sensitivity to heat, unless your physician has approved it.
• If you have a heart condition, high or low blood pressure, diabetes, or any other medical condition or concern, consult your physician before use.
• Leave the sauna right away if you feel dizzy, light-headed, nauseated, or unwell.

By signing, I confirm that:
• I am 18 years of age or older.
• I am in good health, or I have consulted my physician about using an infrared sauna, and I will tell Dwell Studio about any changes to my health.
• I understand that sauna use carries risks, including but not limited to dehydration, overheating, dizziness, fainting, burns, and the aggravation of existing medical conditions, and I voluntarily accept those risks.
• I will follow Dwell Studio's sauna guidelines and any instructions from staff.
• To the fullest extent permitted by law, I release Dwell Studio, its owners, staff, and instructors from any and all claims or liability for injury, illness, or loss arising from my use of the sauna.`;

export const DEFAULT_WAIVER_EMAIL = "dwellstudio.lnk@gmail.com";

const OLD_DESCRIPTION =
  "Unwind in our Sunlighten mPulse Discover full-spectrum infrared sauna. Your session is private — the sauna is all yours.";

export const DEFAULT_SAUNA_SETTINGS: SaunaSettings = {
  enabled: false,
  name: "Infrared Sauna",
  description:
    "Unwind in our Sunlighten mPulse Discover full-spectrum infrared sauna. Book a private session just for you, or an open session other members can join.",
  sessionMinutes: 30,
  lengths: [30, 45],
  programs: normalizeProgramSettings([]),
  bufferMinutes: 5,
  hours: [
    { windows: [] }, // Sun
    { windows: [{ open: "06:00", close: "20:00" }] },
    { windows: [{ open: "06:00", close: "20:00" }] },
    { windows: [{ open: "06:00", close: "20:00" }] },
    { windows: [{ open: "06:00", close: "20:00" }] },
    { windows: [{ open: "06:00", close: "20:00" }] },
    { windows: [{ open: "08:00", close: "14:00" }] }, // Sat
  ],
  maxPeople: 1,
  capacity: 4,
  bookAheadDays: 14,
  minNoticeMinutes: 30,
  cancelHours: 12,
  dailyLimit: 1,
  guidelines: DEFAULT_SAUNA_GUIDELINES,
  waiverText: DEFAULT_SAUNA_WAIVER,
  waiverEmail: DEFAULT_WAIVER_EMAIL,
};

const clampInt = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
const isClock = (v: unknown): v is string =>
  typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

// One day's windows from saved settings (current format, or the older
// single open/close format), cleaned up: valid, sorted, max 4.
function normalizeDay(h: any, fallback: SaunaDayHours): SaunaDayHours {
  if (!h || typeof h !== "object") return fallback;
  let list: SaunaWindow[];
  if (Array.isArray(h.windows)) list = h.windows;
  else if (typeof h.closed === "boolean") list = h.closed ? [] : [{ open: h.open, close: h.close }];
  else return fallback;
  return {
    windows: list
      .filter((w) => w && isClock(w.open) && isClock(w.close) && w.open < w.close)
      .map((w) => ({ open: w.open, close: w.close }))
      .sort((a, b) => a.open.localeCompare(b.open))
      .slice(0, MAX_WINDOWS),
  };
}

// Session length choices: whole minutes 10–180, unique, shortest first, max 4.
// Settings saved before length choices had one length — offer it plus 45.
export function normalizeLengths(raw: unknown, single?: unknown): number[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
    ? raw.split(/[^0-9]+/)
    : [single ?? 30, 45];
  const out = Array.from(
    new Set(
      list
        .map((v) => Math.round(Number(v)))
        .filter((n) => Number.isFinite(n) && n >= 10 && n <= 180)
    )
  )
    .sort((a, b) => a - b)
    .slice(0, 4);
  return out.length > 0 ? out : [30];
}

// Fill in anything missing/invalid with defaults.
export function normalizeSaunaSettings(raw: any): SaunaSettings {
  const d = DEFAULT_SAUNA_SETTINGS;
  const hours = Array.from({ length: 7 }, (_, i) => normalizeDay(raw?.hours?.[i], d.hours[i]));
  // Settings saved before flexible times used 15 min between sessions by
  // default; the studio's rule is now 5.
  const oldFormat = raw && raw.version !== 2;
  const buffer = oldFormat && Number(raw?.bufferMinutes) === 15 ? 5 : raw?.bufferMinutes;
  const lengths = normalizeLengths(raw?.lengths, raw?.sessionMinutes);
  return {
    enabled: Boolean(raw?.enabled),
    name: String(raw?.name ?? "").trim() || d.name,
    // The old default said every session was private — update it.
    description:
      (String(raw?.description ?? "").trim() === OLD_DESCRIPTION ? "" : String(raw?.description ?? "").trim()) ||
      d.description,
    sessionMinutes: lengths[0],
    lengths,
    programs: normalizeProgramSettings(raw?.programs),
    bufferMinutes: clampInt(buffer, 0, 120, d.bufferMinutes),
    hours,
    maxPeople: clampInt(raw?.maxPeople, 1, 8, d.maxPeople),
    capacity: clampInt(raw?.capacity, 1, 8, d.capacity),
    bookAheadDays: clampInt(raw?.bookAheadDays, 1, 60, d.bookAheadDays),
    minNoticeMinutes: clampInt(raw?.minNoticeMinutes, 0, 24 * 60, d.minNoticeMinutes),
    cancelHours: clampInt(raw?.cancelHours, 0, 72, d.cancelHours),
    dailyLimit: clampInt(raw?.dailyLimit, 0, 10, d.dailyLimit),
    guidelines: String(raw?.guidelines ?? "").trim() || d.guidelines,
    waiverText: String(raw?.waiverText ?? "").trim() || d.waiverText,
    waiverEmail: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(raw?.waiverEmail ?? "").trim())
      ? String(raw.waiverEmail).trim()
      : d.waiverEmail,
  };
}

const MIN = 60 * 1000;

// "2026-11-28" for a wall-clock Date.
export const dayKey = (d: Date) => d.toISOString().slice(0, 10);

const at = (day: string, clock: string) => new Date(`${day}T${clock}:00Z`);

// "6:00 – 9:00 AM" style labels for a day's open hours.
export function windowsFor(day: string, s: SaunaSettings): { start: Date; end: Date }[] {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return (s.hours[dow]?.windows ?? []).map((w) => ({ start: at(day, w.open), end: at(day, w.close) }));
}

// Something already in the sauna's calendar: a booking or a blocked-off time.
export type Busy = {
  id?: string;
  startsAt: Date;
  endsAt: Date;
  mine?: boolean;
  blocked?: boolean;
  people?: number;
  privacy?: string;
  // The health program, and the first name of who booked (open sessions).
  program?: string | null;
  host?: string | null;
};

export type StartCheck =
  | {
      ok: true;
      joining: boolean;
      spotsLeft: number;
      minutes: number;
      // Joining: the open session's program.
      program?: string | null;
    }
  | { ok: false; reason: string; mine?: boolean };

const overlaps = (aS: number, aE: number, bS: number, bE: number) => aS < bE && bS < aE;

// Can a session start at `start`? It must sit inside open hours, respect the
// notice time, not touch a blocked time, and keep the gap between sessions —
// unless it's joining an open session that starts at exactly this time.
export function checkStart(
  start: Date,
  s: SaunaSettings,
  busy: Busy[],
  now: Date,
  opts: {
    privacy?: "PRIVATE" | "OPEN";
    people?: number;
    ignoreNotice?: boolean;
    // Session length in minutes (defaults to the shortest choice).
    minutes?: number;
  } = {}
): StartCheck {
  const day = dayKey(start);
  const sMs = start.getTime();
  // Joining an open session means joining it for its length.
  const sameStart = busy.filter((b) => !b.blocked && b.startsAt.getTime() === sMs);
  const joinMinutes =
    opts.privacy !== "PRIVATE" && sameStart.length > 0
      ? Math.round(Math.max(...sameStart.map((b) => b.endsAt.getTime() - b.startsAt.getTime())) / MIN)
      : 0;
  const minutes = joinMinutes || opts.minutes || s.sessionMinutes;
  const eMs = sMs + minutes * MIN;
  const gap = s.bufferMinutes * MIN;
  const people = Math.max(1, opts.people ?? 1);

  const wins = windowsFor(day, s);
  if (wins.length === 0) return { ok: false, reason: "The sauna is closed this day." };
  if (!wins.some((w) => sMs >= w.start.getTime() && eMs <= w.end.getTime()))
    return {
      ok: false,
      reason: `That's outside the sauna's hours — a ${minutes}-minute session has to start and finish within them.`,
    };
  if (sMs < now.getTime() + (opts.ignoreNotice ? 0 : s.minNoticeMinutes * MIN))
    return {
      ok: false,
      reason:
        sMs < now.getTime()
          ? "That time has already passed."
          : `Please book at least ${s.minNoticeMinutes} minutes ahead.`,
    };
  if (busy.some((b) => b.blocked && overlaps(sMs, eMs, b.startsAt.getTime(), b.endsAt.getTime())))
    return { ok: false, reason: "The sauna isn't available then." };

  const bookings = busy.filter((b) => !b.blocked);
  const same = bookings.filter((b) => b.startsAt.getTime() === sMs);
  if (same.some((b) => b.mine)) return { ok: false, reason: "You already have this time booked.", mine: true };

  const clash = bookings.find(
    (b) =>
      b.startsAt.getTime() !== sMs &&
      overlaps(sMs - gap, eMs + gap, b.startsAt.getTime(), b.endsAt.getTime())
  );
  if (clash)
    return {
      ok: false,
      reason: `That overlaps a session from ${rangeLabel(clash.startsAt, clash.endsAt)} (with ${s.bufferMinutes} minutes between sessions).`,
    };

  if (same.length > 0) {
    if (same.some((b) => (b.privacy ?? "PRIVATE") === "PRIVATE"))
      return { ok: false, reason: "Someone has the sauna privately at that time." };
    if (opts.privacy === "PRIVATE")
      return {
        ok: false,
        reason: "There's an open session at that time — you can join it, or pick another time to book privately.",
      };
    const left = s.capacity - same.reduce((n, b) => n + (b.people ?? 1), 0);
    if (left < people)
      return {
        ok: false,
        reason: left > 0 ? `Only ${left} spot${left === 1 ? "" : "s"} left in that open session.` : "That open session is full.",
      };
    return {
      ok: true,
      joining: true,
      spotsLeft: left,
      minutes,
      program: same.find((b) => b.program)?.program ?? null,
    };
  }
  return { ok: true, joining: false, spotsLeft: s.capacity, minutes };
}

// The first time at or after `from` (in 5-minute steps) on the same day where
// a new session fits.
export function nextFreeStart(
  from: Date,
  s: SaunaSettings,
  busy: Busy[],
  now: Date,
  ignoreNotice = false,
  minutes?: number
): Date | null {
  const day = dayKey(from);
  const wins = windowsFor(day, s);
  const step = 5 * MIN;
  let t = Math.ceil(from.getTime() / step) * step;
  const last = Math.max(0, ...wins.map((w) => w.end.getTime()));
  for (; t <= last; t += step) {
    const d = new Date(t);
    if (dayKey(d) !== day) break;
    const r = checkStart(d, s, busy, now, { privacy: "PRIVATE", ignoreNotice, minutes });
    if (r.ok) return d;
  }
  return null;
}

// A day at a glance: open hours, the sessions already booked (so open ones
// can be joined), and handy suggested start times.
export function daySummary(
  day: string,
  s: SaunaSettings,
  busy: Busy[],
  now: Date,
  ignoreNotice = false,
  minutes?: number
) {
  const windows = windowsFor(day, s);
  const dayStart = new Date(`${day}T00:00:00Z`).getTime();
  const dayEnd = dayStart + 24 * 60 * MIN;
  const today = busy.filter((b) => b.startsAt.getTime() < dayEnd && b.endsAt.getTime() > dayStart);

  // Booked sessions, grouped by start time.
  const groups = new Map<number, Busy[]>();
  for (const b of today.filter((x) => !x.blocked)) {
    const k = b.startsAt.getTime();
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  const sessions = Array.from(groups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([k, list]) => {
      const start = new Date(k);
      const end = new Date(Math.max(...list.map((b) => b.endsAt.getTime())));
      const isOpen = list.every((b) => (b.privacy ?? "PRIVATE") === "OPEN");
      const used = list.reduce((n, b) => n + (b.people ?? 1), 0);
      const join = checkStart(start, s, busy, now, { privacy: "OPEN", ignoreNotice });
      return {
        start,
        end,
        minutes: Math.round((end.getTime() - k) / MIN),
        program: list.find((b) => b.program)?.program ?? null,
        host: list[0].host ?? null,
        privacy: isOpen ? ("OPEN" as const) : ("PRIVATE" as const),
        spotsLeft: isOpen ? Math.max(0, s.capacity - used) : 0,
        mine: list.some((b) => b.mine),
        joinable: isOpen && join.ok && (join as any).joining,
      };
    });

  // Suggested starts: each window's opening, every quarter hour, and right
  // after each booked session (so sessions can sit back to back).
  const cands = new Set<number>();
  const q = 15 * MIN;
  for (const w of windows) {
    cands.add(w.start.getTime());
    for (let t = Math.ceil(w.start.getTime() / q) * q; t < w.end.getTime(); t += q) cands.add(t);
  }
  for (const b of today) cands.add(b.endsAt.getTime() + (b.blocked ? 0 : s.bufferMinutes * MIN));
  const suggestions = Array.from(cands)
    .sort((a, b) => a - b)
    .map((t) => new Date(t))
    .filter((d) => {
      const r = checkStart(d, s, busy, now, { privacy: "PRIVATE", ignoreNotice, minutes });
      return r.ok;
    });

  return { windows, sessions, suggestions, blocked: today.filter((b) => b.blocked) };
}

// The days members can book, starting today.
export function bookableDays(now: Date, s: SaunaSettings): string[] {
  const out: string[] = [];
  const base = new Date(`${dayKey(now)}T00:00:00Z`);
  for (let i = 0; i < s.bookAheadDays; i++) {
    out.push(dayKey(new Date(base.getTime() + i * 24 * 60 * MIN)));
  }
  return out;
}

export const clockLabel = (d: Date) =>
  d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

export const dayLabelLong = (d: Date) =>
  d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

// "6:00 – 6:30 AM"
export function rangeLabel(start: Date, end: Date) {
  const a = clockLabel(start);
  const b = clockLabel(end);
  const sameHalf = a.slice(-2) === b.slice(-2);
  return `${sameHalf ? a.slice(0, -3) : a} – ${b}`;
}

// The cancellation policy, in words, from the cancellation window.
export function cancellationPolicy(s: SaunaSettings): string {
  const h = s.cancelHours;
  return h > 0
    ? `Free cancellation up to ${h} hour${h === 1 ? "" : "s"} before your session — your session is returned to you. Cancellations within ${h} hour${h === 1 ? "" : "s"} of your session (and no-shows) use your session and it is not refunded, unless you message Dwell Studio by email (${s.waiverEmail}) or text before your session and we agree to return it.`
    : `Cancellations and no-shows use your session and it is not refunded, unless you message Dwell Studio by email (${s.waiverEmail}) or text before your session and we agree to return it.`;
}

// The full waiver a member signs: liability + Dwell guidelines + cancellation.
export function composeWaiver(s: SaunaSettings): string {
  return [
    s.waiverText.trim(),
    `DWELL STUDIO SAUNA GUIDELINES\n${s.guidelines.trim()}`,
    `CANCELLATION POLICY\n${cancellationPolicy(s)}`,
  ].join("\n\n");
}

// "30- or 45-minute"
export function lengthsLabel(s: SaunaSettings) {
  const l = s.lengths;
  return l.length === 1
    ? `${l[0]}-minute`
    : `${l.slice(0, -1).map((n) => `${n}-`).join(", ")} or ${l[l.length - 1]}-minute`;
}

// Whether a membership covers a sauna session on a given day. Times are studio
// wall-clock ISO strings. Monthly plans that renew cover future dates; ones
// ending (cancelled) or paused don't cover dates after they stop. An add-on
// also needs one of its base memberships to cover that day.
export type Coverage = {
  // Intro memberships only cover their own dates (from startsAt).
  startsAt?: string | null;
  endsAt: string;
  renews: boolean;
  pausedFrom: string | null;
  pausedUntil: string | null;
  needsAny?: Coverage[];
};

export function coversOn(c: Coverage, start: Date): boolean {
  const t = start.getTime();
  if (c.startsAt && t < Date.parse(c.startsAt)) return false;
  if (c.pausedFrom && c.pausedUntil && t >= Date.parse(c.pausedFrom) && t < Date.parse(c.pausedUntil))
    return false;
  if (t >= Date.parse(c.endsAt) && !c.renews) return false;
  if (c.needsAny && !c.needsAny.some((n) => coversOn(n, start))) return false;
  return true;
}

// Why a plan doesn't cover a day, in words ("ends Dec 10", "paused then").
export function coverageGap(c: Coverage, start: Date): string {
  const t = start.getTime();
  if (c.startsAt && t < Date.parse(c.startsAt))
    return `starts ${new Date(c.startsAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
  if (c.pausedFrom && c.pausedUntil && t >= Date.parse(c.pausedFrom) && t < Date.parse(c.pausedUntil))
    return "is paused then";
  if (t >= Date.parse(c.endsAt) && !c.renews)
    return `ends ${new Date(c.endsAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
  return "needs an active membership it's added to";
}
