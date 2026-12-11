import type { ReactNode } from "react";
import { money, planBullets } from "@/lib/format";
import { activeSale, saleEndsLabel, savingsLabel } from "@/lib/sale";
import { PriceTag, displayMoney } from "@/components/PriceTag";

export type PlanCardPlan = {
  id: string;
  name: string;
  description: string | null;
  kind: string;
  category?: string;
  saunaPerMonth?: number;
  bonusClassesPerMonth?: number;
  badge?: string | null;
  bullets?: string | null;
  credits: number;
  priceCents: number;
  guestPassesPerMonth: number;
  restrictedClass: string | null;
  salePriceCents: number | null;
  saleStartsAt: Date | null;
  saleEndsAt: Date | null;
  saleLockedIn: boolean;
  saleMonths: number;
};

// Plans are shown in three groups so the differences are obvious at a glance.
export const PLAN_GROUPS = [
  {
    kind: "UNLIMITED",
    title: "Memberships",
    blurb: "Come as often as you like. Billed monthly.",
  },
  {
    kind: "PACK",
    title: "Class packs",
    blurb: "Pay once, use at your own pace. Credits never expire.",
  },
  {
    kind: "DROP_IN",
    title: "Single class",
    blurb: "Try a class or drop in anytime.",
  },
] as const;

// Class plans by type, then the sauna (its own group).
export function groupPlans<T extends { kind: string; category?: string }>(
  plans: T[],
  opts: { includeSauna?: boolean } = { includeSauna: true }
) {
  const isSauna = (p: T) => p.category === "SAUNA";
  const groups: {
    kind: string;
    title: string;
    blurb: string;
    plans: T[];
  }[] = PLAN_GROUPS.map((g) => ({
    ...g,
    plans: plans.filter((p) => !isSauna(p) && p.kind === g.kind),
  }));
  if (opts.includeSauna !== false) {
    // Unlimited first, then packs, then single sessions.
    const order: Record<string, number> = { UNLIMITED: 0, PACK: 1, DROP_IN: 2 };
    groups.push({
      kind: "SAUNA",
      title: "Infrared sauna",
      blurb: "Private sessions in our full-spectrum infrared sauna.",
      plans: plans
        .filter(isSauna)
        .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9)),
    });
  }
  return groups.filter((g) => g.plans.length > 0);
}

// The soonest-ending live sale among these, for a "Sale ends …" notice.
export function soonestSaleEnd(plans: PlanCardPlan[], now?: Date) {
  let soonest: Date | null = null;
  let any = false;
  for (const p of plans) {
    const s = activeSale(p, now);
    if (!s) continue;
    any = true;
    if (s.endsAt && (!soonest || s.endsAt < soonest)) soonest = s.endsAt;
  }
  return any ? { endsAt: soonest } : null;
}

export function PlanCard({
  plan,
  action,
  size = "compact",
  now,
  saleNote,
}: {
  plan: PlanCardPlan;
  action: ReactNode;
  size?: "compact" | "large";
  now?: Date;
  // Replaces the "locked in" / "first N months" line (e.g. gift cards).
  saleNote?: string;
}) {
  const sale = activeSale(plan, now);
  const unlimited = plan.kind === "UNLIMITED";
  const priceCents = sale?.saleCents ?? plan.priceCents;
  const perClass =
    !unlimited && plan.credits > 1 ? Math.round(priceCents / plan.credits) : null;
  const large = size === "large";

  return (
    <div
      className={`card card-interactive relative flex w-full flex-col ${
        large ? "p-6" : "p-4 sm:p-5"
      } ${sale ? "ring-2 ring-clay-300" : plan.badge ? "ring-2 ring-brand-500" : ""}`}
    >
      {plan.badge && (
        <span className="badge absolute -top-2.5 left-3 bg-brand-600 font-semibold text-white shadow-sm">
          {plan.badge}
        </span>
      )}
      {sale && (
        <span className="badge absolute -top-2.5 right-3 bg-clay-300 font-semibold text-ink-900 shadow-sm">
          {savingsLabel(sale)}
        </span>
      )}
      <div
        className={`font-bold leading-tight ${large ? "text-xl" : "text-base sm:text-lg"}`}
      >
        {plan.name}
      </div>
      {plan.description && (
        <p className={`mt-1 text-ink-500 ${large ? "text-sm" : "text-xs sm:text-sm"}`}>
          {plan.description}
        </p>
      )}

      <div className={large ? "mt-4" : "mt-3"}>
        <PriceTag
          fullCents={plan.priceCents}
          saleCents={sale?.saleCents}
          per={unlimited ? "/month" : undefined}
          size={large ? "xl" : "lg"}
        />
        {sale && unlimited && (
          <p className="mt-1 text-xs font-medium text-brand-700">
            {saleNote
              ? saleNote
              : plan.saleLockedIn
              ? "Sale price locked in every month"
              : `${
                  plan.saleMonths > 1 ? `First ${plan.saleMonths} months` : "First month"
                }, then ${displayMoney(plan.priceCents)}/month`}
          </p>
        )}
        {perClass != null && (
          <p className="mt-1 text-xs text-ink-500">
            {money(perClass)} per {plan.category === "SAUNA" ? "session" : "class"}
          </p>
        )}
        {sale?.endsAt && (
          <p className="mt-1 text-xs font-semibold text-ink-700">
            <span aria-hidden="true">⏳ </span>
            {saleEndsLabel(sale.endsAt, now)}
          </p>
        )}
      </div>

      <ul
        className={`mb-4 space-y-1 text-ink-700 ${
          large ? "mt-4 text-sm" : "mt-3 text-xs sm:mb-5 sm:text-sm"
        }`}
      >
        {planBullets(plan).map((b, i) => (
          <li
            key={`${i}-${b.text}`}
            className={`flex gap-1.5 ${b.highlight ? "font-semibold text-brand-700" : ""}`}
          >
            <span className={b.highlight ? "" : "text-brand-500"} aria-hidden="true">
              {b.highlight ? "✦" : "✓"}
            </span>
            <span>{b.text}</span>
          </li>
        ))}
      </ul>
      <div className="mt-auto">{action}</div>
    </div>
  );
}
