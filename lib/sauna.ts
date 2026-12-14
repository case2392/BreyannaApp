// Infrared sauna — server side: settings storage, availability, booking and
// cancelling. Credits work like class packs: a single session or pack is
// charged per person; Unlimited covers the member themself.

import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { studioNow, toStudioWallClock } from "./time";
import { notifyStudio } from "./notify";
import { sendEmail } from "./messaging";
import { applySaunaIncludedDefaults } from "./saunaDefaults";
import { activePrograms, programByKey, programName } from "./saunaPrograms";
import { introWindows } from "./intro";
import {
  type Busy,
  type Coverage,
  type SaunaSettings,
  coversOn,
  coverageGap,
  bookableDays,
  dayKey,
  checkStart,
  clockLabel,
  dayLabelLong,
  daySummary,
  nextFreeStart,
  normalizeSaunaSettings,
  rangeLabel,
} from "./saunaShared";

const KEY = "sauna";
const MIN = 60 * 1000;

export async function getSaunaSettings(): Promise<SaunaSettings> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
    return normalizeSaunaSettings(row ? JSON.parse(row.value) : {});
  } catch {
    return normalizeSaunaSettings({});
  }
}

export async function saveSaunaSettings(s: SaunaSettings) {
  const value = JSON.stringify({ ...normalizeSaunaSettings(s), version: 2 });
  await prisma.appSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value },
    update: { value },
  });
}

// Calendar month of a wall-clock date: "2026-11", and its start/end.
export const monthKey = (d: Date) => d.toISOString().slice(0, 7);
function monthRange(d: Date) {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  return { start, end };
}

// Included sauna sessions a membership has used in the month of `d`. Late
// cancels still count; on-time cancels give the session back.
type Db = Pick<typeof prisma, "saunaBooking">;
export async function includedUsedInMonth(membershipId: string, d: Date, db: Db = prisma) {
  const { start, end } = monthRange(d);
  return db.saunaBooking.count({
    where: {
      membershipId,
      usedIncluded: true,
      startsAt: { gte: start, lt: end },
      OR: [{ status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] } }, { lateCancel: true }],
    },
  });
}

// When a membership covers sauna sessions (see coversOn).
type CovMembership = {
  expiresAt: Date;
  autoRenew: boolean;
  status: string;
  pausedFrom: Date | null;
  pausedUntil: Date | null;
};
const wall = (d: Date | null) => (d ? toStudioWallClock(d).toISOString() : null);
function coverageOf(m: CovMembership, needsAny?: Coverage[]): Coverage {
  return {
    endsAt: wall(m.expiresAt)!,
    renews: m.autoRenew && m.status === "ACTIVE",
    pausedFrom: wall(m.pausedFrom),
    pausedUntil: wall(m.pausedUntil),
    needsAny,
  };
}

// Everything that lets a member use the sauna, best first:
//  - unlimited: a sauna Unlimited plan (incl. the Unlimited Sauna Add-On), or
//    a class membership with unlimited sauna included (e.g. Dwell Collective)
//  - included: class memberships with N sauna sessions a month
//  - packs: sauna single sessions / packs (credits)
// Only active, paid-up memberships count. An add-on only counts while the
// membership it's added to is active. Each comes with `coverage` — which
// days it covers (a cancelled or paused monthly plan stops covering days
// after it ends).
export async function saunaMemberships(userId: string) {
  await applySaunaIncludedDefaults();
  const all = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE", expiresAt: { gt: new Date() } },
    include: { plan: true },
    orderBy: { expiresAt: "asc" },
  });
  // 2-week intros cover only their dates.
  const introWin = await introWindows(all.filter((m) => m.source === "INTRO").map((m) => m.id));
  const withCov = all
    .map((m) => {
      const needs = (m.plan.requiresPlanIds ?? "").split(",").filter(Boolean);
      const iw = introWin.get(m.id);
      if (iw)
        return {
          ...m,
          coverage: { ...coverageOf(m), startsAt: iw.start.toISOString(), endsAt: iw.end.toISOString(), renews: false },
        };
      if (needs.length === 0) return { ...m, coverage: coverageOf(m) };
      const bases = all.filter((b) => b.id !== m.id && needs.includes(b.planId));
      // Add-on without its base membership: doesn't count.
      if (bases.length === 0) return null;
      return { ...m, coverage: coverageOf(m, bases.map((b) => coverageOf(b))) };
    })
    .filter((m): m is NonNullable<typeof m> => m !== null)
    .filter((m) => m.plan.category === "SAUNA" || m.plan.saunaPerMonth !== 0);
  const sauna = withCov.filter((m) => m.plan.category === "SAUNA");
  const classPlans = withCov.filter((m) => m.plan.category !== "SAUNA");
  const unlimitedAll = [
    ...sauna.filter((m) => m.plan.kind === "UNLIMITED"),
    ...classPlans.filter((m) => m.plan.saunaPerMonth < 0),
  ];
  const unlimited = unlimitedAll[0] ?? null;
  const included = classPlans
    .filter((m) => m.plan.saunaPerMonth > 0)
    .sort((a, b) => b.plan.saunaPerMonth - a.plan.saunaPerMonth);
  const packs = sauna.filter((m) => m.plan.kind !== "UNLIMITED" && m.creditsRemaining > 0);
  const credits = packs.reduce((n, m) => n + m.creditsRemaining, 0);
  return { unlimited, unlimitedAll, included, packs, credits };
}

// Included sessions left per membership for each month — for the booking
// screen (it can span two months).
export async function includedLeftByMonth(
  included: { id: string; plan: { saunaPerMonth: number } }[],
  months: Date[]
) {
  const out: Record<string, Record<string, number>> = {};
  for (const m of included) {
    out[m.id] = {};
    for (const d of months) {
      const used = await includedUsedInMonth(m.id, d);
      out[m.id][monthKey(d)] = Math.max(0, m.plan.saunaPerMonth - used);
    }
  }
  return out;
}

// Everything that makes the sauna unavailable between two times.
async function busyBetween(from: Date, to: Date, userId?: string): Promise<Busy[]> {
  const [bookings, blocks] = await Promise.all([
    prisma.saunaBooking.findMany({
      where: {
        status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] },
        startsAt: { lt: to },
        endsAt: { gt: new Date(from.getTime() - 3 * 60 * MIN) },
      },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        userId: true,
        people: true,
        privacy: true,
        program: true,
        user: { select: { firstName: true } },
      },
    }),
    prisma.saunaBlock.findMany({
      where: { startsAt: { lt: to }, endsAt: { gt: from } },
      select: { startsAt: true, endsAt: true },
    }),
  ]);
  return [
    ...bookings.map((b) => ({
      id: b.id,
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      mine: b.userId === userId,
      people: b.people,
      privacy: b.privacy,
      program: b.program,
      // Only open sessions show who's going (first name).
      host: b.privacy === "OPEN" ? b.user.firstName : null,
    })),
    ...blocks.map((b) => ({ ...b, blocked: true })),
  ];
}

// Availability for the whole booking window, for the booking screen.
export async function saunaAvailability(
  s: SaunaSettings,
  userId?: string,
  opts: { ignoreNotice?: boolean; days?: string[] } = {}
) {
  const now = studioNow();
  const days = opts.days ?? bookableDays(now, s);
  if (days.length === 0) return [];
  const from = new Date(`${days[0]}T00:00:00Z`);
  const to = new Date(new Date(`${days[days.length - 1]}T00:00:00Z`).getTime() + 24 * 60 * MIN);
  const busy = await busyBetween(from, to, userId);
  return days.map((day) => {
    const dayStart = new Date(`${day}T00:00:00Z`).getTime();
    const dayEnd = dayStart + 24 * 60 * MIN;
    return {
      day,
      ...daySummary(day, s, busy, now, opts.ignoreNotice),
      // Everything near this day, so the booking screen can check any time.
      busy: busy.filter(
        (b) => b.startsAt.getTime() < dayEnd + 3 * 60 * MIN && b.endsAt.getTime() > dayStart - 3 * 60 * MIN
      ),
    };
  });
}

export type SaunaBookInput = {
  userId: string;
  startsAt: string; // ISO of the slot start
  people?: number;
  guestNames?: string;
  // "PRIVATE" (whole sauna) or "OPEN" (others can join). Joining someone's
  // open session is always "OPEN".
  privacy?: "PRIVATE" | "OPEN";
  // Session length in minutes — one of the sauna's length choices (ignored
  // when a program is chosen: the program sets the length).
  minutes?: number;
  // Sunlighten health program key ("DETOX", …), or none for just sauna.
  program?: string | null;
  // Staff booking on a member's behalf: skips notice/daily limit, and with
  // comp=true doesn't use a session.
  staff?: boolean;
  comp?: boolean;
};

export async function bookSauna(
  input: SaunaBookInput
): Promise<
  { ok: true; id: string } | { ok: false; error: string; needPlan?: boolean; needWaiver?: boolean }
> {
  const s = await getSaunaSettings();
  if (!s.enabled && !input.staff)
    return { ok: false, error: "Sauna booking isn't open yet." };

  const start = new Date(input.startsAt);
  if (isNaN(start.getTime())) return { ok: false, error: "Please pick a time." };
  const day = dayKey(start);
  let people = Math.min(s.maxPeople, Math.max(1, Math.round(input.people ?? 1)));
  const privacy: "PRIVATE" | "OPEN" = input.privacy === "OPEN" ? "OPEN" : "PRIVATE";
  const programs = activePrograms(s.programs);
  const chosenProgram = input.program ? programs.find((p) => p.key === input.program) ?? null : null;
  if (input.program && !chosenProgram)
    return { ok: false, error: "That sauna program isn't available — please choose another." };
  const wanted = chosenProgram ? chosenProgram.minutes : Math.round(Number(input.minutes) || s.lengths[0]);

  // Any start time inside open hours works, as long as it keeps clear of
  // other sessions (with the gap between) — or joins an open session that
  // starts at exactly that time.
  const nowStudio = studioNow();
  const dayStartMs = new Date(`${day}T00:00:00Z`).getTime();
  const busy = await busyBetween(
    new Date(dayStartMs),
    new Date(dayStartMs + 24 * 60 * MIN),
    input.userId
  );
  const check = checkStart(start, s, busy, nowStudio, {
    privacy,
    people,
    ignoreNotice: input.staff,
    minutes: wanted,
  });
  if (!check.ok) {
    const next = check.mine ? null : nextFreeStart(start, s, busy, nowStudio, input.staff, wanted);
    return {
      ok: false,
      error: check.reason + (next ? ` The next open time that day is ${clockLabel(next)}.` : ""),
    };
  }
  // A new session (not joining one) must be a program or a "just sauna" length.
  if (!check.joining && !chosenProgram && !s.lengths.includes(wanted))
    return { ok: false, error: `Sessions are ${s.lengths.join(" or ")} minutes — please pick one.` };
  if (check.joining && privacy !== "OPEN")
    return { ok: false, error: "That time is an open session — join it as an open session." };
  if (!input.staff) {
    const now = studioNow();
    const last = new Date(`${dayKey(now)}T00:00:00Z`).getTime() + s.bookAheadDays * 24 * 60 * MIN;
    if (start.getTime() >= last)
      return { ok: false, error: `You can book up to ${s.bookAheadDays} days ahead.` };
  }

  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!user) return { ok: false, error: "Member not found." };

  // Members sign the sauna waiver once, before their first session.
  if (!input.staff && (await prisma.saunaWaiver.count({ where: { userId: user.id } })) === 0)
    return { ok: false, error: "Please sign the sauna waiver first.", needWaiver: true };

  // One (or N) sessions per member per day.
  if (!input.staff && s.dailyLimit > 0) {
    const dayStart = new Date(`${day}T00:00:00Z`);
    const mine = await prisma.saunaBooking.count({
      where: {
        userId: user.id,
        status: { in: ["BOOKED", "ATTENDED"] },
        startsAt: { gte: dayStart, lt: new Date(dayStart.getTime() + 24 * 60 * MIN) },
      },
    });
    if (mine >= s.dailyLimit)
      return {
        ok: false,
        error:
          s.dailyLimit === 1
            ? "You already have a sauna session that day — one per day keeps times open for everyone."
            : `You can book up to ${s.dailyLimit} sauna sessions per day.`,
      };
  }

  // What pays for it. The member is covered by an unlimited plan, else one of
  // their included monthly sessions, else a sauna pack; each guest uses a
  // sauna session from a pack.
  let membershipId: string | null = null;
  let packId: string | null = null;
  let creditsUsed = 0;
  let usedIncluded = false;
  let includedLimit = 0;
  if (!input.comp) {
    const access = await saunaMemberships(user.id);
    const { packs } = access;
    // Only plans that cover the day of this session.
    const unlimited = access.unlimitedAll.find((m) => coversOn(m.coverage, start)) ?? null;
    const included = access.included.filter((m) => coversOn(m.coverage, start));
    const notOnDay = [...access.unlimitedAll, ...access.included].find(
      (m) => !coversOn(m.coverage, start)
    );
    let cover: string | null = unlimited?.id ?? null;
    let usedUp: (typeof included)[number] | null = null;
    if (!cover) {
      for (const m of included) {
        const used = await includedUsedInMonth(m.id, start);
        if (used < m.plan.saunaPerMonth) {
          cover = m.id;
          usedIncluded = true;
          includedLimit = m.plan.saunaPerMonth;
          break;
        }
        usedUp = usedUp ?? m;
      }
    }
    const need = cover ? people - 1 : people;
    if (need > 0) {
      const pack = packs.find((m) => m.creditsRemaining >= need);
      if (!pack) {
        const month = start.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
        return {
          ok: false,
          needPlan: true,
          error: cover
            ? `You're covered — each guest needs a sauna session (${need} needed).`
            : usedUp
            ? `You've used your ${usedUp.plan.saunaPerMonth} included sauna session${usedUp.plan.saunaPerMonth === 1 ? "" : "s"} for ${month} with your ${usedUp.plan.name}. Add a session or pack to book more.`
            : notOnDay && packs.length === 0
            ? `Your ${notOnDay.plan.name} ${coverageGap(notOnDay.coverage, start)}, so it doesn't cover this day. Add a sauna session or pack to book it.`
            : packs.length > 0
            ? `This needs ${need} sauna session${need === 1 ? "" : "s"} and you don't have enough left.`
            : "You'll need a sauna session, pack or membership to book.",
        };
      }
      creditsUsed = need;
      if (cover) packId = pack.id;
      else cover = pack.id;
    }
    membershipId = cover;
  }

  // Joining an open session takes that session's length and program.
  const minutes = check.minutes;
  const program = check.joining ? check.program ?? null : chosenProgram?.key ?? null;
  const progName = programName(program);
  const end = new Date(start.getTime() + minutes * MIN);
  try {
    const booking = await prisma.$transaction(
      async (tx) => {
        // Re-check for a clash inside the transaction (two people tapping the
        // same time at once).
        const buffer = s.bufferMinutes * MIN;
        const inWay = await tx.saunaBooking.findMany({
          where: {
            status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] },
            startsAt: { lt: new Date(end.getTime() + buffer) },
            endsAt: { gt: new Date(start.getTime() - buffer) },
          },
          select: { startsAt: true, people: true, privacy: true },
        });
        const same = inWay.filter((b) => b.startsAt.getTime() === start.getTime());
        if (inWay.length > same.length) throw new Error("TAKEN");
        if (privacy === "PRIVATE" && same.length > 0) throw new Error("TAKEN");
        if (same.some((b) => b.privacy === "PRIVATE")) throw new Error("TAKEN");
        if (same.reduce((n, b) => n + b.people, 0) + people > s.capacity) throw new Error("FULL");
        // Re-check the monthly allowance (two bookings at once).
        if (usedIncluded && membershipId) {
          const used = await includedUsedInMonth(membershipId, start, tx);
          if (used >= includedLimit) throw new Error("NO_INCLUDED");
        }
        if (creditsUsed > 0) {
          const charged = await tx.membership.updateMany({
            where: { id: packId ?? membershipId!, creditsRemaining: { gte: creditsUsed } },
            data: { creditsRemaining: { decrement: creditsUsed } },
          });
          if (charged.count === 0) throw new Error("NO_CREDITS");
        }
        return tx.saunaBooking.create({
          data: {
            userId: user.id,
            startsAt: start,
            endsAt: end,
            people,
            privacy,
            program,
            guestNames: input.guestNames?.trim().slice(0, 200) || null,
            membershipId,
            packId,
            creditsUsed,
            usedIncluded,
            bookedBy: input.staff ? "STAFF" : "MEMBER",
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );

    // Confirmations (best effort — never block the booking).
    const when = `${dayLabelLong(start)}, ${rangeLabel(start, end)} (${minutes} min)`;
    await notifyStudio(
      `Sauna booked: ${user.firstName} ${user.lastName}`,
      `${user.firstName} ${user.lastName} booked the sauna for ${when}` +
        (people > 1 ? ` (${people} people)` : "") +
        (progName ? ` · ${progName} program` : "") +
        ` · ${privacy === "OPEN" ? (check.joining ? "joined an open session" : "open session") : "private"}` +
        (input.staff ? " — booked by staff." : ".")
    );
    if (user.email) {
      await sendEmail(
        user.email,
        `Your sauna session — ${when}`,
        `Hi ${user.firstName},\n\nYou're booked for the ${s.name}:\n${when}` +
          (progName ? `\nProgram: ${progName}` : "") +
          (people > 1 ? ` · ${people} people` : "") +
          (privacy === "OPEN"
            ? "\nOpen session — other members may join you."
            : "\nPrivate session — the sauna is all yours.") +
          `\n\nPlease arrive about 5 minutes early and bring water. Your time starts at your reserved time.\n\n` +
          (s.cancelHours > 0
            ? `Need to cancel? Cancel from your account at least ${s.cancelHours} hour${s.cancelHours === 1 ? "" : "s"} before and you'll get your session back.\n\n`
            : "") +
          `See you soon!\nDwell Studio`
      ).catch(() => {});
    }
    return { ok: true, id: booking.id };
  } catch (e: any) {
    if (e?.message === "NO_CREDITS")
      return { ok: false, needPlan: true, error: "You don't have enough sauna sessions left." };
    if (e?.message === "FULL")
      return { ok: false, error: "That open session just filled up — please pick another time." };
    if (e?.message === "NO_INCLUDED")
      return {
        ok: false,
        needPlan: true,
        error: "You've used your included sauna sessions for this month.",
      };
    if (
      e?.message === "TAKEN" ||
      (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034")
    )
      return { ok: false, error: "Sorry — that time was just taken. Please pick another." };
    throw e;
  }
}

// Cancel a sauna booking. Members get their session(s) back when they cancel
// in time; staff choose whether to refund.
export async function cancelSauna(
  bookingId: string,
  opts: { userId?: string; staff?: boolean; refund?: boolean }
): Promise<{ ok: true; refunded: boolean } | { ok: false; error: string }> {
  const b = await prisma.saunaBooking.findUnique({ where: { id: bookingId } });
  if (!b || (opts.userId && b.userId !== opts.userId))
    return { ok: false, error: "Booking not found." };
  if (b.status !== "BOOKED") return { ok: false, error: "This booking isn't active." };

  const s = await getSaunaSettings();
  const now = studioNow();
  if (!opts.staff && b.startsAt.getTime() <= now.getTime())
    return { ok: false, error: "This session has already started." };
  const inTime = b.startsAt.getTime() - now.getTime() >= s.cancelHours * 60 * MIN;
  const refund = opts.staff ? opts.refund !== false : inTime;

  await prisma.$transaction(async (tx) => {
    const updated = await tx.saunaBooking.updateMany({
      where: { id: b.id, status: "BOOKED" },
      // A late cancel still counts against an included monthly session.
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        lateCancel: !refund && b.usedIncluded,
      },
    });
    const packId = b.packId ?? b.membershipId;
    if (updated.count > 0 && refund && packId && b.creditsUsed > 0) {
      await tx.membership.update({
        where: { id: packId },
        data: { creditsRemaining: { increment: b.creditsUsed } },
      });
    }
  });
  return { ok: true, refunded: refund && (b.creditsUsed > 0 || b.usedIncluded) };
}

// Upcoming sauna sessions for a member.
export function upcomingSaunaBookings(userId: string) {
  const now = studioNow();
  return prisma.saunaBooking.findMany({
    where: {
      userId,
      status: "BOOKED",
      endsAt: { gt: now },
    },
    orderBy: { startsAt: "asc" },
    include: { membership: { include: { plan: true } } },
  });
}

// Change a booking's time, length, private/open or health program.
// Members can change their own time and length up to the free-cancellation
// window before it; staff can change anything, any time. The new time gets
// the same checks as a new booking (hours, gap between sessions, open
// sessions); credits are unchanged. Changing the program or length of an
// open session that others have joined changes it for everyone in it.
export type SaunaEdit = {
  startsAt?: string;
  minutes?: number;
  privacy?: "PRIVATE" | "OPEN";
  program?: string | null;
};

export async function editSaunaBooking(
  bookingId: string,
  edit: SaunaEdit,
  opts: { userId?: string; staff?: boolean }
): Promise<{ ok: true; when: string } | { ok: false; error: string }> {
  const b = await prisma.saunaBooking.findUnique({
    where: { id: bookingId },
    include: { user: true, membership: { include: { plan: true } } },
  });
  if (!b || (opts.userId && b.userId !== opts.userId)) return { ok: false, error: "Booking not found." };
  if (b.status !== "BOOKED") return { ok: false, error: "This booking isn't active." };
  const s = await getSaunaSettings();
  const now = studioNow();
  const staff = Boolean(opts.staff);
  if (!staff) {
    if (b.startsAt.getTime() <= now.getTime())
      return { ok: false, error: "This session has already started." };
    if (b.startsAt.getTime() - now.getTime() < s.cancelHours * 60 * MIN)
      return {
        ok: false,
        error: `It's within ${s.cancelHours} hours of your session, so it can't be moved online — please message Dwell by email or text and we'll help.`,
      };
  }
  const start = edit.startsAt ? new Date(edit.startsAt) : b.startsAt;
  if (isNaN(start.getTime())) return { ok: false, error: "Please choose a day and time." };
  const moving = start.getTime() !== b.startsAt.getTime();

  // What it becomes. Only staff change private/open and the program.
  const oldMinutes = Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / MIN);
  const oldPrivacy = b.privacy === "OPEN" ? "OPEN" : "PRIVATE";
  const privacy: "PRIVATE" | "OPEN" = staff && edit.privacy ? edit.privacy : oldPrivacy;
  const program = staff && edit.program !== undefined ? edit.program || null : b.program;
  const def = program ? programByKey(program) : null;
  if (program && !def) return { ok: false, error: "That sauna program isn't available." };
  let wanted: number;
  if (def) {
    // A new program sets the length; an unchanged one keeps it.
    wanted =
      program !== b.program
        ? s.programs.find((x) => x.key === program)?.minutes ?? def.minutes
        : oldMinutes;
  } else {
    wanted = Math.round(Number(edit.minutes) || oldMinutes);
    if (wanted !== oldMinutes && !s.lengths.includes(wanted))
      return { ok: false, error: `Sessions are ${s.lengths.join(" or ")} minutes — please pick one.` };
  }
  if (!moving && wanted === oldMinutes && program === b.program && privacy === oldPrivacy)
    return { ok: false, error: "Nothing changed." };
  if (!staff) {
    const last = new Date(`${dayKey(now)}T00:00:00Z`).getTime() + s.bookAheadDays * 24 * 60 * MIN;
    if (start.getTime() >= last) return { ok: false, error: `You can book up to ${s.bookAheadDays} days ahead.` };
  }

  // Others in the same open session (they stay put if this one moves).
  const companions = await prisma.saunaBooking.findMany({
    where: { id: { not: b.id }, startsAt: b.startsAt, status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] } },
    include: { user: true },
  });
  const groupChange = !moving && companions.length > 0 && (wanted !== oldMinutes || program !== b.program);
  if (!moving && companions.length > 0 && privacy === "PRIVATE")
    return {
      ok: false,
      error: `${companions.length} other ${companions.length === 1 ? "person has" : "people have"} joined this open session (${companions
        .map((c) => c.user.firstName)
        .join(", ")}), so it can't be made private. Keep it open, or move them first.`,
    };

  const day = dayKey(start);
  const dayStartMs = new Date(`${day}T00:00:00Z`).getTime();
  const skip = new Set([b.id, ...(groupChange ? companions.map((c) => c.id) : [])]);
  // Everything else in the sauna that day.
  const busy = (await busyBetween(new Date(dayStartMs), new Date(dayStartMs + 24 * 60 * MIN), b.userId)).filter(
    (x) => !(x.id && skip.has(x.id))
  );
  const people = b.people + (groupChange ? companions.reduce((n, c) => n + c.people, 0) : 0);
  const check = checkStart(start, s, busy, now, {
    privacy,
    people,
    ignoreNotice: staff,
    minutes: wanted,
  });
  if (!check.ok) {
    const next = check.mine ? null : nextFreeStart(start, s, busy, now, staff, wanted);
    return { ok: false, error: check.reason + (next ? ` The next open time that day is ${clockLabel(next)}.` : "") };
  }
  // Moving into someone's open session: share its program and length.
  const finalMinutes = check.minutes;
  const finalProgram = check.joining ? check.program ?? null : program;

  // The plan that paid for it has to cover the new day too (members only —
  // staff can move anything).
  if (!staff && moving && b.membership) {
    const plan = b.membership.plan;
    const isPack = plan.category === "SAUNA" && plan.kind !== "UNLIMITED";
    if (!isPack) {
      const access = await saunaMemberships(b.userId);
      const m = [...access.unlimitedAll, ...access.included].find((x) => x.id === b.membershipId);
      if (!m)
        return { ok: false, error: `Your ${plan.name} isn't active anymore — please message Dwell and we'll help.` };
      if (!coversOn(m.coverage, start))
        return {
          ok: false,
          error: `Your ${plan.name} ${coverageGap(m.coverage, start)}, so it can't cover that day. Please pick an earlier day.`,
        };
      if (b.usedIncluded && monthKey(start) !== monthKey(b.startsAt)) {
        const used = await includedUsedInMonth(m.id, start);
        if (used >= m.plan.saunaPerMonth)
          return {
            ok: false,
            error: `You've already used your included sauna session${m.plan.saunaPerMonth === 1 ? "" : "s"} for ${start.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })}.`,
          };
      }
    }
  }
  // One session a day (not counting this one).
  if (!staff && s.dailyLimit > 0 && dayKey(b.startsAt) !== day) {
    const mine = await prisma.saunaBooking.count({
      where: {
        userId: b.userId,
        id: { not: b.id },
        status: { in: ["BOOKED", "ATTENDED"] },
        startsAt: { gte: new Date(dayStartMs), lt: new Date(dayStartMs + 24 * 60 * MIN) },
      },
    });
    if (mine >= s.dailyLimit) return { ok: false, error: "You already have a sauna session that day." };
  }

  const end = new Date(start.getTime() + finalMinutes * MIN);
  try {
    await prisma.$transaction(
      async (tx) => {
        const gap = s.bufferMinutes * MIN;
        const inWay = await tx.saunaBooking.findMany({
          where: {
            id: { notIn: Array.from(skip) },
            status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] },
            startsAt: { lt: new Date(end.getTime() + gap) },
            endsAt: { gt: new Date(start.getTime() - gap) },
          },
          select: { startsAt: true, people: true, privacy: true },
        });
        const same = inWay.filter((x) => x.startsAt.getTime() === start.getTime());
        if (inWay.length > same.length) throw new Error("TAKEN");
        if (same.length > 0 && (privacy === "PRIVATE" || same.some((x) => x.privacy === "PRIVATE")))
          throw new Error("TAKEN");
        if (same.reduce((n, x) => n + x.people, 0) + people > s.capacity) throw new Error("TAKEN");
        const data = { startsAt: start, endsAt: end, privacy, program: finalProgram };
        await tx.saunaBooking.update({
          where: { id: b.id },
          data: { ...data, ...(moving ? { reminderSentAt: null } : {}) },
        });
        if (groupChange)
          await tx.saunaBooking.updateMany({
            where: { id: { in: companions.map((c) => c.id) } },
            data: { endsAt: end, program: finalProgram },
          });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (e: any) {
    if (e?.message === "TAKEN" || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034"))
      return { ok: false, error: "Sorry — that time was just taken. Please pick another." };
    throw e;
  }

  const progName = programName(finalProgram);
  const when = `${dayLabelLong(start)}, ${rangeLabel(start, end)} (${finalMinutes} min)`;
  const was = `${dayLabelLong(b.startsAt)}, ${rangeLabel(b.startsAt, b.endsAt)}`;
  const details =
    `${when}` +
    (progName ? ` · ${progName} program` : " · just sauna") +
    ` · ${privacy === "OPEN" ? "open session" : "private"}`;
  await notifyStudio(
    `Sauna session changed: ${b.user.firstName} ${b.user.lastName}`,
    `${b.user.firstName} ${b.user.lastName}'s sauna session (was ${was}) is now ${details}` +
      (groupChange ? ` — also updated for ${companions.map((c) => c.user.firstName).join(", ")}` : "") +
      (staff ? " (changed by staff)." : ".")
  );
  const notify = [b.user, ...(groupChange ? companions.map((c) => c.user) : [])];
  for (const u of notify) {
    if (!u.email) continue;
    await sendEmail(
      u.email,
      `Your sauna session has been updated`,
      `Hi ${u.firstName},\n\nYour sauna session is now:\n${details}\n\n(It was ${was}.)\n\nSee you soon!\nDwell Studio`
    ).catch(() => {});
  }
  return { ok: true, when: details };
}

// Members' "Change time": a new time (and optionally length).
export function rescheduleSauna(
  bookingId: string,
  startsAtIso: string,
  opts: { userId?: string; staff?: boolean; minutes?: number }
) {
  return editSaunaBooking(bookingId, { startsAt: startsAtIso, minutes: opts.minutes }, opts);
}

// A member's sauna at a glance — what they have left, how often they come,
// what's coming up and their history. Shown on their Account page and on
// their CRM profile.
export async function saunaUsage(userId: string) {
  const now = studioNow();
  const { start: monthStart, end: monthEnd } = monthRange(now);
  const visitedWhere = {
    userId,
    OR: [{ status: "ATTENDED" }, { status: "BOOKED", endsAt: { lte: now } }],
  };
  const [access, bookings, visits, thisMonth, noShows, lateCancels, firstVisit] = await Promise.all([
    saunaMemberships(userId),
    prisma.saunaBooking.findMany({
      where: { userId },
      orderBy: { startsAt: "desc" },
      take: 60,
      include: { membership: { include: { plan: { select: { name: true, kind: true, category: true } } } } },
    }),
    prisma.saunaBooking.count({ where: visitedWhere }),
    prisma.saunaBooking.count({
      where: {
        userId,
        startsAt: { gte: monthStart, lt: monthEnd },
        OR: [{ status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] } }, { lateCancel: true }],
      },
    }),
    prisma.saunaBooking.count({ where: { userId, status: "NO_SHOW" } }),
    prisma.saunaBooking.count({ where: { userId, status: "CANCELLED", lateCancel: true } }),
    prisma.saunaBooking.findFirst({ where: visitedWhere, orderBy: { startsAt: "asc" }, select: { startsAt: true } }),
  ]);
  const included = await Promise.all(
    access.included.map(async (m) => {
      const used = await includedUsedInMonth(m.id, now);
      return { id: m.id, name: m.plan.name, perMonth: m.plan.saunaPerMonth, used, left: Math.max(0, m.plan.saunaPerMonth - used) };
    })
  );
  const isUpcoming = (b: (typeof bookings)[number]) => b.status === "BOOKED" && b.endsAt > now;
  return {
    now,
    unlimited: access.unlimited ? { name: access.unlimited.plan.name } : null,
    included,
    packCredits: access.credits,
    stats: { visits, thisMonth, noShows, lateCancels, firstVisit: firstVisit?.startsAt ?? null },
    upcoming: bookings.filter(isUpcoming).reverse(),
    history: bookings.filter((b) => !isUpcoming(b)),
  };
}
export type SaunaUsage = Awaited<ReturnType<typeof saunaUsage>>;
