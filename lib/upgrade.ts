// Upgrading a monthly membership from the member's Plans page: they pay the
// difference between the two monthly prices today, the membership switches
// to the new plan right away, and from their usual renewal date Stripe
// charges the new monthly price (same card, same billing day).

import { prisma } from "./db";
import { stripe, stripeEnabled } from "./stripe";
import { notifyStudio } from "./notify";
import { sendEmail } from "./messaging";
import { money, shortDate } from "./format";
import { stripeMonthlyRate } from "./stripeRate";

// Their current monthly class membership (any kind of payment), not an add-on
// — used to stop a second monthly membership being bought by mistake.
export async function currentMonthly(userId: string) {
  const now = new Date();
  const list = await prisma.membership.findMany({
    where: {
      userId,
      status: { in: ["ACTIVE", "PAST_DUE"] },
      OR: [{ expiresAt: { gt: now } }, { pausedUntil: { gt: now } }],
      plan: { category: "CLASS", kind: "UNLIMITED", requiresPlanIds: null },
    },
    include: { plan: true },
    orderBy: { expiresAt: "desc" },
  });
  // A 2-week intro counts too (its membership continues automatically).
  return list.find((m) => m.source !== "INTRO") ?? list[0] ?? null;
}

// Memberships from before the website (or set up by hand) may be billed by a
// Stripe subscription the site doesn't know about yet. Find it by their
// Stripe customer (or email) and link it — then upgrades work.
export async function linkStripeSubscription(userId: string) {
  if (!stripeEnabled()) return;
  const m = await currentMonthly(userId);
  if (!m || m.source === "INTRO" || m.stripeSubscriptionId) return;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return;
  try {
    let customerIds = user.stripeCustomerId ? [user.stripeCustomerId] : [];
    if (customerIds.length === 0) {
      const found = await stripe!.customers.list({ email: user.email, limit: 5 });
      customerIds = found.data.map((c) => c.id);
    }
    const subs = [];
    for (const c of customerIds) {
      const list = await stripe!.subscriptions.list({ customer: c, status: "all", limit: 20 });
      subs.push(...list.data.filter((x) => ["active", "trialing", "past_due"].includes(x.status)));
    }
    if (subs.length === 0) return;
    // Skip subscriptions already linked to something else (other memberships,
    // intros, Sponsor a Sister donations).
    const ids = subs.map((x) => x.id);
    const [usedM, usedI] = await Promise.all([
      prisma.membership.findMany({ where: { stripeSubscriptionId: { in: ids } }, select: { stripeSubscriptionId: true } }),
      prisma.introOffer.findMany({ where: { stripeSubscriptionId: { in: ids } }, select: { stripeSubscriptionId: true } }),
    ]);
    const used = new Set([...usedM, ...usedI].map((x) => x.stripeSubscriptionId));
    const free = subs.filter((x) => !used.has(x.id) && x.metadata?.kind !== "donation");
    if (free.length !== 1) return; // none, or ambiguous — leave it to staff
    const sub = free[0];
    const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
    const end = (sub as any).current_period_end ?? (sub as any).items?.data?.[0]?.current_period_end;
    await prisma.membership.update({
      where: { id: m.id },
      data: {
        stripeSubscriptionId: sub.id,
        autoRenew: !sub.cancel_at_period_end,
        customPriceCents: (await stripeMonthlyRate(sub.id)) ?? m.customPriceCents,
        ...(end ? { expiresAt: new Date(end * 1000) } : {}),
      },
    });
    if (!user.stripeCustomerId) await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customerId } });
  } catch {
    // Stripe unavailable — try again next visit.
  }
}

// The monthly class membership they'd upgrade from: active, renewing, paid
// through a Stripe subscription (or any monthly one when Stripe is off), not
// paused or cancelling, not a 2-week intro.
export async function upgradeFrom(userId: string) {
  const now = new Date();
  const list = await prisma.membership.findMany({
    where: {
      userId,
      status: "ACTIVE",
      expiresAt: { gt: now },
      autoRenew: true,
      cancelRequestedAt: null,
      source: { not: "INTRO" },
      plan: { category: "CLASS", kind: "UNLIMITED", requiresPlanIds: null },
      ...(stripeEnabled() ? { stripeSubscriptionId: { not: null } } : {}),
    },
    include: { plan: true },
  });
  const usable = list.filter((m) => !(m.pausedUntil && m.pausedUntil > now));
  const withRate = usable.map((m) => ({ ...m, rate: m.customPriceCents ?? m.plan.priceCents }));
  withRate.sort((a, b) => b.rate - a.rate);
  return withRate[0] ?? null;
}

// Plans above what they pay now: public monthly class memberships priced
// higher that don't narrow what they can book (e.g. Adult Unlimited → Mommy &
// Me Unlimited isn't an upgrade — it only covers Mommy & Me classes).
export function isUpgrade(
  current: { planId: string; rate: number; restrictedClass?: string | null },
  p: {
    id: string;
    category?: string;
    kind: string;
    requiresPlanIds?: string | null;
    active?: boolean;
    priceCents: number;
    restrictedClass?: string | null;
  }
) {
  return (
    p.active !== false &&
    !p.requiresPlanIds &&
    p.category === "CLASS" &&
    p.kind === "UNLIMITED" &&
    p.id !== current.planId &&
    p.priceCents > current.rate &&
    (!p.restrictedClass || p.restrictedClass === (current.restrictedClass ?? null))
  );
}

export async function upgradeMembership(
  userId: string,
  membershipId: string,
  newPlanId: string
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  await refreshMonthlyFromStripe(userId);
  const current = await upgradeFrom(userId);
  if (!current || current.id !== membershipId)
    return { ok: false, error: "We couldn't find a monthly membership to upgrade — please contact the studio." };
  const plan = await prisma.membershipPlan.findUnique({ where: { id: newPlanId } });
  if (!plan || !isUpgrade({ planId: current.planId, rate: current.rate, restrictedClass: current.plan.restrictedClass }, plan))
    return { ok: false, error: "That plan isn't an upgrade from your current membership." };
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, error: "Please sign in." };
  const diff = plan.priceCents - current.rate;

  if (stripeEnabled() && current.stripeSubscriptionId) {
    const s = stripe!;
    let sub;
    try {
      sub = await s.subscriptions.retrieve(current.stripeSubscriptionId);
    } catch {
      return { ok: false, error: "We couldn't reach your billing just now — please try again." };
    }
    const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
    const pm =
      typeof sub.default_payment_method === "string"
        ? sub.default_payment_method
        : sub.default_payment_method?.id ?? undefined;

    // 1) Charge the difference today (on the card they already use).
    let invoiceId: string | null = null;
    try {
      await s.invoiceItems.create({
        customer,
        amount: diff,
        currency: "usd",
        description: `Upgrade: ${current.plan.name} → ${plan.name} (difference for this month)`,
      });
      const inv = await s.invoices.create({
        customer,
        collection_method: "charge_automatically",
        auto_advance: false,
        pending_invoice_items_behavior: "include",
        description: `Membership upgrade to ${plan.name}`,
        metadata: { kind: "upgrade", userId, membershipId: current.id, planId: plan.id },
        ...(pm ? { default_payment_method: pm } : {}),
      });
      invoiceId = inv.id;
      await s.invoices.finalizeInvoice(inv.id);
      const paid = await s.invoices.pay(inv.id);
      if (paid.status !== "paid") throw new Error("not paid");
    } catch {
      if (invoiceId) await s.invoices.voidInvoice(invoiceId).catch(() => {});
      return {
        ok: false,
        error: "Your card didn't go through for the upgrade — nothing was changed. Please update your card or contact the studio.",
      };
    }

    // 2) From the next renewal on, the new monthly price (same billing day).
    try {
      const item = sub.items.data.find((x) => x.price?.recurring) ?? sub.items.data[0];
      const product = await s.products.create({ name: plan.name });
      await s.subscriptions.update(current.stripeSubscriptionId, {
        items: [
          {
            id: item.id,
            price_data: {
              currency: "usd",
              product: product.id,
              unit_amount: plan.priceCents,
              recurring: { interval: "month" },
            },
          },
        ],
        proration_behavior: "none",
        // The new plan's own price — earlier discounts were for the old plan.
        discounts: "",
        metadata: { ...(sub.metadata ?? {}), planId: plan.id },
      });
    } catch {
      await notifyStudio(
        `Upgrade needs a hand: ${user.firstName} ${user.lastName}`,
        `${user.firstName} ${user.lastName} paid ${money(diff)} to upgrade to ${plan.name}, but their monthly price in Stripe couldn't be updated automatically. Please change their subscription to ${money(plan.priceCents)}/month in Stripe.`
      );
    }
  }

  await prisma.membership.update({
    where: { id: current.id },
    data: {
      planId: plan.id,
      customPriceCents: plan.priceCents,
      pricePaidCents: { increment: diff },
    },
  });

  const renews = shortDate(current.expiresAt);
  // Add-ons on the old plan may now be included in the new one.
  const addOns = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE", expiresAt: { gt: new Date() }, plan: { requiresPlanIds: { not: null } } },
    include: { plan: true },
  });
  await notifyStudio(
    `Upgrade: ${user.firstName} ${user.lastName} → ${plan.name}`,
    `${user.firstName} ${user.lastName} upgraded from ${current.plan.name} (${money(current.rate)}/mo) to ${plan.name} (${money(plan.priceCents)}/mo). ` +
      `Charged ${money(diff)} today; ${money(plan.priceCents)}/month from ${renews}.` +
      (addOns.length
        ? `\n\nThey also have: ${addOns.map((a) => a.plan.name).join(", ")} — check whether it's now included in ${plan.name} and cancel it if so.`
        : "")
  );
  if (user.email)
    await sendEmail(
      user.email,
      `You've upgraded to ${plan.name}! 🎉`,
      `Hi ${user.firstName},\n\nYou're all set — your membership is now ${plan.name}, starting today.\n\n` +
        `Today: ${money(diff)} (the difference from your ${current.plan.name})\nFrom ${renews}: ${money(plan.priceCents)}/month on your usual renewal date.\n\n` +
        `Thank you for growing with us at Dwell — we're so grateful you're here! 🤍\n\nDwell Studio`
    ).catch(() => {});
  return { ok: true, message: `You're now on ${plan.name}! We charged ${money(diff)} today, and ${money(plan.priceCents)}/month starts ${renews}.` };
}

// Bring their monthly membership up to date from Stripe (renewal date,
// renewing or not, active or past due) — Stripe is the source of truth, so a
// missed update can't hide their Upgrade button or let a second membership
// be bought. Also links a subscription the site doesn't know about yet.
export async function refreshMonthlyFromStripe(userId: string) {
  if (!stripeEnabled()) return;
  await linkStripeSubscription(userId);
  const subs = await prisma.membership.findMany({
    where: {
      userId,
      stripeSubscriptionId: { not: null },
      status: { in: ["ACTIVE", "PAST_DUE", "EXPIRED"] },
      source: { not: "INTRO" },
      plan: { category: "CLASS", kind: "UNLIMITED", requiresPlanIds: null },
    },
  });
  for (const m of subs) {
    try {
      const sub = await stripe!.subscriptions.retrieve(m.stripeSubscriptionId!);
      const live = ["active", "trialing", "past_due"].includes(sub.status);
      if (!live) continue;
      const end = (sub as any).current_period_end ?? (sub as any).items?.data?.[0]?.current_period_end;
      const paused = Boolean(sub.pause_collection);
      await prisma.membership.update({
        where: { id: m.id },
        data: {
          status: sub.status === "past_due" ? "PAST_DUE" : "ACTIVE",
          autoRenew: !sub.cancel_at_period_end && !paused,
          ...(end && !paused ? { expiresAt: new Date(end * 1000) } : {}),
        },
      });
    } catch {
      // Stripe unavailable — keep what we have.
    }
  }
}
