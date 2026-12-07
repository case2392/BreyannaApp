import Link from "next/link";
import { activeSale } from "@/lib/sale";
import type { MemberExtras } from "@/lib/offers";
import { PriceTag, displayMoney as money } from "@/components/PriceTag";
import { BuyButton } from "@/components/BuyButton";

// Member-only add-ons and private special prices — only this member sees
// them. `category` narrows to class or sauna extras; `compact` is a one-line
// banner linking to Plans.
export function MemberExtrasPanel({
  extras,
  category,
  returnTo,
  compact = false,
  title = "Just for you as a member",
}: {
  extras: MemberExtras;
  category?: "CLASS" | "SAUNA";
  returnTo?: string;
  compact?: boolean;
  title?: string;
}) {
  const inCat = (c: string) => !category || c === category;
  const addOns = extras.addOns.filter((a) => inCat(a.plan.category));
  const offers = extras.offers.filter((o) => inCat(o.plan.category));
  if (addOns.length === 0 && offers.length === 0) return null;
  const per = (kind: string) => (kind === "UNLIMITED" ? "/mo" : "");

  if (compact) {
    const first = addOns[0];
    return (
      <Link
        href="/memberships"
        className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-clay-300 bg-clay-100/60 px-4 py-3 text-sm text-ink-800 transition hover:border-brand-400"
      >
        <span>
          <span className="mr-1" aria-hidden="true">
            ✨
          </span>
          <b>Member perk:</b>{" "}
          {first
            ? `add ${first.plan.name.replace(/ add-on$/i, "")} for ${money(activeSale(first.plan)?.saleCents ?? first.plan.priceCents)}${per(first.plan.kind)}`
            : `a special price on ${offers[0].plan.name} — ${money(offers[0].priceCents)}${per(offers[0].plan.kind)}`}
          {first?.regular
            ? ` (regular ${money(first.regular.priceCents)}${per(first.regular.kind)})`
            : ""}
          {addOns.length + offers.length > 1 ? ` · +${addOns.length + offers.length - 1} more` : ""}
        </span>
        <span className="font-semibold text-brand-700">See →</span>
      </Link>
    );
  }

  return (
    <div className="card p-5">
      <h2 className="font-semibold">{title} ✨</h2>
      <p className="mt-0.5 text-xs text-ink-500">
        Member-only prices — these aren&apos;t shown to the public.
      </p>
      <div className="mt-3 space-y-3">
        {addOns.map(({ plan, regular, bases }) => {
          const price = activeSale(plan)?.saleCents ?? plan.priceCents;
          const save = regular ? regular.priceCents - price : 0;
          return (
            <div key={plan.id} className="rounded-xl border border-clay-300 bg-clay-100/40 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold">
                    {plan.name}{" "}
                    <span className="badge ml-1 bg-brand-50 text-brand-700">Members only</span>
                  </div>
                  {plan.description && <p className="mt-0.5 text-xs text-ink-600">{plan.description}</p>}
                  <p className="mt-1 text-xs text-ink-500">
                    Adds on to your {bases.join(" / ")}
                    {regular && save > 0
                      ? ` · regular ${regular.name} is ${money(regular.priceCents)}${per(regular.kind)} — you save ${money(save)}${per(regular.kind)}`
                      : ""}
                  </p>
                </div>
                <PriceTag
                  fullCents={regular && save > 0 ? regular.priceCents : plan.priceCents}
                  saleCents={regular && save > 0 ? price : activeSale(plan)?.saleCents ?? null}
                  per={plan.kind === "UNLIMITED" ? "/month" : undefined}
                  size="md"
                />
              </div>
              <div className="mt-3 max-w-xs">
                <BuyButton
                  planId={plan.id}
                  returnTo={returnTo}
                  label="Add to my membership"
                  className="btn-primary w-full text-sm"
                />
              </div>
            </div>
          );
        })}
        {offers.map((o) => (
          <div key={o.id} className="rounded-xl border border-clay-300 bg-clay-100/40 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-semibold">
                  {o.plan.name} <span className="badge ml-1 bg-brand-50 text-brand-700">Your special price</span>
                </div>
                {o.plan.description && <p className="mt-0.5 text-xs text-ink-600">{o.plan.description}</p>}
                {o.plan.kind === "UNLIMITED" && (
                  <p className="mt-1 text-xs text-ink-500">Your price every month for as long as you stay a member</p>
                )}
              </div>
              <PriceTag
                fullCents={o.plan.priceCents}
                saleCents={o.priceCents < o.plan.priceCents ? o.priceCents : null}
                per={o.plan.kind === "UNLIMITED" ? "/month" : undefined}
                size="md"
              />
            </div>
            <div className="mt-3 max-w-xs">
              <BuyButton
                planId={o.plan.id}
                offerId={o.id}
                returnTo={returnTo}
                label="Get my price"
                className="btn-primary w-full text-sm"
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
