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

export async function startCheckout(planId: string, returnTo?: string, offerId?: string) {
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

  // A member's special price replaces any sale.
  const sale = offer ? null : activeSale(plan);

  // No Stripe configured → keep the demo behaviour (grant instantly).
  if (!stripeEnabled()) {
    const m = await grantMembership(user.id, plan, {
      pricePaidCents: offer?.priceCents ?? sale?.saleCents ?? plan.priceCents,
    });
    await markOfferUsed(offer?.id, m.id);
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
        lockedIn: plan.saleLockedIn,
        months: plan.saleMonths,
      });
  if (!pricing.ok) return { ok: false, error: pricing.error };
  const meta = {
    userId: user.id,
    planId: plan.id,
    ...(offer ? { offerId: offer.id } : {}),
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
export async function cancelMembership(membershipId: string) {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "Please sign in." };

  const m = await prisma.membership.findUnique({ where: { id: membershipId } });
  if (!m || m.userId !== user.id)
    return { ok: false, error: "Membership not found." };

  if (m.stripeSubscriptionId && stripeEnabled()) {
    try {
      await stripe!.subscriptions.cancel(m.stripeSubscriptionId);
    } catch {
      // Already cancelled or not found in Stripe — fall through to local update.
    }
  }

  await prisma.membership.update({
    where: { id: m.id },
    data: { status: "CANCELLED", autoRenew: false },
  });

  revalidatePath("/memberships");
  revalidatePath("/schedule");
  return { ok: true };
}
