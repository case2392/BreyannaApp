"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { qrPrepareCheckout } from "@/app/actions/qrgifts";
import { myIntroChangePlan, myIntroSetContinuing, startIntroCheckout } from "@/app/actions/intro";

export type IntroPlanOption = {
  id: string;
  name: string;
  priceCents: number;
  description: string | null;
  badge?: string | null;
};

const $ = (c: number) => `$${Number.isInteger(c / 100) ? c / 100 : (c / 100).toFixed(2)}`;
const dateLabel = (d: Date) =>
  d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "America/Chicago" });

// The 2-week intro: what they get today, which membership continues after,
// a clear confirmation, then payment. On the QR page it also creates their
// account (or asks them to log in); on the Plans page they're signed in.
export function IntroOfferFlow({
  mode,
  token,
  claimId,
  plans,
  introPlanName,
  introPlanId,
  priceCents,
  days,
  needsPassword,
  startIso,
  endIso,
}: {
  mode: "qr" | "member";
  token?: string;
  claimId: string;
  plans: IntroPlanOption[];
  introPlanName: string;
  introPlanId: string | null;
  priceCents: number;
  days: number;
  needsPassword: boolean;
  // When the intro runs (endIso = when the membership begins).
  startIso: string;
  endIso: string;
}) {
  const [planId, setPlanId] = useState(
    plans.find((p) => p.id === introPlanId)?.id ?? plans[plans.length - 1]?.id ?? ""
  );
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const plan = plans.find((p) => p.id === planId);
  const startsLater = new Date(startIso).getTime() > Date.now() + 3600e3;
  const first = dateLabel(new Date(startIso));
  const last = dateLabel(new Date(new Date(endIso).getTime() - 60e3));
  const ends = dateLabel(new Date(endIso));

  function go() {
    if (!plan) return;
    setError(null);
    start(async () => {
      if (mode === "qr" && token) {
        const prep = await qrPrepareCheckout(token, claimId, plan.id, needsPassword ? password : undefined);
        if (!prep.ok) {
          if (prep.needLogin) setLogin(prep.maskedEmail ?? "");
          setError(prep.error);
          return;
        }
      }
      const res = await startIntroCheckout(claimId, plan.id, agreed);
      if (!res.ok) return setError(res.error);
      window.location.href = res.url;
    });
  }

  return (
    <section id="intro" className="mt-8 scroll-mt-6">
      <div className="card overflow-hidden">
        <div className="bg-brand-700 px-6 py-6 text-center text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/80">Your in-studio offer</p>
          <h2 className="mt-2 text-3xl font-semibold">{days === 14 ? "2 weeks" : `${days} days`} of everything</h2>
          <p className="mt-1 text-4xl font-bold">just {$(priceCents)}</p>
          <p className="mx-auto mt-3 max-w-sm text-sm text-white/90">
            {introPlanName}: unlimited classes <b>and</b> unlimited infrared sauna,{" "}
            {startsLater ? "" : "starting today "}
            {startsLater ? (
              <>
                <b>{first}</b> through <b>{last}</b>.
              </>
            ) : (
              <>through {last}.</>
            )}
          </p>
        </div>

        <div className="space-y-5 p-6">
          <fieldset>
            <legend className="text-sm font-semibold text-ink-900">
              After your {days === 14 ? "2 weeks" : `${days} days`}, continue with:
            </legend>
            <p className="mt-0.5 text-xs text-ink-500">
              You can switch or choose not to continue anytime before {ends} — just a tap in your
              account.
            </p>
            <div className="mt-3 space-y-2">
              {plans.map((p) => (
                <label
                  key={p.id}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-200 p-3 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50"
                >
                  <input
                    type="radio"
                    name="intro-continue"
                    checked={planId === p.id}
                    onChange={() => setPlanId(p.id)}
                    className="mt-1"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="font-semibold text-ink-900">
                        {p.name}
                        {p.badge ? <span className="badge ml-1.5 bg-brand-600 text-white">{p.badge}</span> : null}
                      </span>
                      <span className="text-sm font-semibold text-brand-700">{$(p.priceCents)}/month</span>
                    </span>
                    {p.id === introPlanId && (
                      <span className="mt-0.5 block text-xs font-medium text-brand-700">
                        ✨ What you&apos;ll enjoy these {days === 14 ? "2 weeks" : `${days} days`} — keep it all going
                      </span>
                    )}
                    {p.description && <span className="mt-0.5 block text-xs text-ink-600">{p.description}</span>}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {login !== null ? (
            <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-ink-800">
              <p>
                {error} {login ? <>Your account is under <b>{login}</b>.</> : null}
              </p>
              <Link href="/login?next=/memberships%23intro" className="btn-primary mt-3 inline-block">
                Log in to finish
              </Link>
              <p className="mt-2 text-xs text-ink-500">
                Your offer will be waiting on your Plans page. Forgot your password? Use “Forgot
                password” on the log-in page.
              </p>
            </div>
          ) : (
            <>
              {needsPassword && (
                <div>
                  <label className="label" htmlFor="intro-password">
                    Create a password for your Dwell account
                  </label>
                  <input
                    id="intro-password"
                    type="password"
                    autoComplete="new-password"
                    className="input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                  />
                  <p className="mt-1 text-xs text-ink-500">We&apos;ll use the name, email and phone you entered above.</p>
                </div>
              )}

              {plan && (
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-200 bg-ink-50 p-3 text-sm text-ink-800">
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1 h-4 w-4" />
                  <span>
                    I understand that today I&apos;ll pay <b>{$(priceCents)}</b> for {first} – {last}, and on{" "}
                    <b>{ends}</b> my{" "}
                    <b>{plan.name}</b> membership begins at <b>{$(plan.priceCents)}/month</b> on this same
                    card, renewing monthly until I cancel. I can switch or cancel anytime before {ends} from
                    my account.
                  </span>
                </label>
              )}

              {error && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                  {error}
                </p>
              )}

              <button
                type="button"
                onClick={go}
                disabled={pending || !agreed || !plan || (needsPassword && password.length < 6)}
                className="btn-primary w-full py-3 text-base"
              >
                {pending ? "One moment…" : `Start my ${days === 14 ? "2 weeks" : `${days} days`} — ${$(priceCents)}`}
              </button>
              <p className="text-center text-xs text-ink-500">
                Secure payment by Stripe. Thank you for choosing Dwell — we can&apos;t wait to meet you! 🤍
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

// Plans page, during the intro: when it ends, what continues, and the
// choice to switch or not continue.
export function IntroManager({
  startsAtIso,
  endsAtIso,
  continuing,
  planId,
  plans,
  introPlanName,
  status,
}: {
  startsAtIso: string;
  endsAtIso: string;
  continuing: boolean;
  planId: string;
  plans: IntroPlanOption[];
  introPlanName: string;
  status: string;
}) {
  const [pick, setPick] = useState(planId);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  // endsAtIso = when the membership begins; the intro's last day is before it.
  const ends = dateLabel(new Date(endsAtIso));
  const first = dateLabel(new Date(startsAtIso));
  const last = dateLabel(new Date(new Date(endsAtIso).getTime() - 60e3));
  const notYet = new Date(startsAtIso).getTime() > Date.now();
  const daysLeft = Math.max(0, Math.ceil((new Date(endsAtIso).getTime() - Date.now()) / (24 * 3600e3)));
  const current = plans.find((p) => p.id === planId);
  const chosen = plans.find((p) => p.id === pick);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => {
      setMsg(null);
      const res = await fn();
      if (!res.ok) return setMsg({ ok: false, text: res.error ?? "Something went wrong." });
      setMsg({ ok: true, text: ok });
      router.refresh();
    });

  if (status === "PAYMENT_FAILED")
    return (
      <section id="intro" className="card mb-8 scroll-mt-6 border-amber-300 p-5">
        <h2 className="font-semibold">Your intro has ended</h2>
        <p className="mt-1 text-sm text-ink-700">
          We tried to start your {current?.name ?? "membership"}, but the payment didn&apos;t go through.
          Please reach out and we&apos;ll get you sorted — we&apos;d love to keep you! 🤍
        </p>
      </section>
    );

  return (
    <section id="intro" className="card mb-8 scroll-mt-6 border-brand-300 p-5 ring-2 ring-brand-200">
      <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Your 2-week intro</p>
      <h2 className="mt-1 text-lg font-semibold">
        {introPlanName}: {first} – {last}
        <span className="ml-2 text-sm font-normal text-ink-500">
          {notYet ? "(starts soon!)" : `(${daysLeft} day${daysLeft === 1 ? "" : "s"} left)`}
        </span>
      </h2>

      <p className="mt-1 text-xs text-ink-500">
        Your intro covers classes and sauna {first} – {last}. Classes after that are booked with
        your membership.
      </p>
      {continuing ? (
        <p className="mt-2 text-sm text-ink-700">
          ✓ On <b>{ends}</b>, your <b>{current?.name}</b> membership begins at{" "}
          <b>{current ? `${$(current.priceCents)}/month` : ""}</b> on the card you used for your intro —
          nothing else to do!
        </p>
      ) : (
        <p className="mt-2 text-sm text-ink-700">
          You&apos;ve chosen not to continue — your last day is {last} and you won&apos;t be charged. Changed
          your mind? You&apos;re always welcome. 🤍
        </p>
      )}

      {continuing && (
        <div className="mt-4">
          <label className="label" htmlFor="intro-switch">
            Want a different membership?
          </label>
          <div className="flex flex-wrap gap-2">
            <select id="intro-switch" className="input w-full max-w-full sm:w-auto" value={pick} onChange={(e) => setPick(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {$(p.priceCents)}/month
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={pending || pick === planId}
              onClick={() => run(() => myIntroChangePlan(pick), `Switched to ${chosen?.name} ✓`)}
              className="btn-secondary text-sm"
            >
              Switch
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 border-t border-ink-100 pt-3">
        {continuing ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (!confirm(`Not continue after your intro? Your last day is ${last} and you won't be charged.`)) return;
              run(() => myIntroSetContinuing(false), "Got it — you won't be charged. Thank you for trying Dwell! 🤍");
            }}
            className="text-sm font-medium text-ink-500 hover:text-red-600"
          >
            Don&apos;t continue after my intro
          </button>
        ) : (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => myIntroSetContinuing(true), "Wonderful — you're all set to continue! 🎉")}
            className="btn-primary text-sm"
          >
            Keep my {current?.name ?? "membership"} after all
          </button>
        )}
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-green-700" : "text-red-600"}`}>{msg.text}</p>}
    </section>
  );
}
