"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { stripe, stripeEnabled } from "@/lib/stripe";
import { grantMembership } from "@/lib/membership";
import { activeSale } from "@/lib/sale";
import { salePricing } from "@/lib/saleCheckout";
import { markOfferUsed, usableOffer } from "@/lib/offers";
import { giftDiscountFor, markGiftDiscountUsed, qrDiscountMonths } from "@/lib/qrDiscount";
import { withGiftPrice } from "@/lib/giftTypes";
import { studioNow } from "@/lib/time";
import { currentMonthly, refreshMonthlyFromStripe, upgradeMembership } from "@/lib/upgrade";
import { notifyStudio } from "@/lib/notify";
import { sendEmail } from "@/lib/messaging";
import { money } from "@/lib/format";

function siteOrigin(): string {
  if (process.env.NEXT_PUBLIC_BASE_URL) return process.env.NEXT_PUBLIC_BASE_URL;
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return `${proto}://${host}`;
}

async function ensureCustomer(user: {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  stripeCustomerId: string | null;
}): Promise<string> {
  // A saved customer id is only valid in the Stripe mode it was created in.
  // After switching test → live keys, an old test customer id won't resolve,
  // so verify it still exists and fall through to create a fresh one if not.
  if (user.stripeCustomerId) {
    try {
      const existing = await stripe!.customers.retrieve(user.stripeCustomerId);
      if (!("deleted" in existing) || !existing.deleted) {
        return user.stripeCustomerId;
      }
    } catch {
      // Not found in the current mode — create a new customer below.
    }
  }
  const customer = await stripe!.customers.create({
    email: user.email,
    name: `${user.firstName} ${user.lastName}`,
    metadata: { userId: user.id },
  });
  await prisma.user.update({
    where: { id: user.id },
    data: { stripeCustomerId: customer.id },
  });
  return customer.id;
}

export async function startCheckout(
  planId: string,
  returnTo?: string,
  offerId?: string,
  // A "% off membership" gift card claimed on the QR page.
  giftId?: string
) {
  // Only same-site paths we know about (e.g. back to the sauna booking).
  const back =
    returnTo && /^\/(sauna|memberships)(\?[\w=&%.:+-]*)?$/.test(returnTo)
      ? returnTo
      : "/memberships";
  const join = back.includes("?") ? "&" : "?";
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in." };

  // A private special price for this member (works even on a hidden plan).
  const offer = offerId ? await usableOffer(offerId, user.id, planId) : null;
  if (offerId && !offer)
    return { ok: false, error: "This special price isn't available anymore — please contact the studio." };

  const plan = await prisma.membershipPlan.findUnique({ where: { id: planId } });
  if (!plan || (!plan.active && !offer)) return { ok: false, error: "Plan not available." };
  // Add-ons: only for members who hold one of the plans it adds on to.
  const needs = (plan.requiresPlanIds ?? "").split(",").filter(Boolean);
  if (needs.length > 0 && !offer) {
    const has = await prisma.membership.count({
      where: { userId: user.id, status: "ACTIVE", expiresAt: { gt: new Date() }, planId: { in: needs } },
    });
    if (!has)
      return { ok: false, error: "This add-on is for members with a qualifying membership." };
  }

  // Never sell a second monthly class membership by mistake: someone who
  // already has one upgrades or switches instead (no double charge).
  if (!offer && plan.category === "CLASS" && plan.kind === "UNLIMITED" && !plan.requiresPlanIds) {
    await refreshMonthlyFromStripe(user.id);
    const cm = await currentMonthly(user.id);
    if (cm)
      return {
        ok: false,
        error:
          cm.planId === plan.id
            ? `You already have ${plan.name} — you're all set!`
            : cm.source === "INTRO"
            ? `You're on your 2-week intro — choose what continues afterwards in "Your 2-week intro" at the top of your Plans page.`
            : `You already have ${cm.plan.name}. To change to ${plan.name}, use the Upgrade / Switch button on your Plans page — you won't be charged twice.`,
      };
  }

  // A member's special price replaces any sale.
  let sale = offer ? null : activeSale(plan);
  let lockedIn = plan.saleLockedIn;
  let saleMonths = plan.saleMonths;
  // Gift card % off: off the regular price — or the sale, if that's lower.
  let giftUsed: string | null = null;
  if (giftId && !offer && !plan.requiresPlanIds && ["UNLIMITED", "PACK"].includes(plan.kind)) {
    const gift = await giftDiscountFor(user.id, giftId);
    if (!gift)
      return { ok: false, error: "That gift card discount has already been used or has expired — please contact the studio." };
    const months = await qrDiscountMonths();
    const priced = withGiftPrice(plan, gift.pct, months, studioNow());
    if (priced.giftApplied) {
      sale = activeSale(priced, studioNow());
      lockedIn = priced.saleLockedIn;
      saleMonths = priced.saleMonths;
      giftUsed = gift.id;
    }
  }

  // No Stripe configured → keep the demo behaviour (grant instantly).
  if (!stripeEnabled()) {
    const m = await grantMembership(user.id, plan, {
      pricePaidCents: offer?.priceCents ?? sale?.saleCents ?? plan.priceCents,
    });
    await markOfferUsed(offer?.id, m.id);
    await markGiftDiscountUsed(giftUsed);
    revalidatePath("/memberships");
    revalidatePath("/schedule");
    revalidatePath("/sauna");
    return { ok: true, granted: true };
  }

  const customerId = await ensureCustomer(user);
  const origin = siteOrigin();
  const isSubscription = plan.kind === "UNLIMITED";
  const pricing = offer
    ? // Charged at their special price (and it stays their monthly price).
      { ok: true as const, unitAmount: offer.priceCents, allowPromotionCodes: false, discounts: undefined }
    : await salePricing({
        fullCents: plan.priceCents,
        saleCents: sale?.saleCents ?? null,
        subscription: isSubscription,
        lockedIn,
        months: saleMonths,
        kind: giftUsed ? "gift" : "sale",
      });
  if (!pricing.ok) return { ok: false, error: pricing.error };
  const meta = {
    userId: user.id,
    planId: plan.id,
    ...(offer ? { offerId: offer.id } : {}),
    ...(giftUsed ? { giftCodeId: giftUsed } : {}),
  };

  const session = await stripe!.checkout.sessions.create({
    mode: isSubscription ? "subscription" : "payment",
    customer: customerId,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: pricing.unitAmount,
          product_data: { name: plan.name, description: plan.description ?? undefined },
          ...(isSubscription ? { recurring: { interval: "month" as const } } : {}),
        },
      },
    ],
    metadata: meta,
    ...(isSubscription
      ? { subscription_data: { metadata: meta } }
      : { payment_intent_data: { metadata: meta } }),
    success_url: `${origin}${back}${join}status=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}${back}${join}status=cancel`,
    ...(pricing.discounts
      ? { discounts: pricing.discounts }
      : { allow_promotion_codes: pricing.allowPromotionCodes || undefined }),
  });

  return { ok: true, url: session.url };
}

export async function openBillingPortal() {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in." };
  if (!stripeEnabled() || !user.stripeCustomerId)
    return { ok: false, error: "Billing management isn't available yet." };

  const portal = await stripe!.billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${siteOrigin()}/memberships`,
  });
  return { ok: true, url: portal.url };
}

// Cancel a membership immediately (and its Stripe subscription, if any).
const fmtDay = (d: Date) =>
  d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

// A member cancels a plan, always with a reason; the studio is notified.
// Monthly memberships run to the end of the month they've paid for (no
// more charges); packs and others end right away.
export async function cancelMembership(membershipId: string, reason?: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in." };
  const why = reason?.trim().slice(0, 300) || "";
  if (!why) return { ok: false, error: "Please tell us why you're cancelling." };

  const m = await prisma.membership.findUnique({
    where: { id: membershipId },
    include: { plan: true },
  });
  if (!m || m.userId !== user.id)
    return { ok: false, error: "Membership not found." };

  const monthly = m.plan.kind === "UNLIMITED" && Boolean(m.stripeSubscriptionId);
  if (m.stripeSubscriptionId && stripeEnabled()) {
    try {
      // End at the close of the paid month rather than cutting access now.
      await stripe!.subscriptions.update(m.stripeSubscriptionId, { cancel_at_period_end: true });
    } catch {
      // Already cancelled or not found in Stripe — fall through to local update.
    }
  }

  await prisma.membership.update({
    where: { id: m.id },
    data: {
      autoRenew: false,
      cancelReason: why,
      cancelRequestedAt: new Date(),
      // Monthly: keeps access until it runs out. Others end now.
      ...(monthly ? {} : { status: "CANCELLED" }),
    },
  });

  await notifyStudio(
    `Cancellation: ${user.firstName} ${user.lastName} — ${m.plan.name}`,
    `${user.firstName} ${user.lastName} (${user.email}) cancelled their ${m.plan.name}.` +
      (monthly ? ` They keep access until ${fmtDay(m.expiresAt)} and won't be charged again.` : "") +
      `\n\nReason: ${why}\n\nSee their profile in the CRM to reach out.`
  );

  revalidatePath("/memberships");
  revalidatePath("/schedule");
  return { ok: true };
}

// A member pauses a monthly membership for 1–3 months, with a reason. The
// pause starts when their paid month ends: no charges and no access until it
// resumes on its own. The studio is notified.
export async function pauseMembership(membershipId: string, months: number, reason?: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in." };
  const why = reason?.trim().slice(0, 300) || "";
  if (!why) return { ok: false, error: "Please tell us why you're pausing." };
  const n = Math.round(months);
  if (![1, 2, 3].includes(n)) return { ok: false, error: "Choose 1, 2 or 3 months." };

  const m = await prisma.membership.findUnique({
    where: { id: membershipId },
    include: { plan: true },
  });
  if (!m || m.userId !== user.id) return { ok: false, error: "Membership not found." };
  if (m.plan.kind !== "UNLIMITED" || m.status !== "ACTIVE")
    return { ok: false, error: "Only an active monthly membership can be paused." };
  if (m.pausedUntil && m.pausedUntil > new Date())
    return { ok: false, error: "This membership is already paused." };

  const from = m.expiresAt > new Date() ? m.expiresAt : new Date();
  const until = new Date(from);
  until.setMonth(until.getMonth() + n);

  if (m.stripeSubscriptionId && stripeEnabled()) {
    try {
      await stripe!.subscriptions.update(m.stripeSubscriptionId, {
        pause_collection: { behavior: "void", resumes_at: Math.floor(until.getTime() / 1000) },
      });
    } catch (e: any) {
      return { ok: false, error: `We couldn't pause it just now — please try again or contact the studio.` };
    }
  }

  await prisma.membership.update({
    where: { id: m.id },
    data: { pausedFrom: from, pausedUntil: until, pauseReason: why },
  });

  await notifyStudio(
    `Pause: ${user.firstName} ${user.lastName} — ${m.plan.name}`,
    `${user.firstName} ${user.lastName} (${user.email}) paused their ${m.plan.name} for ${n} month${n === 1 ? "" : "s"}: ` +
      `from ${fmtDay(from)} until ${fmtDay(until)} (no charges in between; billing resumes on its own).` +
      `\n\nReason: ${why}`
  );

  revalidatePath("/memberships");
  return { ok: true, from: fmtDay(from), until: fmtDay(until) };
}

// Upgrade their monthly membership: the difference today, the new monthly
// price from their usual renewal date (see lib/upgrade.ts).
export async function upgradeMyMembership(membershipId: string, newPlanId: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Please sign in." };
  const res = await upgradeMembership(user.id, membershipId, newPlanId);
  if (res.ok) {
    revalidatePath("/memberships");
    revalidatePath("/account");
    revalidatePath("/schedule");
    revalidatePath("/sauna");
  }
  return res;
}

// When an upgrade or switch can't be done automatically (e.g. a membership
// paid by cash or set up by hand): send the studio a request instead of
// selling a second membership.
export async function requestPlanChange(planId: string, note?: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Please sign in." };
  const [plan, cm] = await Promise.all([
    prisma.membershipPlan.findUnique({ where: { id: planId } }),
    currentMonthly(user.id),
  ]);
  if (!plan) return { ok: false as const, error: "Plan not found." };
  const from = cm ? `${cm.plan.name} (${money(cm.customPriceCents ?? cm.plan.priceCents)}/mo)` : "no current membership";
  const clean = (note ?? "").trim().slice(0, 500);
  await notifyStudio(
    `Plan change request: ${user.firstName} ${user.lastName} → ${plan.name}`,
    `${user.firstName} ${user.lastName} (${user.email}${user.phone ? `, ${user.phone}` : ""}) would like to change from ${from} to ${plan.name} (${money(plan.priceCents)}/mo).` +
      (clean ? `\n\nTheir note: ${clean}` : "") +
      `\n\nTheir membership couldn't be changed automatically (it isn't billed through the website), so please set it up in the CRM.`
  );
  if (user.email)
    await sendEmail(
      user.email,
      `We got your request to switch to ${plan.name}`,
      `Hi ${user.firstName},\n\nThank you! We've received your request to switch to ${plan.name} and will reach out shortly to get you set up — you won't be charged twice.\n\nDwell Studio`
    ).catch(() => {});
  return { ok: true as const };
}
