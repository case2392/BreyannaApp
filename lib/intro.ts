// The 2-week intro offer (in-studio QR cards): e.g. 2 weeks of Dwell
// Collective (unlimited classes + sauna) for $40. They choose the membership
// that starts afterwards (Dwell Collective pre-selected) and Stripe charges
// the same card when the 2 weeks end — unless they switch or choose not to
// continue first. New clients only.
//
// Stripe: one Checkout in subscription mode — the chosen membership with a
// trial until the intro ends, plus the $40 as a one-time item charged today.

import { prisma } from "./db";
import { stripe, stripeEnabled } from "./stripe";
import { notifyStudio } from "./notify";
import { sendEmail } from "./messaging";
import { money } from "./format";
import { grantMembership } from "./membership";
import { toStudioWallClock } from "./time";
import { freeWeekOver, getFreeWeek } from "./freeWeek";

export type IntroSettings = {
  priceCents: number;
  days: number;
  introPlanId: string | null;
  reminderDays: number;
  // Fixed dates (e.g. Grand Opening): anyone who buys through `fixedUntil`
  // gets fixedStart – fixedEnd (studio dates, both included), whenever they
  // pay. After that, intros run `days` from the day they pay.
  fixedStart: string | null;
  fixedEnd: string | null;
  fixedUntil: string | null;
};

// Grand Opening: buy through Mon Dec 21 → intro Mon Dec 21 – Sun Jan 3.
const GRAND_OPENING = { fixedStart: "2026-12-21", fixedEnd: "2027-01-03", fixedUntil: "2026-12-21" };
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

const KEY = "introOffer";
const DAY = 24 * 3600e3;

// The intro plan defaults to Dwell Collective.
async function defaultIntroPlanId() {
  const p = await prisma.membershipPlan.findFirst({
    where: { category: "CLASS", kind: "UNLIMITED", name: { contains: "collective", mode: "insensitive" } },
    orderBy: { active: "desc" },
    select: { id: true },
  });
  return p?.id ?? null;
}

export async function getIntroSettings(): Promise<IntroSettings> {
  let raw: any = {};
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
    raw = row ? JSON.parse(row.value) : {};
  } catch {}
  const n = (v: unknown, min: number, max: number, d: number) => {
    const x = Math.round(Number(v));
    return Number.isFinite(x) && x >= min && x <= max ? x : d;
  };
  return {
    priceCents: n(raw.priceCents, 100, 100000, 4000),
    days: n(raw.days, 3, 60, 14),
    introPlanId: typeof raw.introPlanId === "string" && raw.introPlanId ? raw.introPlanId : await defaultIntroPlanId(),
    reminderDays: n(raw.reminderDays, 1, 7, 3),
    fixedStart: raw.fixedStart === null ? null : isDay(raw.fixedStart) ? raw.fixedStart : GRAND_OPENING.fixedStart,
    fixedEnd: raw.fixedEnd === null ? null : isDay(raw.fixedEnd) ? raw.fixedEnd : GRAND_OPENING.fixedEnd,
    fixedUntil: raw.fixedUntil === null ? null : isDay(raw.fixedUntil) ? raw.fixedUntil : GRAND_OPENING.fixedUntil,
  };
}

// Midnight at the start of a studio date ("2026-12-21"), as a real instant.
export function studioMidnight(day: string): Date {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const offset = toStudioWallClock(new Date(guess + 6 * 3600e3)).getTime() - (guess + 6 * 3600e3);
  return new Date(guess - offset);
}

const studioToday = (now: Date) => toStudioWallClock(now).toISOString().slice(0, 10);

// When an intro bought now would run: the fixed dates while they apply, or
// `days` from now. endsAt is when the membership begins (the day after the
// last intro day, at midnight, for fixed dates).
export function introWindow(s: IntroSettings, now = new Date()): { startsAt: Date; endsAt: Date; fixed: boolean } {
  if (s.fixedStart && s.fixedEnd && s.fixedUntil && studioToday(now) <= s.fixedUntil && s.fixedEnd >= s.fixedStart) {
    const end = new Date(Date.parse(`${s.fixedEnd}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
    const startsAt = studioMidnight(s.fixedStart);
    return { startsAt: startsAt > now ? startsAt : now, endsAt: studioMidnight(end), fixed: true };
  }
  return { startsAt: now, endsAt: new Date(now.getTime() + s.days * DAY), fixed: false };
}

export async function saveIntroSettings(s: Partial<IntroSettings>) {
  const cur = await getIntroSettings();
  const value = JSON.stringify({ ...cur, ...s });
  await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

// Memberships they can continue with: public monthly class memberships.
export function continuePlansQuery() {
  return prisma.membershipPlan.findMany({
    where: { active: true, requiresPlanIds: null, category: "CLASS", kind: "UNLIMITED" },
    orderBy: { priceCents: "asc" },
  });
}

// New clients only: never had a monthly membership, and haven't done the
// intro before.
export async function introEligible(userId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const [prior, hadMembership] = await Promise.all([
    prisma.introOffer.count({ where: { userId } }),
    prisma.membership.count({ where: { userId, plan: { kind: "UNLIMITED" } } }),
  ]);
  if (prior > 0) return { ok: false, reason: "You've already enjoyed our 2-week intro." };
  if (hadMembership > 0)
    return { ok: false, reason: "Our 2-week intro is for brand-new clients — and you're already part of the Dwell family!" };
  return { ok: true };
}

// "Monday, Dec 28" in the studio's time zone.
export function introDateLabel(d: Date) {
  return toStudioWallClock(d).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// The last day of the intro (endsAt is the moment the membership begins).
export const introLastDay = (endsAt: Date) => introDateLabel(new Date(endsAt.getTime() - 60e3));

const site = () => process.env.NEXT_PUBLIC_BASE_URL || "https://www.dwellstudiolnk.com";

// Start the intro after payment: the intro plan's access until endsAt, plus
// the record of what continues. Idempotent per checkout.
export async function activateIntro(opts: {
  userId: string;
  continuePlanId: string;
  giftCodeId?: string | null;
  stripeSubscriptionId?: string | null;
  stripeCheckoutId?: string | null;
  pricePaidCents: number;
  startsAt?: Date;
  endsAt?: Date;
}) {
  if (opts.stripeCheckoutId) {
    const done = await prisma.introOffer.findUnique({ where: { stripeCheckoutId: opts.stripeCheckoutId } });
    if (done) return done;
  }
  const s = await getIntroSettings();
  const introPlan = s.introPlanId ? await prisma.membershipPlan.findUnique({ where: { id: s.introPlanId } }) : null;
  const continuePlan = await prisma.membershipPlan.findUnique({ where: { id: opts.continuePlanId } });
  const user = await prisma.user.findUnique({ where: { id: opts.userId } });
  if (!introPlan || !continuePlan || !user) throw new Error("Intro setup is incomplete.");
  const win = introWindow(s);
  const endsAt = opts.endsAt ?? win.endsAt;
  // Fixed dates (Grand Opening): starts on the set day, whenever they paid.
  const startsAt = opts.startsAt ?? win.startsAt;

  const intro = await prisma.$transaction(async (tx) => {
    const m = await tx.membership.create({
      data: {
        userId: user.id,
        planId: introPlan.id,
        status: "ACTIVE",
        creditsRemaining: 0,
        expiresAt: endsAt,
        pricePaidCents: opts.pricePaidCents,
        source: "INTRO",
        autoRenew: false,
        grandfathered: false,
      },
    });
    const row = await tx.introOffer.create({
      data: {
        userId: user.id,
        giftCodeId: opts.giftCodeId ?? null,
        introMembershipId: m.id,
        introPlanId: introPlan.id,
        continuePlanId: continuePlan.id,
        stripeSubscriptionId: opts.stripeSubscriptionId ?? null,
        stripeCheckoutId: opts.stripeCheckoutId ?? null,
        pricePaidCents: opts.pricePaidCents,
        startsAt,
        endsAt,
      },
    });
    if (opts.giftCodeId)
      await tx.giftCode.updateMany({
        where: { id: opts.giftCodeId },
        data: { memberId: user.id, interestPlanId: continuePlan.id, interestAt: new Date(), handled: true },
      });
    return row;
  });

  const first = introDateLabel(startsAt);
  const last = introLastDay(endsAt);
  const begins = introDateLabel(endsAt);
  const later = startsAt.getTime() > Date.now() + 3600e3;
  const fw = await getFreeWeek();
  const freeOn = fw.enabled && !freeWeekOver(fw, toStudioWallClock(new Date()));
  await notifyStudio(
    `New 2-week intro: ${user.firstName} ${user.lastName}`,
    `${user.firstName} ${user.lastName} (${user.email}${user.phone ? `, ${user.phone}` : ""}) bought the 2-week intro — ${introPlan.name} for ${money(opts.pricePaidCents)}.` +
      `\nRuns ${first} – ${last}, then ${continuePlan.name} at ${money(continuePlan.priceCents)}/month starts ${begins}.` +
      `\n\nSee everyone on CRM → Intro offers.`
  );
  await sendEmail(
    user.email,
    later ? `Welcome to Dwell — your 2 weeks start ${first}! 🤍` : `Welcome to Dwell — your 2 weeks start now! 🤍`,
    `Hi ${user.firstName},\n\nWe're so glad you're here! Your 2-week intro — unlimited classes and infrared sauna with ${introPlan.name} — runs ${first} through ${last}.\n\n` +
      (later && freeOn ? `Until then, every class during our ${fw.title} is free — come join us!\n\n` : "") +
      `Book a class: ${site()}/schedule\nBook the sauna: ${site()}/sauna\n\n` +
      `On ${begins}, your ${continuePlan.name} membership begins at ${money(continuePlan.priceCents)}/month on the card you used today. ` +
      `Want a different membership, or not ready to continue? You can change that anytime before ${begins} here: ${site()}/memberships#intro\n\n` +
      `We'll send you a friendly reminder a few days before. Thank you for choosing Dwell — we can't wait to move, worship and grow with you!\n\nDwell Studio`
  ).catch(() => {});
  return intro;
}

// Their membership starts (Stripe charged the card at the end of the intro).
export async function convertIntro(subId: string, periodEnd: Date | undefined, amountPaid: number | null) {
  // Only the first charge after the intro; later renewals are normal.
  const intro = await prisma.introOffer.findUnique({ where: { stripeSubscriptionId: subId }, include: { user: true } });
  if (!intro || !["ACTIVE", "PAYMENT_FAILED"].includes(intro.status)) return false;
  const plan = await prisma.membershipPlan.findUnique({ where: { id: intro.continuePlanId } });
  if (!plan) return false;
  await grantMembership(intro.userId, plan, {
    stripeSubscriptionId: subId,
    periodEnd,
    pricePaidCents: amountPaid ?? plan.priceCents,
  });
  await prisma.introOffer.update({
    where: { id: intro.id },
    data: { status: "CONVERTED", convertedAt: new Date(), continuing: true },
  });
  await notifyStudio(
    `Intro → member: ${intro.user.firstName} ${intro.user.lastName}`,
    `${intro.user.firstName} ${intro.user.lastName} finished the 2-week intro and is now on ${plan.name} (${money(amountPaid ?? plan.priceCents)}/month). 🎉`
  );
  return true;
}

// Stripe couldn't charge the card when the intro ended.
export async function introPaymentFailed(subId: string) {
  const intro = await prisma.introOffer.findUnique({ where: { stripeSubscriptionId: subId }, include: { user: true } });
  if (!intro || intro.status !== "ACTIVE") return false;
  await prisma.introOffer.update({ where: { id: intro.id }, data: { status: "PAYMENT_FAILED" } });
  await notifyStudio(
    `Intro payment didn't go through: ${intro.user.firstName} ${intro.user.lastName}`,
    `${intro.user.firstName} ${intro.user.lastName}'s membership was due to start after their 2-week intro, but the card was declined. Please reach out. (CRM → Intro offers)`
  );
  await sendEmail(
    intro.user.email,
    "Your Dwell membership payment didn't go through",
    `Hi ${intro.user.firstName},\n\nYour 2-week intro has ended and we tried to start your membership, but the payment didn't go through. You can update your card here: ${site()}/memberships\n\nIf you have any questions, just reply — we're happy to help.\n\nDwell Studio`
  ).catch(() => {});
  return true;
}

// The subscription ended (they chose not to continue) before converting.
export async function introSubscriptionEnded(subId: string) {
  const intro = await prisma.introOffer.findUnique({ where: { stripeSubscriptionId: subId } });
  if (!intro || !["ACTIVE", "PAYMENT_FAILED"].includes(intro.status)) return false;
  await prisma.introOffer.update({ where: { id: intro.id }, data: { status: "ENDED", continuing: false } });
  return true;
}

// Reminders N days before the end (to the member, and to the studio to reach
// out), and wrapping up intros that ended. Safe to run often.
export async function runIntroUpkeep() {
  const s = await getIntroSettings();
  const now = new Date();
  await alignGrandOpeningIntros(s);
  const due = await prisma.introOffer.findMany({
    where: { status: "ACTIVE", reminderSentAt: null, endsAt: { gt: now, lte: new Date(now.getTime() + s.reminderDays * DAY) } },
    include: { user: true },
  });
  let reminded = 0;
  for (const i of due) {
    const claimed = await prisma.introOffer.updateMany({ where: { id: i.id, reminderSentAt: null }, data: { reminderSentAt: now } });
    if (claimed.count === 0) continue;
    reminded++;
    const plan = await prisma.membershipPlan.findUnique({ where: { id: i.continuePlanId } });
    const ends = introLastDay(i.endsAt);
    const begins = introDateLabel(i.endsAt);
    const next = i.continuing && plan
      ? `On ${begins}, your ${plan.name} membership begins at ${money(plan.priceCents)}/month on the card you used for your intro — nothing else to do!`
      : `You chose not to continue after your intro, so your last day is ${ends} and you won't be charged.`;
    await sendEmail(
      i.user.email,
      `Your 2-week intro ends ${ends} 🤍`,
      `Hi ${i.user.firstName},\n\nWe've loved having you at Dwell these past couple of weeks! Here's what happens next:\n\n${next}\n\n` +
        `Want to keep going, switch to a different membership, or not continue? It only takes a tap: ${site()}/memberships#intro\n\n` +
        `Thank you for being part of our community — we're so grateful you're here.\n\nDwell Studio`
    ).catch(() => {});
    await notifyStudio(
      `Reach out: ${i.user.firstName} ${i.user.lastName}'s intro ends ${ends}`,
      `${i.user.firstName} ${i.user.lastName}'s 2-week intro ends ${ends}. ` +
        (i.continuing && plan ? `They're set to continue on ${plan.name} (${money(plan.priceCents)}/month).` : "They chose not to continue.") +
        `\nPhone: ${i.user.phone ?? "—"} · Email: ${i.user.email}\n\nCheck them off on CRM → Intro offers once you've reached out.`
    );
  }
  // Wrap up intros that ended.
  const ended = await prisma.introOffer.findMany({ where: { status: "ACTIVE", endsAt: { lte: now } } });
  for (const i of ended) {
    if (!i.continuing) {
      await prisma.introOffer.update({ where: { id: i.id }, data: { status: "ENDED" } });
    } else if (!i.stripeSubscriptionId) {
      // No Stripe (demo): start the membership directly.
      const plan = await prisma.membershipPlan.findUnique({ where: { id: i.continuePlanId } });
      if (plan) await grantMembership(i.userId, plan, { pricePaidCents: plan.priceCents });
      await prisma.introOffer.update({ where: { id: i.id }, data: { status: "CONVERTED", convertedAt: now } });
    }
    // With Stripe, the webhook converts it when the card is charged.
  }
  return { reminded };
}

// --- Member changes during the intro (also used by staff) ------------------

async function stripeProductFor(name: string) {
  const p = await stripe!.products.create({ name });
  return p.id;
}

export async function changeIntroPlan(introId: string, planId: string) {
  const intro = await prisma.introOffer.findUnique({ where: { id: introId } });
  if (!intro || intro.status !== "ACTIVE") return { ok: false as const, error: "Your intro isn't active anymore." };
  const plans = await continuePlansQuery();
  const plan = plans.find((p) => p.id === planId);
  if (!plan) return { ok: false as const, error: "Please choose one of our memberships." };
  if (intro.stripeSubscriptionId && stripeEnabled()) {
    try {
      const sub = await stripe!.subscriptions.retrieve(intro.stripeSubscriptionId);
      const item = sub.items.data.find((x) => x.price?.recurring) ?? sub.items.data[0];
      await stripe!.subscriptions.update(intro.stripeSubscriptionId, {
        items: [
          {
            id: item.id,
            price_data: {
              currency: "usd",
              product: await stripeProductFor(plan.name),
              unit_amount: plan.priceCents,
              recurring: { interval: "month" },
            },
          },
        ],
        proration_behavior: "none",
        metadata: { ...(sub.metadata ?? {}), planId: plan.id },
      });
    } catch {
      return { ok: false as const, error: "We couldn't update that just now — please try again." };
    }
  }
  await prisma.introOffer.update({ where: { id: intro.id }, data: { continuePlanId: plan.id } });
  return { ok: true as const, planName: plan.name };
}

export async function setIntroContinuing(introId: string, continuing: boolean) {
  const intro = await prisma.introOffer.findUnique({ where: { id: introId }, include: { user: true } });
  if (!intro || intro.status !== "ACTIVE") return { ok: false as const, error: "Your intro isn't active anymore." };
  if (intro.stripeSubscriptionId && stripeEnabled()) {
    try {
      // During the trial, ending "at period end" = ending when the intro ends,
      // with no charge. It can be undone until then.
      await stripe!.subscriptions.update(intro.stripeSubscriptionId, { cancel_at_period_end: !continuing });
    } catch {
      return { ok: false as const, error: "We couldn't update that just now — please try again." };
    }
  }
  await prisma.introOffer.update({ where: { id: intro.id }, data: { continuing } });
  if (intro.continuing !== continuing)
    await notifyStudio(
      `${intro.user.firstName} ${intro.user.lastName}: ${continuing ? "continuing" : "not continuing"} after intro`,
      `${intro.user.firstName} ${intro.user.lastName} ${continuing ? "decided to continue" : "chose not to continue"} after their 2-week intro (last day ${introLastDay(intro.endsAt)}).` +
        (continuing ? "" : " A kind check-in might be welcome!")
    );
  return { ok: true as const };
}

// From a completed Stripe Checkout (webhook or the return page).
export async function activateIntroFromCheckout(session: {
  id: string;
  metadata?: Record<string, string> | null;
  subscription?: string | { id: string } | null;
  amount_total?: number | null;
}) {
  const m = session.metadata ?? {};
  if (m.kind !== "intro" || !m.userId || !m.planId) return null;
  const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null;
  let endsAt: Date | undefined;
  if (subId && stripe) {
    try {
      const sub = await stripe.subscriptions.retrieve(subId);
      if (sub.trial_end) endsAt = new Date(sub.trial_end * 1000);
    } catch {}
  }
  return activateIntro({
    userId: m.userId,
    continuePlanId: m.planId,
    giftCodeId: m.giftCodeId ?? null,
    stripeSubscriptionId: subId,
    stripeCheckoutId: session.id,
    pricePaidCents: session.amount_total ?? 0,
    startsAt: m.introStart && !isNaN(Date.parse(m.introStart)) ? new Date(m.introStart) : undefined,
    endsAt,
  });
}

// Once: intros bought before the Grand Opening dates were set get the fixed
// dates too (Mon Dec 21 – Sun Jan 3), including Stripe's charge date.
const ALIGN_FLAG = "introAlignGrandOpening";
async function alignGrandOpeningIntros(s: IntroSettings) {
  try {
    if (!s.fixedStart || !s.fixedEnd || !s.fixedUntil) return;
    if (await prisma.appSetting.findUnique({ where: { key: ALIGN_FLAG } })) return;
    const cutoff = studioMidnight(new Date(Date.parse(`${s.fixedUntil}T00:00:00Z`) + DAY).toISOString().slice(0, 10));
    const win = introWindow(s, new Date(cutoff.getTime() - 60e3));
    const list = await prisma.introOffer.findMany({
      where: { status: "ACTIVE", createdAt: { lt: cutoff }, NOT: { endsAt: win.endsAt } },
    });
    for (const i of list) {
      if (i.stripeSubscriptionId && stripeEnabled()) {
        await stripe!.subscriptions.update(i.stripeSubscriptionId, {
          trial_end: Math.floor(win.endsAt.getTime() / 1000),
          proration_behavior: "none",
        });
      }
      await prisma.introOffer.update({
        where: { id: i.id },
        data: { startsAt: studioMidnight(s.fixedStart), endsAt: win.endsAt, reminderSentAt: null },
      });
      if (i.introMembershipId)
        await prisma.membership.update({ where: { id: i.introMembershipId }, data: { expiresAt: win.endsAt } });
    }
    await prisma.appSetting.create({
      data: { key: ALIGN_FLAG, value: JSON.stringify({ at: new Date().toISOString(), aligned: list.length }) },
    });
  } catch {
    // Try again next time (e.g. Stripe hiccup).
  }
}

// Is a class/sauna time inside an intro membership's dates? (Intro
// memberships only cover their own window.)
export async function introWindows(membershipIds: string[]) {
  if (membershipIds.length === 0) return new Map<string, { start: Date; end: Date }>();
  const rows = await prisma.introOffer.findMany({
    where: { introMembershipId: { in: membershipIds } },
    select: { introMembershipId: true, startsAt: true, endsAt: true },
  });
  // As studio wall-clock values, to compare with class/sauna times.
  return new Map(
    rows.map((r) => [r.introMembershipId!, { start: toStudioWallClock(r.startsAt), end: toStudioWallClock(r.endsAt) }])
  );
}
