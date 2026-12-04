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
