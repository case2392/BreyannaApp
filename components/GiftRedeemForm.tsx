"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { redeemGiftCode, qrPrepareCheckout } from "@/app/actions/qrgifts";
import { startCheckout } from "@/app/actions/checkout";
import { activeSocialLinks } from "@/lib/social";
import { PlanCard, groupPlans, soonestSaleEnd, type PlanCardPlan } from "@/components/PlanCard";
import { saleEndsLabel } from "@/lib/sale";

export function GiftRedeemForm({
  token,
  plans,
  now,
  loggedIn,
}: {
  token: string;
  // Memberships, class packs and sauna bundles they can buy right away.
  plans: PlanCardPlan[];
  now: Date;
  loggedIn: boolean;
}) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ gift: string | null; claimId: string } | null>(null);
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
      setDone({ gift: res.gift, claimId: res.claimId });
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
        <p className="mt-3 leading-relaxed text-ink-700">
          We&apos;ve received your information and will be in touch soon to help
          you redeem your <b>{done.gift ?? "gift"}</b>. We can&apos;t wait to
          meet you!
        </p>
        <div className="mt-6 flex flex-col items-center gap-2 text-sm">
          {plans.length > 0 && (
            <a href="#qr-plans" className="btn-primary px-6">
              See memberships &amp; pricing ↓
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
      <QrPlans token={token} claimId={done.claimId} plans={plans} now={now} loggedIn={loggedIn} />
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
}: {
  token: string;
  claimId: string;
  plans: PlanCardPlan[];
  now: Date;
  loggedIn: boolean;
}) {
  const [chosen, setChosen] = useState<PlanCardPlan | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(loggedIn);
  const [pending, start] = useTransition();
  if (plans.length === 0) return null;
  const sale = soonestSaleEnd(plans, now);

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
      const res = await startCheckout(chosen.id, "/memberships");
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
          Pick what fits you and sign up right here — we&apos;ll still reach out about your gift.
        </p>
        {sale && (
          <p className="mx-auto mt-3 w-fit rounded-full bg-clay-100 px-4 py-1.5 text-sm font-semibold text-ink-800">
            🎉 Sale prices are live{sale.endsAt ? ` · ${saleEndsLabel(sale.endsAt, now)}` : ""}
          </p>
        )}
      </div>

      {chosen && (
        <div id="qr-buy" className="card mt-5 border-brand-300 p-5 ring-2 ring-brand-300">
          <p className="text-sm text-ink-600">You chose</p>
          <p className="text-lg font-semibold">{chosen.name}</p>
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
        {groupPlans(plans).map((g) => (
          <div key={g.kind}>
            <h3 className="text-lg font-semibold">{g.title}</h3>
            <p className="mb-3 text-xs text-ink-500">{g.blurb}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {g.plans.map((p) => (
                <PlanCard
                  key={p.id}
                  plan={p}
                  now={now}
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
