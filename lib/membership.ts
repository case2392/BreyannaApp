import { prisma } from "./db";
import { stripe } from "./stripe";
import { notifyStudio } from "./notify";
import { money } from "./format";
import { stripeMonthlyRate } from "./stripeRate";
import { markOfferUsed } from "./offers";
import { markGiftDiscountUsed } from "./qrDiscount";
import type { MembershipPlan } from "@prisma/client";

// Grant (or extend) a membership for a user. Shared by the instant-grant
// fallback and the Stripe webhook so the rules live in one place.
export async function grantMembership(
  userId: string,
  plan: MembershipPlan,
  opts: {
    stripeSubscriptionId?: string;
    pricePaidCents?: number;
    source?: "PURCHASE" | "COMP" | "GIFT";
    giftedByUserId?: string;
    // Stripe subscription's next billing date — used as the access expiry so
    // it renews on the same calendar day each month.
    periodEnd?: Date;
    // Stripe checkout session id — makes granting a purchase idempotent.
    checkoutSessionId?: string;
  } = {}
) {
  const source = opts.source ?? "PURCHASE";
  if (opts.checkoutSessionId) {
    const done = await prisma.membership.findUnique({
      where: { stripeCheckoutId: opts.checkoutSessionId },
    });
    if (done) return done;
  }
  const comp = source === "COMP" || source === "GIFT";
  const isSubscription = plan.kind === "UNLIMITED" && Boolean(opts.stripeSubscriptionId);

  // If this subscription already has a membership, extend it (renewal).
  if (opts.stripeSubscriptionId) {
    const existing = await prisma.membership.findUnique({
      where: { stripeSubscriptionId: opts.stripeSubscriptionId },
    });
    if (existing) {
      let expiresAt: Date;
      if (opts.periodEnd) {
        expiresAt = opts.periodEnd;
      } else {
        const base = existing.expiresAt > new Date() ? existing.expiresAt : new Date();
        expiresAt = new Date(base);
        expiresAt.setMonth(expiresAt.getMonth() + 1);
      }
      return prisma.membership.update({
        where: { id: existing.id },
        data: { status: "ACTIVE", expiresAt, autoRenew: true },
      });
    }
  }

  // Expiry rules:
  //  - Comps & gifts never expire (managed manually by the studio).
  //  - Paid packs/drop-ins never expire (credit-based).
  //  - Paid Unlimited follows Stripe's next billing date (same day each month).
  const expiresAt = new Date();
  if (!comp && plan.kind === "UNLIMITED") {
    if (opts.periodEnd) expiresAt.setTime(opts.periodEnd.getTime());
    else expiresAt.setMonth(expiresAt.getMonth() + 1);
  } else {
    expiresAt.setFullYear(expiresAt.getFullYear() + 50);
  }

  const pricePaidCents = opts.pricePaidCents ?? plan.priceCents;
  // Their monthly rate, locked in at purchase (what Stripe will keep
  // charging). Plan price changes later never affect it.
  const monthlyRate =
    plan.kind !== "UNLIMITED" || comp
      ? null
      : opts.stripeSubscriptionId
      ? (await stripeMonthlyRate(opts.stripeSubscriptionId)) ?? plan.priceCents
      : pricePaidCents;
  let membership;
  try {
  membership = await prisma.membership.create({
    data: {
      stripeCheckoutId: opts.checkoutSessionId ?? null,
      userId,
      planId: plan.id,
      status: "ACTIVE",
      creditsRemaining: plan.kind === "UNLIMITED" ? 0 : plan.credits,
      expiresAt,
      pricePaidCents,
      customPriceCents: monthlyRate,
      source,
      giftedByUserId: opts.giftedByUserId ?? null,
      autoRenew: isSubscription,
      stripeSubscriptionId: opts.stripeSubscriptionId ?? null,
      // New purchases are subject to class gating (existing ones are grandfathered).
      grandfathered: false,
    },
  });
  } catch (e: any) {
    // Confirmed twice at the same moment — the other call already granted it.
    if (opts.checkoutSessionId && e?.code === "P2002") {
      const done = await prisma.membership.findUnique({
        where: { stripeCheckoutId: opts.checkoutSessionId },
      });
      if (done) return done;
    }
    throw e;
  }

  // Notify the studio of a real (paid) purchase — once, on creation only.
  if (source === "PURCHASE") {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true },
    });
    const name = u ? `${u.firstName} ${u.lastName}` : "A member";
    await notifyStudio(
      `New membership: ${plan.name}`,
      `${name} just purchased "${plan.name}" for ${money(pricePaidCents)}.`
    );
  }

  return membership;
}

// Does a membership kind expire? Only unlimited (monthly) does; packs/drop-ins
// are credit-based and never expire.
export function planExpires(kind: string): boolean {
  return kind === "UNLIMITED";
}

// Belt-and-suspenders activation: when a member returns from Stripe checkout,
// verify the session directly with Stripe (using the same key that created it)
// and grant the membership. This makes activation work even if the webhook
// never fires (e.g. environment mismatch). Idempotent: subscriptions dedupe by
// subscription id; one-time purchases only grant if none is already active.
export async function finalizeCheckoutSession(
  userId: string,
  sessionId: string
): Promise<boolean> {
  if (!stripe) return false;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const paid =
      session.payment_status === "paid" || session.status === "complete";
    if (!paid) return false;
    if (session.metadata?.userId !== userId) return false;
    // 2-week intro: starts the intro, not the membership.
    if (session.metadata?.kind === "intro") {
      const { activateIntroFromCheckout } = await import("./intro");
      await activateIntroFromCheckout(session as any);
      return true;
    }

    const planId = session.metadata?.planId;
    if (!planId) return false;
    const plan = await prisma.membershipPlan.findUnique({ where: { id: planId } });
    if (!plan) return false;

    const subId =
      typeof session.subscription === "string" ? session.subscription : null;
    const pricePaidCents = session.amount_total ?? plan.priceCents;

    if (subId) {
      let periodEnd: Date | undefined;
      try {
        const sub = await stripe.subscriptions.retrieve(subId);
        if (sub.current_period_end)
          periodEnd = new Date(sub.current_period_end * 1000);
      } catch {}
      const granted = await grantMembership(userId, plan, {
        stripeSubscriptionId: subId,
        pricePaidCents,
        periodEnd,
        checkoutSessionId: session.id,
      });
      await markOfferUsed(session.metadata?.offerId, granted?.id);
      await markGiftDiscountUsed(session.metadata?.giftCodeId);
    } else {
      // Granted once per checkout, even if the webhook got there first.
      const granted = await grantMembership(userId, plan, {
        pricePaidCents,
        checkoutSessionId: session.id,
      });
      await markOfferUsed(session.metadata?.offerId, granted.id);
      await markGiftDiscountUsed(session.metadata?.giftCodeId);
    }
    return true;
  } catch {
    return false;
  }
}
