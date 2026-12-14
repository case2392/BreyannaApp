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

export type IntroSettings = {
  priceCents: number;
  days: number;
  introPlanId: string | null;
  reminderDays: number;
};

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
  };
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
  const endsAt = opts.endsAt ?? new Date(Date.now() + s.days * DAY);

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

  const ends = introDateLabel(endsAt);
  await notifyStudio(
    `New 2-week intro: ${user.firstName} ${user.lastName}`,
    `${user.firstName} ${user.lastName} (${user.email}${user.phone ? `, ${user.phone}` : ""}) started the 2-week intro — ${introPlan.name} for ${money(opts.pricePaidCents)}.` +
      `\nEnds ${ends}, then continues on ${continuePlan.name} at ${money(continuePlan.priceCents)}/month.` +
      `\n\nSee everyone on CRM → Intro offers.`
  );
  await sendEmail(
    user.email,
    `Welcome to Dwell — your 2 weeks start now! 🤍`,
    `Hi ${user.firstName},\n\nWe're so glad you're here! Your 2-week intro is active: unlimited classes and infrared sauna with ${introPlan.name}, through ${ends}.\n\n` +
      `Book your first class: ${site()}/schedule\nBook the sauna: ${site()}/sauna\n\n` +
      `After your 2 weeks, your ${continuePlan.name} membership begins at ${money(continuePlan.priceCents)}/month on the card you used today. ` +
      `Want a different membership, or not ready to continue? You can change that anytime before ${ends} here: ${site()}/memberships#intro\n\n` +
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
    const ends = introDateLabel(i.endsAt);
    const next = i.continuing && plan
      ? `On ${ends}, your ${plan.name} membership begins at ${money(plan.priceCents)}/month on the card you used for your intro — nothing else to do!`
      : `You chose not to continue after your intro, so your access ends ${ends} and you won't be charged.`;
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
      `${intro.user.firstName} ${intro.user.lastName} ${continuing ? "decided to continue" : "chose not to continue"} after their 2-week intro (ends ${introDateLabel(intro.endsAt)}).` +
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
    endsAt,
  });
}
