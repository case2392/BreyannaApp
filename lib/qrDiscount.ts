// "% off membership" gift cards at checkout (server side). The card's percent
// comes off the regular price of the plan they choose on the QR page — or
// from their Plans page later — once. See withGiftPrice in lib/giftTypes.ts.

import { prisma } from "./db";
import { giftPercentOff } from "./giftTypes";

const MONTHS_KEY = "qrDiscountMonthsV2";
// How long the claim stays good for a purchase.
const VALID_DAYS = 60;

// How many months a monthly membership keeps the card's discount
// (0 = every month for as long as they stay a member — the studio's rule;
// 1/3/6/12 = first months only). Set in CRM → QR Code Gifts.
export async function qrDiscountMonths(): Promise<number> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: MONTHS_KEY } });
    const n = row ? Number(row.value) : 0;
    return [0, 1, 3, 6, 12].includes(n) ? n : 0;
  } catch {
    return 0;
  }
}

export async function setQrDiscountMonths(n: number) {
  const v = String([0, 1, 3, 6, 12].includes(n) ? n : 0);
  await prisma.appSetting.upsert({ where: { key: MONTHS_KEY }, create: { key: MONTHS_KEY, value: v }, update: { value: v } });
}

// A member's unused "% off membership" card, if any.
export async function giftDiscountFor(userId: string, giftId?: string | null) {
  const g = await prisma.giftCode.findFirst({
    where: {
      ...(giftId ? { id: giftId } : {}),
      memberId: userId,
      giftType: "MEMBERSHIP_DISCOUNT",
      discountUsedAt: null,
      redeemedAt: { gt: new Date(Date.now() - VALID_DAYS * 24 * 3600e3) },
    },
    orderBy: { redeemedAt: "desc" },
  });
  const pct = g ? giftPercentOff(g.giftType, g.gift) : null;
  return g && pct ? { id: g.id, code: g.code, label: g.gift ?? `${pct}% off`, pct } : null;
}

// Mark the card's discount used (after the purchase goes through).
export async function markGiftDiscountUsed(giftId: string | null | undefined) {
  if (!giftId) return;
  await prisma.giftCode.updateMany({
    where: { id: giftId, discountUsedAt: null },
    data: { discountUsedAt: new Date() },
  });
}
