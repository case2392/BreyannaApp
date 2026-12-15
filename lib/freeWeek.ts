// Free class days (e.g. the Grand Opening week): every class on the schedule
// between two dates is free — anyone with an account can book, no membership
// or credits needed, and no credits are used. Set in CRM → Schedule.
//
// Dates are studio dates ("2026-12-14"), compared against class start times
// (studio wall-clock values, like everywhere else). Both ends are included.

import { prisma } from "./db";

export type FreeWeek = {
  enabled: boolean;
  from: string;
  to: string;
  title: string;
  // Members can bring a guest free on those days (no guest pass used).
  freeGuests: boolean;
};

const KEY = "freeClassWeek";
// The Grand Opening: Mon Dec 14 – Mon Dec 21, 2026.
export const DEFAULT_FREE_WEEK: FreeWeek = {
  enabled: true,
  from: "2026-12-14",
  to: "2026-12-21",
  title: "Grand Opening Week",
  freeGuests: true,
};

const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

export function normalizeFreeWeek(raw: any): FreeWeek {
  const from = isDay(raw?.from) ? raw.from : DEFAULT_FREE_WEEK.from;
  const to = isDay(raw?.to) ? raw.to : DEFAULT_FREE_WEEK.to;
  return {
    enabled: raw?.enabled === undefined ? DEFAULT_FREE_WEEK.enabled : Boolean(raw.enabled),
    from: from <= to ? from : to,
    to: from <= to ? to : from,
    title: String(raw?.title ?? "").trim().slice(0, 60) || DEFAULT_FREE_WEEK.title,
    freeGuests: raw?.freeGuests === undefined ? DEFAULT_FREE_WEEK.freeGuests : Boolean(raw.freeGuests),
  };
}

export async function getFreeWeek(): Promise<FreeWeek> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
    return normalizeFreeWeek(row ? JSON.parse(row.value) : {});
  } catch {
    return DEFAULT_FREE_WEEK;
  }
}

export async function saveFreeWeek(w: FreeWeek) {
  const value = JSON.stringify(normalizeFreeWeek(w));
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

// Is a class starting at this (studio wall-clock) time in the free days?
export function inFreeWeek(w: FreeWeek, startsAt: Date): boolean {
  if (!w.enabled) return false;
  const day = startsAt.toISOString().slice(0, 10);
  return day >= w.from && day <= w.to;
}

// Has the free week ended (so banners can stop showing)?
export function freeWeekOver(w: FreeWeek, now: Date): boolean {
  return now.toISOString().slice(0, 10) > w.to;
}

// "Dec 14 – 21" / "Dec 28 – Jan 3"
export function freeWeekRange(w: FreeWeek): string {
  const a = new Date(`${w.from}T00:00:00Z`);
  const b = new Date(`${w.to}T00:00:00Z`);
  const m = (d: Date) => d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return m(a) === m(b)
    ? `${m(a)} ${a.getUTCDate()} – ${b.getUTCDate()}`
    : `${m(a)} ${a.getUTCDate()} – ${m(b)} ${b.getUTCDate()}`;
}

// Classes in the free days that someone already booked with a pack credit
// (or a monthly bonus class): give the credit/bonus back. Safe to run again.
export async function refundFreeWeekCredits(w: FreeWeek): Promise<number> {
  if (!w.enabled) return 0;
  const from = new Date(`${w.from}T00:00:00Z`);
  const to = new Date(new Date(`${w.to}T00:00:00Z`).getTime() + 24 * 3600e3);
  const bookings = await prisma.booking.findMany({
    where: {
      status: { in: ["BOOKED", "WAITLISTED"] },
      session: { startsAt: { gte: from, lt: to } },
      OR: [{ membershipId: { not: null } }, { bonusMembershipId: { not: null } }],
    },
    include: { session: { include: { classType: { select: { creditCost: true } } } } },
  });
  let n = 0;
  for (const b of bookings) {
    await prisma.$transaction(async (tx) => {
      const cleared = await tx.booking.updateMany({
        where: { id: b.id, membershipId: b.membershipId, bonusMembershipId: b.bonusMembershipId },
        data: { membershipId: null, bonusMembershipId: null },
      });
      if (cleared.count > 0 && b.membershipId) {
        await tx.membership.update({
          where: { id: b.membershipId },
          data: { creditsRemaining: { increment: b.session.classType.creditCost } },
        });
      }
      n += cleared.count;
    });
  }
  return n;
}

// Run once for the default Grand Opening week so anyone who already booked
// those classes with a credit gets it back, without anyone pressing a button.
const REFUND_FLAG = "freeWeekRefund-2026-12-14";
export async function ensureFreeWeekRefunds() {
  try {
    if (await prisma.appSetting.findUnique({ where: { key: REFUND_FLAG } })) return;
    const n = await refundFreeWeekCredits(await getFreeWeek());
    await prisma.appSetting.create({
      data: { key: REFUND_FLAG, value: JSON.stringify({ at: new Date().toISOString(), refunded: n }) },
    });
  } catch {
    // Never block a page over this.
  }
}

// Can members bring a guest free to a class at this time?
export function freeGuestDay(w: FreeWeek, startsAt: Date) {
  return w.freeGuests && inFreeWeek(w, startsAt);
}
