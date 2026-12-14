"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { redeemGiftCode, qrPrepareCheckout, qrAskQuestion } from "@/app/actions/qrgifts";
import { withGiftPrice } from "@/lib/giftTypes";
import { IntroOfferFlow, type IntroPlanOption } from "@/components/IntroOffer";
import { startCheckout } from "@/app/actions/checkout";
import { activeSocialLinks } from "@/lib/social";
import { PlanCard, groupPlans, soonestSaleEnd, type PlanCardPlan } from "@/components/PlanCard";
import { saleEndsLabel } from "@/lib/sale";

export function GiftRedeemForm({
  token,
  plans,
  now,
  loggedIn,
  discountMonths,
  intro,
}: {
  token: string;
  // The 2-week intro (for "Intro offer" cards).
  intro: {
    priceCents: number;
    days: number;
    introPlanId: string | null;
    introPlanName: string;
    plans: IntroPlanOption[];
    startIso: string;
    endIso: string;
  };
  // Memberships, class packs and sauna bundles they can buy right away.
  plans: PlanCardPlan[];
  now: Date;
  loggedIn: boolean;
  // "% off membership" cards: months a monthly membership keeps it (0 = always).
  discountMonths: number;
}) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    gift: string | null;
    claimId: string;
    percentOff: number | null;
    giftType: string | null;
    introOk: boolean;
    introReason?: string;
  } | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await redeemGiftCode(token, {
        firstName,
        lastName,
        phone,
        email,
        code,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setDone({
        gift: res.gift,
        claimId: res.claimId,
        percentOff: res.percentOff,
        giftType: res.giftType,
        introOk: res.introOk,
        introReason: res.introReason,
      });
    });
  }

  if (done) {
    return (
      <>
      <div className="card p-6 text-center sm:p-8" role="status">
        <div className="text-4xl" aria-hidden="true">
          🤍
        </div>
        <h2 className="mt-3 text-2xl font-semibold">
          Thank you, {firstName.trim()}!
        </h2>
        {done.giftType === "INTRO" ? (
          <p className="mt-3 leading-relaxed text-ink-700">
            {done.introOk ? (
              <>
                Your <b>in-studio intro offer</b> is ready — {intro.days === 14 ? "2 weeks" : `${intro.days} days`} of
                unlimited classes and sauna for just ${(intro.priceCents / 100).toFixed(0)}. Start right
                below. We can&apos;t wait to meet you!
              </>
            ) : (
              <>
                {done.introReason} We&apos;d still love to help you find the right fit — see our
                memberships below, or send us a note.
              </>
            )}
          </p>
        ) : done.percentOff ? (
          <p className="mt-3 leading-relaxed text-ink-700">
            Your <b>{done.percentOff}% off</b> is ready to use — we&apos;ve already taken it off
            the prices below
            {discountMonths === 0 ? (
              <>
                , and on a monthly membership <b>it&apos;s yours to keep for as long as you&apos;re a
                member</b>
              </>
            ) : null}
            . Thank you for shopping local and choosing Dwell — we can&apos;t wait to meet you!
          </p>
        ) : (
          <p className="mt-3 leading-relaxed text-ink-700">
            We&apos;ve received your information and will be in touch soon to help
            you redeem your <b>{done.gift ?? "gift"}</b>. We can&apos;t wait to
            meet you!
          </p>
        )}
        <div className="mt-6 flex flex-col items-center gap-2 text-sm">
          {plans.length > 0 && (
            <a href={done.giftType === "INTRO" && done.introOk ? "#intro" : "#qr-plans"} className="btn-primary px-6">
              {done.giftType === "INTRO" && done.introOk ? "Start my 2 weeks ↓" : "See memberships & pricing ↓"}
            </a>
          )}
          <Link href="/" className={plans.length > 0 ? "btn-secondary px-6" : "btn-primary px-6"}>
            Explore Dwell Studio
          </Link>
        </div>
        <div className="mt-6 border-t border-ink-100 pt-5">
          <p className="text-sm text-ink-700">
            Come connect with our community — follow along with Dwell on social
            media!
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {activeSocialLinks().map((l) => (
              <a
                key={l.name}
                href={l.href}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary text-sm"
              >
                {l.name}
              </a>
            ))}
          </div>
        </div>
      </div>
      {done.giftType === "INTRO" && done.introOk ? (
        <IntroOfferFlow
          mode="qr"
          token={token}
          claimId={done.claimId}
          plans={intro.plans}
          introPlanName={intro.introPlanName}
          introPlanId={intro.introPlanId}
          priceCents={intro.priceCents}
          days={intro.days}
          needsPassword={!loggedIn}
          startIso={intro.startIso}
          endIso={intro.endIso}
        />
      ) : (
      <QrPlans
        token={token}
        claimId={done.claimId}
        plans={plans}
        now={now}
        loggedIn={loggedIn}
        percentOff={done.percentOff}
        discountMonths={discountMonths}
      />
      )}
      <QrQuestions token={token} claimId={done.claimId} plans={plans} />
      </>
    );
  }

  return (
    <form onSubmit={submit} className="card space-y-4 p-6 sm:p-8" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="qr-first">
            First name
          </label>
          <input
            id="qr-first"
            className="input"
            autoComplete="given-name"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="qr-last">
            Last name
          </label>
          <input
            id="qr-last"
            className="input"
            autoComplete="family-name"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            required
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="qr-phone">
          Phone number
        </label>
        <input
          id="qr-phone"
          type="tel"
          inputMode="tel"
          className="input"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="label" htmlFor="qr-email">
          Email
        </label>
        <input
          id="qr-email"
          type="email"
          inputMode="email"
          className="input"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div>
        <label className="label" htmlFor="qr-code">
          Code from your card
        </label>
        <input
          id="qr-code"
          className="input font-mono uppercase tracking-wider placeholder:font-sans placeholder:normal-case placeholder:tracking-normal"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Exactly as written on your card"
          required
        />
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      <button type="submit" disabled={pending} className="btn-primary w-full py-3 text-base">
        {pending ? "One moment…" : "Claim my gift"}
      </button>
      <p className="text-center text-xs text-ink-500">
        Each card&apos;s code can be used once. We&apos;ll use your info to
        contact you about your gift.
      </p>
    </form>
  );
}

// After claiming: every membership, class pack and sauna bundle with its
// price (sale price next to the full price when a sale is on) and "Buy now".
function QrPlans({
  token,
  claimId,
  plans,
  now,
  loggedIn,
  percentOff,
  discountMonths,
}: {
  token: string;
  claimId: string;
  plans: PlanCardPlan[];
  now: Date;
  loggedIn: boolean;
  percentOff: number | null;
  discountMonths: number;
}) {
  const [chosen, setChosen] = useState<PlanCardPlan | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(loggedIn);
  const [pending, start] = useTransition();
  if (plans.length === 0) return null;
  const sale = soonestSaleEnd(plans, now);
  // Their card's % off, shown in each price (or the sale, if it's lower).
  const priced = percentOff
    ? plans.map((p) => withGiftPrice(p, percentOff, discountMonths, now))
    : plans.map((p) => ({ ...p, giftApplied: false }));
  const anyGift = priced.some((p) => p.giftApplied);
  const saleBeatsGift = percentOff ? priced.some((p) => !p.giftApplied && soonestSaleEnd([p], now)) : false;

  function pick(p: PlanCardPlan) {
    setChosen(p);
    setError(null);
    setLogin(null);
    setTimeout(() => document.getElementById("qr-buy")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
  }

  function buy() {
    if (!chosen) return;
    setError(null);
    start(async () => {
      const prep = await qrPrepareCheckout(token, claimId, chosen.id, signedIn ? undefined : password);
      if (!prep.ok) {
        if (prep.needLogin) setLogin(prep.maskedEmail ?? "");
        setError(prep.error);
        return;
      }
      setSignedIn(true);
      const res = await startCheckout(chosen.id, "/memberships", undefined, percentOff ? claimId : undefined);
      if (!res.ok) return setError(res.error ?? "Something went wrong.");
      // Secure Stripe payment page (or, without Stripe, it's granted).
      window.location.href = res.url ?? "/memberships?status=success";
    });
  }

  return (
    <section id="qr-plans" className="mt-8 scroll-mt-6">
      <div className="text-center">
        <p className="eyebrow">Ready to join us?</p>
        <h2 className="mt-1 text-2xl font-semibold">Memberships &amp; bundles</h2>
        <p className="mt-2 text-sm text-ink-600">
          {percentOff
            ? "Pick what fits you and sign up right here."
            : "Pick what fits you and sign up right here — we'll still reach out about your gift."}
        </p>
        {anyGift && (
          <div className="mx-auto mt-3 max-w-md rounded-2xl bg-brand-50 px-5 py-4 text-left text-sm text-ink-800">
            {discountMonths === 0 ? (
              <>
                <p className="text-base font-semibold">🎁 Your {percentOff}% off — and it&apos;s yours to keep</p>
                <p className="mt-1.5 leading-relaxed text-ink-700">
                  Your discount is already applied below. Choose a monthly membership and{" "}
                  <b>this price is locked in for as long as you&apos;re a member — it will never go up.</b>{" "}
                  That&apos;s our way of saying thank you for supporting a local, Christ-centered
                  studio. We&apos;re so grateful you&apos;re here! 🤍
                </p>
                <p className="mt-2 text-xs text-ink-500">
                  Your locked-in price stays with you as long as your membership is active. If you
                  ever cancel and decide to come back, memberships return to our regular price.
                  {saleBeatsGift ? " If a sale price is even lower right now, you'll see that instead." : ""}
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold">🎁 Your gift card: {percentOff}% off</p>
                <p className="mt-0.5 text-xs text-ink-600">
                  Already applied below — on monthly memberships it applies to your first{" "}
                  {discountMonths === 1 ? "month" : `${discountMonths} months`}.
                  {saleBeatsGift ? " Where our sale price is even lower, you get the sale price instead." : ""}
                </p>
              </>
            )}
          </div>
        )}
        {sale && !anyGift && (
          <p className="mx-auto mt-3 w-fit rounded-full bg-clay-100 px-4 py-1.5 text-sm font-semibold text-ink-800">
            🎉 Sale prices are live{sale.endsAt ? ` · ${saleEndsLabel(sale.endsAt, now)}` : ""}
          </p>
        )}
      </div>

      {chosen && (
        <div id="qr-buy" className="card mt-5 border-brand-300 p-5 ring-2 ring-brand-300">
          <p className="text-sm text-ink-600">You chose</p>
          <p className="text-lg font-semibold">{chosen.name}</p>
          {(() => {
            const c = priced.find((p) => p.id === chosen.id);
            if (!c?.giftApplied || c.salePriceCents == null) return null;
            const monthly = c.kind === "UNLIMITED";
            const fmt = (n: number) => `$${Number.isInteger(n / 100) ? n / 100 : (n / 100).toFixed(2)}`;
            return (
              <div className="mt-1">
                <p className="text-sm font-semibold text-brand-700">
                  🎁 With your {percentOff}% off: {fmt(c.salePriceCents)}
                  {monthly
                    ? discountMonths === 0
                      ? "/month"
                      : ` for your first ${discountMonths === 1 ? "month" : `${discountMonths} months`}, then ${fmt(c.priceCents)}/month`
                    : ""}
                  {monthly ? <span className="ml-1.5 font-normal text-ink-500 line-through">{fmt(c.priceCents)}</span> : null}
                </p>
                {monthly && discountMonths === 0 && (
                  <p className="mt-1 text-sm text-ink-700">
                    🔒 Locked in for as long as you&apos;re a member — you&apos;ll save{" "}
                    <b>{fmt((c.priceCents - c.salePriceCents) * 12)}</b> every year, and your price
                    will never increase. Thank you for being part of Dwell! 🤍
                  </p>
                )}
              </div>
            );
          })()}
          {login !== null ? (
            <div className="mt-3 text-sm text-ink-700">
              <p>
                {error} {login ? <>Your account is under <b>{login}</b>.</> : null}
              </p>
              <Link href="/login?next=/memberships" className="btn-primary mt-3 inline-block">
                Log in to finish
              </Link>
              <p className="mt-2 text-xs text-ink-500">
                Forgot your password? Use “Forgot password” on the log-in page.
              </p>
            </div>
          ) : (
            <>
              {!signedIn && (
                <div className="mt-3">
                  <label className="label" htmlFor="qr-password">
                    Create a password for your Dwell account
                  </label>
                  <input
                    id="qr-password"
                    type="password"
                    autoComplete="new-password"
                    className="input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                  />
                  <p className="mt-1 text-xs text-ink-500">
                    We&apos;ll use the name, email and phone you entered above.
                  </p>
                </div>
              )}
              {error && (
                <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                  {error}
                </p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={buy}
                  disabled={pending || (!signedIn && password.length < 6)}
                  className="btn-primary px-6"
                >
                  {pending ? "One moment…" : "Continue to secure payment"}
                </button>
                <button type="button" onClick={() => setChosen(null)} className="btn-ghost text-sm">
                  Choose another
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="mt-6 space-y-6">
        {groupPlans(priced).map((g) => (
          <div key={g.kind}>
            <h3 className="text-lg font-semibold">{g.title}</h3>
            <p className="mb-3 text-xs text-ink-500">{g.blurb}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {g.plans.map((p) => (
                <PlanCard
                  key={p.id}
                  plan={p.giftApplied ? { ...p, badge: `🎁 Your ${percentOff}% off` } : p}
                  now={now}
                  saleNote={
                    p.giftApplied && discountMonths === 0
                      ? "🔒 Your price for as long as you're a member — it never goes up"
                      : undefined
                  }
                  action={
                    <button
                      type="button"
                      onClick={() => pick(p)}
                      className={chosen?.id === p.id ? "btn-secondary w-full" : "btn-primary w-full"}
                    >
                      {chosen?.id === p.id ? "✓ Selected" : "Buy now"}
                    </button>
                  }
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// Questions, or a request for an adjusted price — sent to the studio.
function QrQuestions({ token, claimId, plans }: { token: string; claimId: string; plans: PlanCardPlan[] }) {
  const [message, setMessage] = useState("");
  const [planId, setPlanId] = useState("");
  const [contactBy, setContactBy] = useState("TEXT");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();

  function send(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await qrAskQuestion(token, claimId, { message, planId: planId || undefined, contactBy });
      if (!res.ok) return setError(res.error);
      setSent(true);
      setMessage("");
    });
  }

  return (
    <section id="qr-questions" className="card mt-8 p-6">
      <h2 className="text-xl font-semibold">Questions, or need an adjusted price?</h2>
      <p className="mt-1 text-sm text-ink-600">
        Tell us what you&apos;re wondering or what would work for your budget — we read every
        message and will reach out personally.
      </p>
      {sent ? (
        <p className="mt-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800" role="status">
          🤍 Thank you — we got your message and will be in touch soon. You can send another
          below anytime.
        </p>
      ) : null}
      <form onSubmit={send} className="mt-4 space-y-3">
        <div>
          <label className="label" htmlFor="qr-q-plan">
            Which option is this about? <span className="font-normal text-ink-500">(optional)</span>
          </label>
          <select id="qr-q-plan" className="input" value={planId} onChange={(e) => setPlanId(e.target.value)}>
            <option value="">General question</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="qr-q-msg">
            Your question or request
          </label>
          <textarea
            id="qr-q-msg"
            className="input min-h-[110px]"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="e.g. Is there a student or family price? Could I do $60 a month? What does a typical class look like?"
            maxLength={2000}
          />
        </div>
        <fieldset>
          <legend className="label">Best way to reach you</legend>
          <div className="flex flex-wrap gap-2">
            {[
              { v: "TEXT", l: "Text" },
              { v: "CALL", l: "Call" },
              { v: "EMAIL", l: "Email" },
            ].map((o) => (
              <label
                key={o.v}
                className="flex cursor-pointer items-center gap-1.5 rounded-full border border-ink-200 bg-white px-3 py-1.5 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50"
              >
                <input
                  type="radio"
                  name="qr-contact"
                  value={o.v}
                  checked={contactBy === o.v}
                  onChange={() => setContactBy(o.v)}
                />
                {o.l}
              </label>
            ))}
          </div>
        </fieldset>
        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending || message.trim().length < 3} className="btn-primary">
          {pending ? "Sending…" : "Send to Dwell"}
        </button>
      </form>
    </section>
  );
}
