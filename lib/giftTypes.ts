// Gift types for QR gift-card codes. Safe to use in the browser (no DB code).

import { activeSale } from "./sale";

// What a card's code is for. Amount = % for discounts, count for classes.
export const GIFT_TYPES = [
  { key: "SAUNA", label: "Sauna session", amount: null },
  { key: "CLASS", label: "Free class(es)", amount: "count" },
  { key: "GUEST_PASS", label: "Free guest pass", amount: null },
  { key: "MERCH_DISCOUNT", label: "% off merch", amount: "percent" },
  { key: "MEMBERSHIP_DISCOUNT", label: "% off membership", amount: "percent" },
  { key: "INTRO", label: "Intro offer (2 weeks of Dwell Collective)", amount: null },
  { key: "OTHER", label: "Other", amount: null },
] as const;

export type GiftTypeKey = (typeof GIFT_TYPES)[number]["key"];

// Build the gift's label from the picker, e.g. "Sauna session", "3 free
// classes", "20% off merch". Returns an error message when input is missing.
export function buildGiftLabel(
  type: string,
  amountRaw: string,
  custom: string
): { type: GiftTypeKey; label: string } | { error: string } {
  const amount = Math.floor(Number(amountRaw));
  switch (type) {
    case "SAUNA":
      return { type, label: "Sauna session" };
    case "GUEST_PASS":
      return { type, label: "Free guest pass" };
    case "CLASS":
      if (!(amount >= 1 && amount <= 50))
        return { error: "Enter how many free classes (1–50)." };
      return { type, label: amount === 1 ? "Free class" : `${amount} free classes` };
    case "MERCH_DISCOUNT":
    case "MEMBERSHIP_DISCOUNT":
      if (!(amount >= 1 && amount <= 100))
        return { error: "Enter the discount percent (1–100)." };
      return {
        type,
        label: `${amount}% off ${type === "MERCH_DISCOUNT" ? "merch" : "membership"}`,
      };
    case "INTRO":
      return { type, label: "2-week intro offer" };
        case "OTHER": {
      const label = custom.trim().slice(0, 120);
      if (!label) return { error: "Describe what these codes are for." };
      return { type, label };
    }
    default:
      return { error: "Choose what these codes are for." };
  }
}

// How the gift reads mid-sentence: "redeem your sauna session".
export function giftPhrase(type: string | null, label: string | null): string | null {
  if (!label) return null;
  if (!type || type === "OTHER") return label; // typed by staff — keep as-is
  return label.charAt(0).toLowerCase() + label.slice(1);
}

// "20% off membership" codes → 20. Other gift types → null. (The percent is
// part of the label the CRM builds, e.g. "20% off membership".)
export function giftPercentOff(type: string | null | undefined, label: string | null | undefined): number | null {
  if (type !== "MEMBERSHIP_DISCOUNT" || !label) return null;
  const m = label.match(/(\d{1,3})\s*%/);
  const pct = m ? Number(m[1]) : NaN;
  // 100% off is a free membership — the studio sets those up by hand.
  return pct >= 1 && pct <= 99 ? pct : null;
}

// A plan priced with their gift card: X% off the regular price — or the live
// sale, if that's even lower (never both). Returns the plan with its sale
// fields set to the gift price, so price displays (PlanCard) show it next to
// the regular price. `months`: how many months a monthly membership keeps the
// discount (0 = every month).
export function withGiftPrice<
  T extends {
    priceCents: number;
    salePriceCents: number | null;
    saleStartsAt: Date | null;
    saleEndsAt: Date | null;
    saleLockedIn: boolean;
    saleMonths: number;
  }
>(plan: T, pct: number, months: number, now: Date): T & { giftApplied: boolean } {
  const giftCents = giftPriceCents(plan.priceCents, pct);
  const sale = activeSale(plan, now);
  if (sale && sale.saleCents <= giftCents) return { ...plan, giftApplied: false };
  return {
    ...plan,
    salePriceCents: giftCents,
    saleStartsAt: null,
    saleEndsAt: null,
    saleLockedIn: months === 0,
    saleMonths: Math.max(1, months),
    giftApplied: true,
  };
}

export const giftPriceCents = (fullCents: number, pct: number) =>
  Math.round((fullCents * (100 - pct)) / 100);
