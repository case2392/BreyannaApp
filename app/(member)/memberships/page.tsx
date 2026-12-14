import Link from "next/link";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { shortDate, planPerks, planBullets, money } from "@/lib/format";
import { openOffersFor } from "@/lib/offers";
import { giftDiscountFor, qrDiscountMonths } from "@/lib/qrDiscount";
import { withGiftPrice } from "@/lib/giftTypes";
import { continuePlansQuery, getIntroSettings, introEligible, introWindow } from "@/lib/intro";
import { IntroManager, IntroOfferFlow } from "@/components/IntroOffer";
import { PlanChangeRequestButton, UpgradeButton } from "@/components/UpgradeButton";
import { currentMonthly, isUpgrade, refreshMonthlyFromStripe, upgradeFrom } from "@/lib/upgrade";
import { PriceTag } from "@/components/PriceTag";
import { studioNow } from "@/lib/time";
import { applySaunaIncludedDefaults } from "@/lib/saunaDefaults";
import { saleEndsLabel } from "@/lib/sale";
import { PlanCard, groupPlans, soonestSaleEnd } from "@/components/PlanCard";
import { stripeEnabled } from "@/lib/stripe";
import { finalizeCheckoutSession } from "@/lib/membership";
import {
  BuyButton,
  ManageBillingButton,
  CancelPlanButton,
} from "@/components/BuyButton";

export const dynamic = "force-dynamic";

const kindLabel: Record<string, string> = {
  UNLIMITED: "Unlimited",
  PACK: "Class pack",
  DROP_IN: "Drop-in",
};

export default async function MembershipsPage({
  searchParams,
}: {
  searchParams: { status?: string; session_id?: string; offer?: string; upgraded?: string };
}) {
  const user = (await getCurrentUser())!;
  const realNow = new Date();
  const payments = stripeEnabled();

  // If the member just returned from Stripe checkout, make sure their
  // membership is activated (works even if the webhook didn't fire).
  if (searchParams.session_id) {
    await finalizeCheckoutSession(user.id, searchParams.session_id);
  }

  await applySaunaIncludedDefaults();
  const [mine, plans, pastDue] = await Promise.all([
    prisma.membership.findMany({
      // Active plans, plus paused ones (so members can see when they resume).
      where: {
        userId: user.id,
        status: "ACTIVE",
        OR: [{ expiresAt: { gt: realNow } }, { pausedUntil: { gt: realNow } }],
      },
      include: { plan: true },
      orderBy: { expiresAt: "asc" },
    }),
    prisma.membershipPlan.findMany({
      where: { active: true },
      orderBy: { priceCents: "asc" },
    }),
    prisma.membership.findMany({
      where: { userId: user.id, status: "PAST_DUE" },
      include: { plan: true },
    }),
  ]);

  const hasSubscription = mine.some((m) => m.autoRenew);
  // Add-ons (e.g. Mommy & Me for Founding members) only show to members who
  // hold a plan they add on to; regular plans show to everyone.
  const myPlanIds = new Set(mine.filter((m) => m.expiresAt > realNow).map((m) => m.planId));
  const needsOf = (p: { requiresPlanIds: string | null }) =>
    (p.requiresPlanIds ?? "").split(",").filter(Boolean);
  const addOns = plans.filter(
    (p) => needsOf(p).length > 0 && needsOf(p).some((id) => myPlanIds.has(id))
  );
  const regularPlans = plans.filter((p) => needsOf(p).length === 0);
  // Private special prices for this member.
  const offers = await openOffersFor(user.id);
  // A "% off membership" gift card they claimed (QR page), not used yet.
  const [giftCard, giftMonths] = await Promise.all([giftDiscountFor(user.id), qrDiscountMonths()]);
  // Their monthly membership, for "Upgrade" on the plans above it. Link a
  // Stripe subscription from before the website first, if there is one.
  await refreshMonthlyFromStripe(user.id);
  const [upgradeBase, myMonthly] = await Promise.all([upgradeFrom(user.id), currentMonthly(user.id)]);
  const monthlyRate = myMonthly ? myMonthly.customPriceCents ?? myMonthly.plan.priceCents : 0;
  const isMonthlyClass = (p: { category: string; kind: string; requiresPlanIds: string | null }) =>
    p.category === "CLASS" && p.kind === "UNLIMITED" && !p.requiresPlanIds;

  // The 2-week intro: running now, or a claimed card waiting to be started.
  const [activeIntro, introCard, introSettings, continuePlans] = await Promise.all([
    prisma.introOffer.findFirst({
      where: { userId: user.id, status: { in: ["ACTIVE", "PAYMENT_FAILED"] } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.giftCode.findFirst({
      where: {
        memberId: user.id,
        giftType: "INTRO",
        redeemedAt: { gt: new Date(Date.now() - 60 * 24 * 3600e3) },
      },
      orderBy: { redeemedAt: "desc" },
    }),
    getIntroSettings(),
    continuePlansQuery(),
  ]);
  const introCardUsed = introCard ? (await prisma.introOffer.count({ where: { giftCodeId: introCard.id } })) > 0 : true;
  const introWaiting = introCard && !introCardUsed && !activeIntro ? await introEligible(user.id) : null;
  const introPlan = introSettings.introPlanId
    ? await prisma.membershipPlan.findUnique({ where: { id: introSettings.introPlanId }, select: { name: true } })
    : null;
  const introOptions = continuePlans.map((p) => ({
    id: p.id,
    name: p.name,
    priceCents: p.priceCents,
    description: p.description,
    badge: p.badge,
  }));
  const offerLinkMissing =
    Boolean(searchParams.offer) && !offers.some((o) => o.id === searchParams.offer);
  // Sale comparisons use the studio's clock (sale dates are studio dates).
  const now = studioNow();
  const saleOn = soonestSaleEnd(plans.filter((p) => !p.requiresPlanIds), now);
  const activePlanIds = new Set(mine.map((m) => m.plan.id));

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Pick your plan</h1>
      <p className="mb-6 text-sm text-ink-500">
        Your active plans and everything available at the studio.
      </p>

      {searchParams.upgraded && upgradeBase && (
        <div className="mb-6 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800" role="status">
          🎉 <b>You&apos;re now on {upgradeBase.plan.name}!</b> It starts today, and{" "}
          {money(upgradeBase.rate)}/month begins on your usual renewal date, {shortDate(upgradeBase.expiresAt)}.
          Thank you for growing with us — we&apos;re so grateful you&apos;re here! 🤍
        </div>
      )}
      {searchParams.status === "intro" && (
        <div className="mb-6 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          🎉 <b>Your 2 weeks have started!</b> Unlimited classes and sauna are all yours — book your first
          class on the Schedule. We&apos;ve emailed you the details. Welcome to Dwell! 🤍
        </div>
      )}
      {activeIntro && (
        <IntroManager
          startsAtIso={activeIntro.startsAt.toISOString()}
          endsAtIso={activeIntro.endsAt.toISOString()}
          continuing={activeIntro.continuing}
          planId={activeIntro.continuePlanId}
          plans={introOptions}
          introPlanName={introPlan?.name ?? "Dwell Collective"}
          status={activeIntro.status}
        />
      )}
      {introCard && introWaiting && (
        introWaiting.ok ? (
          <div className="mb-8">
            <IntroOfferFlow
              mode="member"
              claimId={introCard.id}
              plans={introOptions}
              introPlanName={introPlan?.name ?? "Dwell Collective"}
              introPlanId={introSettings.introPlanId}
              priceCents={introSettings.priceCents}
              days={introSettings.days}
              needsPassword={false}
              startIso={introWindow(introSettings).startsAt.toISOString()}
              endIso={introWindow(introSettings).endsAt.toISOString()}
            />
          </div>
        ) : (
          <div className="mb-6 rounded-xl border border-ink-200 bg-white px-4 py-3 text-sm text-ink-700">
            {introWaiting.reason} Questions? Just reach out — we&apos;re happy to help.
          </div>
        )
      )}
      {searchParams.status === "success" && (
        <div className="mb-6 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          Thank you! Your purchase is confirmed — you&apos;re all set to book.
        </div>
      )}
      {searchParams.status === "cancel" && (
        <div className="mb-6 rounded-xl border border-ink-200 bg-ink-100 px-4 py-3 text-sm text-ink-700">
          Checkout cancelled — no charge was made.
        </div>
      )}

      {offerLinkMissing && searchParams.status !== "success" && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          That special price isn&apos;t available on this account — it may have been
          claimed already or ended. If you have another Dwell account, log in to that
          one, or contact the studio and we&apos;ll help.
        </div>
      )}

      {giftCard && (
        <section className="mb-8" id="gift-card">
          <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-ink-500">
            🎁 Your gift card: {giftCard.pct}% off
          </h2>
          {giftMonths === 0 ? (
            <p className="mb-3 text-xs text-ink-600 sm:text-sm">
              Already taken off the prices below. Choose a monthly membership and{" "}
              <b>this price is locked in for as long as you&apos;re a member — it will never go up.</b>{" "}
              Thank you so much for supporting Dwell — we&apos;re grateful you&apos;re here! 🤍{" "}
              <span className="text-ink-500">
                (If you ever cancel and come back later, memberships return to our regular price.
                Where a sale price is even lower, you&apos;ll get the sale price.)
              </span>
            </p>
          ) : (
            <p className="mb-3 text-xs text-ink-500 sm:text-sm">
              Already taken off the prices below (monthly memberships: your first{" "}
              {giftMonths === 1 ? "month" : `${giftMonths} months`}). Where a sale price is even
              lower, you get the sale price. One use.
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 pt-1 sm:gap-4 lg:grid-cols-3">
            {regularPlans
              .filter((p) => ["UNLIMITED", "PACK"].includes(p.kind))
              .map((p) => withGiftPrice(p, giftCard.pct, giftMonths, now))
              .filter((p) => p.giftApplied)
              .map((p) => (
                <div key={p.id} className="flex">
                  <PlanCard
                    plan={{ ...p, badge: `🎁 Your ${giftCard.pct}% off` }}
                    now={now}
                    saleNote={
                      giftMonths === 0
                        ? "🔒 Your price for as long as you're a member — it never goes up"
                        : undefined
                    }
                    action={<BuyButton planId={p.id} giftId={giftCard.id} label="Buy with my gift" />}
                  />
                </div>
              ))}
          </div>
        </section>
      )}

      {offers.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-ink-500">
            Just for you 🤍
          </h2>
          <p className="mb-3 text-xs text-ink-500 sm:text-sm">
            A special price we&apos;ve set aside for you.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {offers.map((o) => (
              <div
                key={o.id}
                className={`card p-5 ${o.id === searchParams.offer ? "ring-2 ring-brand-400" : "ring-2 ring-clay-300"}`}
              >
                <div className="font-semibold">{o.plan.name}</div>
                {o.plan.description && (
                  <p className="mt-1 text-xs text-ink-500">{o.plan.description}</p>
                )}
                <div className="mt-3">
                  <PriceTag
                    fullCents={o.plan.priceCents}
                    saleCents={o.priceCents < o.plan.priceCents ? o.priceCents : null}
                    per={o.plan.kind === "UNLIMITED" ? "/month" : undefined}
                    size="lg"
                  />
                  {o.priceCents >= o.plan.priceCents && (
                    <span className="sr-only">Your price</span>
                  )}
                  {o.plan.kind === "UNLIMITED" && (
                    <p className="mt-1 text-xs font-medium text-brand-700">
                      Your price every month, for as long as you stay a member
                    </p>
                  )}
                  {o.expiresAt && (
                    <p className="mt-1 text-xs font-semibold text-ink-700">
                      ⏳ Available until{" "}
                      {o.expiresAt.toLocaleDateString("en-US", { month: "long", day: "numeric" })}
                    </p>
                  )}
                </div>
                <ul className="mt-3 space-y-1 text-xs text-ink-700 sm:text-sm">
                  {planBullets(o.plan).map((b, i) => (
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
                <div className="mt-4">
                  <BuyButton
                    planId={o.planId}
                    offerId={o.id}
                    label="Claim my price"
                    returnTo={o.plan.category === "SAUNA" ? "/sauna" : undefined}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {pastDue.length > 0 && (
        <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-800">
          <div className="font-semibold">
            ⚠️ A payment didn&apos;t go through — your membership is paused
          </div>
          <p className="mt-1">
            We couldn&apos;t process the latest payment for your{" "}
            {pastDue.map((m) => m.plan.name).join(", ")} membership, so booking
            is paused for now. Update your payment method to turn access back on
            — it reactivates automatically once the payment clears.
          </p>
          <div className="mt-3">
            {payments ? (
              <ManageBillingButton />
            ) : (
              <span className="text-xs">Contact the studio to sort it out.</span>
            )}
          </div>
        </div>
      )}

      {mine.length > 0 && (
        <section className="mb-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-500">
              Your active plans
            </h2>
            {payments && hasSubscription && <ManageBillingButton />}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {mine.map((m) => (
              <div key={m.id} className="card p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-semibold">{m.plan.name}</div>
                    <div className="text-xs text-ink-500">{kindLabel[m.plan.kind]}</div>
                    {m.plan.kind === "UNLIMITED" && m.customPriceCents != null && (
                      <div className="text-xs font-medium text-brand-700">
                        Your price: {money(m.customPriceCents)}/month
                      </div>
                    )}
                  </div>
                  <span className="badge bg-green-100 text-green-700">Active</span>
                </div>
                {planPerks(m.plan).length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs font-semibold text-brand-700">
                    {planPerks(m.plan).map((perk) => (
                      <li key={perk}>
                        ✦ {perk}{" "}
                        <Link
                          href={/sauna/i.test(perk) ? "/sauna" : "/schedule"}
                          className="font-medium text-brand-600 underline-offset-2 hover:underline"
                        >
                          {/sauna/i.test(perk) ? "Book →" : "See classes →"}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-4 flex items-end justify-between">
                  <div>
                    {m.plan.kind === "UNLIMITED" ? (
                      <div className="text-2xl font-bold text-brand-600">∞</div>
                    ) : (
                      <div className="text-2xl font-bold text-brand-600">
                        {m.creditsRemaining}
                        <span className="ml-1 text-sm font-normal text-ink-500">
                          {m.plan.category === "SAUNA" ? "sauna sessions left" : "credits left"}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="text-right text-xs text-ink-500">
                    {m.source === "INTRO"
                      ? (
                        <>
                          2-week intro
                          <br />
                          ends {shortDate(m.expiresAt)}
                        </>
                      )
                      : m.source === "GIFT" && !m.stripeSubscriptionId
                      ? "Gifted 🤍"
                      : m.source === "COMP" && !m.stripeSubscriptionId
                      ? "Complimentary"
                      : m.plan.kind === "UNLIMITED" ? (
                        <>
                          {m.autoRenew ? "Renews" : "Expires"}
                          <br />
                          {shortDate(m.expiresAt)}
                        </>
                      ) : (
                        "Credits don't expire"
                      )}
                  </div>
                </div>
                {(() => {
                  const gp = Math.max(
                    0,
                    m.plan.guestPassesPerMonth +
                      m.guestPassesBonus -
                      m.guestPassesUsed
                  );
                  if (gp <= 0) return null;
                  return (
                    <div className="mt-3 rounded-lg bg-clay-100/60 px-3 py-2 text-xs text-ink-600">
                      🎟️ <b>{gp}</b> guest pass{gp === 1 ? "" : "es"} available
                      {m.plan.kind === "UNLIMITED"
                        ? " this month"
                        : " — stays until used"}
                    </div>
                  );
                })()}
                {m.pausedUntil && m.pausedUntil > realNow ? (
                  <div className="mt-3 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-800">
                    ⏸ Paused{" "}
                    {m.pausedFrom && m.pausedFrom > realNow ? `from ${shortDate(m.pausedFrom)} ` : ""}
                    until <b>{shortDate(m.pausedUntil)}</b> — no charges while paused, and it
                    starts again on its own. Want to come back sooner? Just contact us.
                  </div>
                ) : m.cancelRequestedAt && !m.autoRenew && m.plan.kind === "UNLIMITED" ? (
                  <div className="mt-3 rounded-lg bg-ink-100 px-3 py-2 text-xs text-ink-700">
                    Cancelled — you keep access until <b>{shortDate(m.expiresAt)}</b>. We&apos;ll
                    miss you! 🤍
                  </div>
                ) : (
                  m.source === "PURCHASE" && (
                    <div className="mt-3 flex justify-end border-t border-ink-100 pt-3">
                      <CancelPlanButton
                        membershipId={m.id}
                        monthly={m.plan.kind === "UNLIMITED" && m.autoRenew}
                        paidThrough={shortDate(m.expiresAt)}
                      />
                    </div>
                  )
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {addOns.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-ink-500">
            Add to your membership
          </h2>
          <p className="mb-3 text-xs text-ink-500 sm:text-sm">
            Extras just for members on your plan.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-1 sm:gap-4 lg:grid-cols-3">
            {addOns.map((p) => (
              <div key={p.id} className={`flex ${addOns.length === 1 ? "col-span-2 sm:col-span-1" : ""}`}>
                <PlanCard
                  plan={p}
                  now={now}
                  action={
                    activePlanIds.has(p.id) && p.kind === "UNLIMITED" ? (
                      <button
                        disabled
                        className="w-full cursor-not-allowed rounded-full bg-ink-100 px-3 py-2 text-xs font-semibold text-ink-500 sm:text-sm"
                      >
                        ✓ Added
                      </button>
                    ) : (
                      <BuyButton planId={p.id} label="Add to my membership" />
                    )
                  }
                />
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-ink-500">
          Available plans
        </h2>
        {saleOn && (
          <div className="mb-4 mt-3 rounded-xl border border-clay-300 bg-clay-100 px-4 py-3 text-sm text-ink-800">
            <span className="font-semibold">🎉 Sale prices are live!</span>{" "}
            {saleOn.endsAt ? `${saleEndsLabel(saleOn.endsAt, now)}. ` : ""}
            The prices below already include your discount.
          </div>
        )}
        <div className="space-y-8">
          {groupPlans(regularPlans).map((g) => (
            <div key={g.kind}>
              <div className="mb-3 mt-3">
                <h3 className="text-lg font-semibold">{g.title}</h3>
                <p className="text-xs text-ink-500 sm:text-sm">
                  {g.blurb}
                  {g.kind === "SAUNA" && (
                    <>
                      {" "}
                      <Link href="/sauna" className="font-medium text-brand-600">
                        See times &amp; book →
                      </Link>
                    </>
                  )}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1 sm:gap-4 lg:grid-cols-3">
                {g.plans.map((p) => (
                  <div
                    key={p.id}
                    className={`flex ${g.plans.length === 1 ? "col-span-2 sm:col-span-1" : ""}`}
                  >
                  <PlanCard
                    plan={p}
                    now={now}
                    action={
                      // Monthly plans can't be doubled up; singles and packs can
                      // be bought again (credits add up).
                      upgradeBase && isUpgrade({ planId: upgradeBase.planId, rate: upgradeBase.rate, restrictedClass: upgradeBase.plan.restrictedClass }, p) ? (
                        <UpgradeButton
                          membershipId={upgradeBase.id}
                          planId={p.id}
                          planName={p.name}
                          fromName={upgradeBase.plan.name}
                          todayCents={p.priceCents - upgradeBase.rate}
                          monthlyCents={p.priceCents}
                          renewsLabel={shortDate(upgradeBase.expiresAt)}
                        />
                      ) : myMonthly && isMonthlyClass(p) && myMonthly.planId !== p.id ? (
                        myMonthly.source === "INTRO" ? (
                          <a href="#intro" className="btn-secondary block w-full text-center">
                            Choose in your intro ↑
                          </a>
                        ) : (
                          // Can't be done automatically (or isn't a step up):
                          // a request to the studio, never a second purchase.
                          <PlanChangeRequestButton
                            planId={p.id}
                            planName={p.name}
                            fromName={myMonthly.plan.name}
                            label={
                              isUpgrade({ planId: myMonthly.planId, rate: monthlyRate, restrictedClass: myMonthly.plan.restrictedClass }, p)
                                ? "Upgrade"
                                : "Switch to this plan"
                            }
                          />
                        )
                      ) : activePlanIds.has(p.id) && p.kind === "UNLIMITED" ? (
                        <button
                          disabled
                          className="w-full cursor-not-allowed rounded-full bg-ink-100 px-3 py-2 text-xs font-semibold text-ink-500 sm:text-sm"
                        >
                          ✓ Active member
                        </button>
                      ) : (
                        <BuyButton
                          planId={p.id}
                          returnTo={p.category === "SAUNA" ? "/sauna" : undefined}
                          label={activePlanIds.has(p.id) ? "Buy another" : undefined}
                        />
                      )
                    }
                  />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        {!payments && (
          <p className="mt-4 text-xs text-ink-400">
            Card payments aren&apos;t switched on yet — selecting a plan grants it
            instantly so you can try booking. Add your Stripe keys to take real
            payments.
          </p>
        )}
      </section>
    </div>
  );
}
