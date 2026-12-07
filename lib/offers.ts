// Private special prices for one member (see MemberOffer in the schema).

import { prisma } from "./db";

// Offers this member can still use: not used, not expired.
export function openOffersFor(userId: string) {
  return prisma.memberOffer.findMany({
    where: {
      userId,
      usedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    include: { plan: true },
    orderBy: { createdAt: "desc" },
  });
}

// The offer if it belongs to this member, is for this plan and is still open.
export async function usableOffer(offerId: string, userId: string, planId?: string) {
  const o = await prisma.memberOffer.findUnique({ where: { id: offerId }, include: { plan: true } });
  if (!o || o.userId !== userId || o.usedAt) return null;
  if (o.expiresAt && o.expiresAt.getTime() <= Date.now()) return null;
  if (planId && o.planId !== planId) return null;
  return o;
}

// Mark an offer used (once).
export async function markOfferUsed(offerId: string | null | undefined, membershipId?: string | null) {
  if (!offerId) return;
  await prisma.memberOffer.updateMany({
    where: { id: offerId, usedAt: null },
    data: { usedAt: new Date(), membershipId: membershipId ?? null },
  });
}

// Member-only extras for one member: add-ons they qualify for (they hold a
// plan the add-on goes with) and don't have yet, plus their private special
// prices. Each add-on carries the regular plan it's a discount on, if any
// (e.g. Unlimited Sauna Add-On vs. Unlimited Sauna), and the plan(s) it adds
// on to.
export async function memberExtrasFor(userId: string) {
  const now = new Date();
  const [mine, plans, offers] = await Promise.all([
    prisma.membership.findMany({
      where: { userId, status: "ACTIVE", expiresAt: { gt: now } },
      select: { planId: true, plan: { select: { name: true } } },
    }),
    prisma.membershipPlan.findMany({ where: { active: true }, orderBy: { priceCents: "asc" } }),
    openOffersFor(userId),
  ]);
  const myPlanIds = new Set(mine.map((m) => m.planId));
  const needsOf = (p: { requiresPlanIds: string | null }) =>
    (p.requiresPlanIds ?? "").split(",").filter(Boolean);
  const addOns = plans
    .filter((p) => {
      const needs = needsOf(p);
      return needs.length > 0 && needs.some((id) => myPlanIds.has(id)) && !myPlanIds.has(p.id);
    })
    .map((p) => {
      // The regular (everyone) plan this is a cheaper version of.
      const regular =
        plans.find(
          (r) =>
            needsOf(r).length === 0 &&
            r.category === p.category &&
            r.kind === p.kind &&
            (p.category === "SAUNA" || (r.restrictedClass ?? null) === (p.restrictedClass ?? null)) &&
            r.priceCents > p.priceCents
        ) ?? null;
      const bases = mine.filter((m) => needsOf(p).includes(m.planId)).map((m) => m.plan.name);
      return { plan: p, regular, bases };
    });
  return { addOns, offers };
}
export type MemberExtras = Awaited<ReturnType<typeof memberExtrasFor>>;
