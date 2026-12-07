"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bookMySauna } from "@/app/actions/sauna";
import { BuyButton } from "@/components/BuyButton";
import { PriceTag } from "@/components/PriceTag";
import { SaunaWaiverDialog } from "@/components/SaunaWaiverDialog";
import {
  type Busy,
  type Coverage,
  type SaunaSettings,
  checkStart,
  coverageGap,
  coversOn,
  clockLabel,
  daySummary,
  nextFreeStart,
  rangeLabel,
} from "@/lib/saunaShared";

export type SaunaDay = {
  day: string;
  weekday: string; // "Sat"
  date: string; // "Nov 28"
  relative: string | null; // "Today" / "Tomorrow"
  hours: string[]; // ["6:00 – 9:00 AM", "4:00 – 8:00 PM"]
  sessions: {
    start: string;
    range: string;
    minutes: number;
    privacy: "OPEN" | "PRIVATE";
    spotsLeft: number;
    mine: boolean;
    joinable: boolean;
  }[];
  suggestions: { start: string; label: string }[];
  busy: { s: string; e: string; mine?: boolean; blocked?: boolean; people?: number; privacy?: string }[];
};

const toBusy = (d: SaunaDay): Busy[] =>
  d.busy.map((b) => ({ ...b, startsAt: new Date(b.s), endsAt: new Date(b.e) }));

export type SaunaPlanOption = {
  id: string;
  name: string;
  kind: string;
  fullCents: number;
  saleCents: number | null;
  note: string; // "5 sessions · $20 each" / "Unlimited · renews monthly"
  // A member-only add-on (only shown to members who qualify).
  memberOnly?: boolean;
};

export type SaunaAccess = {
  // Unlimited sauna plans, with the days each covers.
  unlimited: { name: string; coverage: Coverage }[];
  credits: number;
  // Class memberships with N sauna sessions a month included.
  included: {
    name: string;
    perMonth: number;
    leftByMonth: Record<string, number>;
    coverage: Coverage;
  }[];
};

export function SaunaBooker({
  days,
  access,
  plans,
  needsWaiver,
  waiverText,
  memberName,
  maxPeople,
  capacity,
  cancelHours,
  initialSlot,
  initialMinutes,
  justPurchased,
  rules,
  nowIso,
}: {
  days: SaunaDay[];
  access: SaunaAccess;
  plans: SaunaPlanOption[];
  // Not signed the sauna waiver yet → it pops up before their first booking.
  needsWaiver: boolean;
  waiverText: string;
  memberName: string;
  maxPeople: number;
  capacity: number;
  cancelHours: number;
  initialSlot: string | null;
  initialMinutes?: number | null;
  justPurchased: boolean;
  // Sauna hours/rules and the studio's "now", to check any typed time.
  rules: SaunaSettings;
  nowIso: string;
}) {
  const router = useRouter();
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  // Session length (e.g. 30 or 45 minutes).
  const lengths = rules.lengths;
  const [minutes, setMinutes] = useState(
    initialMinutes && lengths.includes(initialMinutes) ? initialMinutes : lengths[0]
  );
  // Free start times for each day at the chosen length.
  const free = useMemo(() => {
    const out: Record<string, { start: string; label: string }[]> = {};
    for (const d of days) {
      out[d.day] = daySummary(d.day, rules, toBusy(d), now, false, minutes).suggestions.map((x) => ({
        start: x.toISOString(),
        label: clockLabel(x),
      }));
    }
    return out;
  }, [days, rules, now, minutes]);
  const openCount = (d: SaunaDay) =>
    (free[d.day]?.length ?? 0) + d.sessions.filter((x) => x.joinable).length;
  const firstOpenDay = days.find((d) => openCount(d) > 0)?.day ?? days[0]?.day;
  const initialDay = (initialSlot && days.find((d) => initialSlot.startsWith(d.day))?.day) || firstOpenDay;
  const [day, setDay] = useState(initialDay);
  const [slot, setSlot] = useState<string | null>(initialSlot);
  const [typed, setTyped] = useState("");
  const [people, setPeople] = useState(1);
  // Private or open — asked for a new session; joining is always open.
  const [privacy, setPrivacy] = useState<"PRIVATE" | "OPEN" | null>(null);
  const [guestNames, setGuestNames] = useState("");
  const [signed, setSigned] = useState(!needsWaiver);
  // Read by book() right after signing (before the screen re-renders).
  const signedRef = useRef(!needsWaiver);
  const [showWaiver, setShowWaiver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [pending, start] = useTransition();
  const panelRef = useRef<HTMLDivElement>(null);

  const current = days.find((d) => d.day === day);
  const suggestions = (current && free[current.day]) || [];

  // The chosen time, re-checked against the day's bookings.
  const chosen = useMemo(() => {
    if (!slot) return null;
    const d = days.find((x) => slot.startsWith(x.day));
    if (!d) return null;
    const startDate = new Date(slot);
    const r = checkStart(startDate, rules, toBusy(d), now, { privacy: "OPEN", minutes });
    const asNew = checkStart(startDate, rules, toBusy(d), now, { privacy: "PRIVATE", minutes });
    if (!r.ok && !asNew.ok) return null;
    const joining = r.ok && r.joining;
    // Joining an open session = its length.
    const len = joining && r.ok ? r.minutes : minutes;
    const end = new Date(startDate.getTime() + len * 60000);
    return {
      start: slot,
      d,
      range: rangeLabel(startDate, end),
      minutes: len,
      joining,
      spotsLeft: r.ok ? r.spotsLeft : rules.capacity,
    };
  }, [slot, days, rules, now, minutes]);

  // Live check of a typed time ("7:20").
  const typedCheck = useMemo(() => {
    if (!typed || !current) return null;
    const startDate = new Date(`${current.day}T${typed}:00Z`);
    if (isNaN(startDate.getTime())) return null;
    const busy = toBusy(current);
    const r = checkStart(startDate, rules, busy, now, { privacy: "OPEN", minutes });
    const asNew = checkStart(startDate, rules, busy, now, { privacy: "PRIVATE", minutes });
    const ok = asNew.ok || (r.ok && r.joining);
    const len = !asNew.ok && r.ok && r.joining ? r.minutes : minutes;
    const end = new Date(startDate.getTime() + len * 60000);
    const next = ok ? null : nextFreeStart(startDate, rules, busy, now, false, minutes);
    return {
      ok,
      iso: startDate.toISOString(),
      range: rangeLabel(startDate, end),
      joining: !asNew.ok && r.ok && r.joining,
      reason: ok ? "" : (asNew.ok ? "" : (asNew as any).reason),
      next: next ? { iso: next.toISOString(), label: clockLabel(next) } : null,
    };
  }, [typed, current, rules, now, minutes]);

  function choose(iso: string) {
    setSlot(iso);
    setPrivacy(null);
    setPeople(1);
    setError(null);
    setBooked(null);
  }

  // Bring the confirm step into view when a time is picked.
  useEffect(() => {
    if (slot) panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [slot]);

  // Joining someone's open session vs. booking an empty time.
  const joining = Boolean(chosen?.joining);
  const maxHere = joining ? Math.min(maxPeople, chosen?.spotsLeft ?? 1) : maxPeople;
  const needPrivacyChoice = Boolean(chosen) && !joining && privacy === null;

  // What this booking costs and whether they can cover it.
  const month = chosen?.start.slice(0, 7) ?? "";
  const monthName = chosen
    ? new Date(chosen.start).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" })
    : "";
  // Only plans that cover the chosen day count (a cancelled or paused
  // membership stops covering days after it ends).
  const day0 = chosen ? new Date(chosen.start) : null;
  const onDay = (c: Coverage) => !day0 || coversOn(c, day0);
  const unl = access.unlimited.find((u) => onDay(u.coverage)) ?? null;
  const unlimitedName = unl?.name ?? null;
  const inc = unlimitedName
    ? null
    : access.included.find(
        (m) => onDay(m.coverage) && (m.leftByMonth[month] ?? m.perMonth) > 0
      ) ?? null;
  const selfCovered = Boolean(unlimitedName || inc);
  // A plan they have that doesn't reach this day — say why.
  const gapPlan =
    day0 && !selfCovered
      ? [...access.unlimited, ...access.included].find((x) => !coversOn(x.coverage, day0)) ?? null
      : null;
  const need = selfCovered ? people - 1 : people;
  const covered = need <= access.credits;
  const selfLine = unlimitedName
    ? `Included in your ${unlimitedName}`
    : inc
    ? (inc.leftByMonth[month] ?? inc.perMonth) === 1
      ? `Uses your ${inc.perMonth === 1 ? "" : "last "}included sauna session for ${monthName} (${inc.name})`
      : `Uses 1 of your ${inc.leftByMonth[month] ?? inc.perMonth} included sauna sessions left for ${monthName} (${inc.name})`
    : null;
  const payLine = !covered
    ? null
    : selfLine
    ? need === 0
      ? selfLine
      : `${selfLine} · ${need} guest session${need === 1 ? "" : "s"} from your ${access.credits} left`
    : `Uses ${need} of your ${access.credits} sauna session${access.credits === 1 ? "" : "s"}`;
  const usedUpIncluded =
    !selfCovered && !gapPlan && access.included.length > 0 ? access.included[0] : null;

  function book() {
    if (!slot) return;
    // First time: sign the waiver, then the booking continues.
    if (!signedRef.current) {
      setShowWaiver(true);
      return;
    }
    setError(null);
    start(async () => {
      const res = await bookMySauna({
        startsAt: slot,
        minutes: chosen?.minutes ?? minutes,
        people,
        guestNames,
        privacy: joining ? "OPEN" : privacy ?? "PRIVATE",
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setBooked(
        chosen ? `${chosen.d.weekday}, ${chosen.d.date} · ${chosen.range} (${chosen.minutes} min)` : "your time"
      );
      setSlot(null);
      router.refresh();
    });
  }

  if (days.every((d) => d.hours.length === 0)) {
    return (
      <div className="card p-6 text-center text-sm text-ink-500">
        No sauna times are open in the next few days. Check back soon!
      </div>
    );
  }

  return (
    <div>
      {showWaiver && (
        <SaunaWaiverDialog
          waiverText={waiverText}
          defaultName={memberName}
          onClose={() => setShowWaiver(false)}
          onSigned={() => {
            signedRef.current = true;
            setSigned(true);
            setShowWaiver(false);
            // Carry on with the booking they started (if any).
            if (slot) book();
            else router.refresh();
          }}
        />
      )}
      {!signed && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay-300 bg-clay-100/60 px-4 py-3 text-sm text-ink-800">
          <span>📝 Before your first session, please read and sign our sauna waiver.</span>
          <button type="button" onClick={() => setShowWaiver(true)} className="btn-secondary text-xs">
            Read &amp; sign
          </button>
        </div>
      )}
      {justPurchased && !booked && (
        <div className="mb-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          Thank you — your sauna plan is active!{" "}
          {slot ? "Confirm your time below to finish booking." : "Pick a time to book."}
        </div>
      )}
      {booked && (
        <div
          role="status"
          className="mb-4 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800"
        >
          🎉 <b>You&apos;re booked</b> for {booked}. It&apos;s in your upcoming sessions,
          and we&apos;ve emailed you a confirmation.
        </div>
      )}

      {/* Days */}
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-ink-500">
        1. Pick a day
      </h2>
      <div className="scroll-nav -mx-4 gap-2 px-4 pb-2">
        {days.map((d) => {
          const open = openCount(d);
          const active = d.day === day;
          return (
            <button
              key={d.day}
              type="button"
              onClick={() => {
                setDay(d.day);
                setSlot(null);
                setTyped("");
                setShowAll(false);
                setError(null);
              }}
              aria-pressed={active}
              className={`flex w-[4.5rem] shrink-0 flex-col items-center rounded-2xl border px-2 py-2 text-center transition ${
                active
                  ? "border-brand-500 bg-brand-500 text-white"
                  : open > 0
                  ? "border-ink-200 bg-white text-ink-800 hover:border-brand-300"
                  : "border-ink-100 bg-ink-50 text-ink-400"
              }`}
            >
              <span className="text-[11px] font-medium uppercase tracking-wide">
                {d.relative ?? d.weekday}
              </span>
              <span className="text-sm font-semibold">{d.date}</span>
              <span className={`mt-0.5 text-[10px] ${active ? "text-white/85" : ""}`}>
                {d.hours.length === 0 ? "Closed" : open === 0 ? "Full" : "Open"}
              </span>
            </button>
          );
        })}
      </div>

      {/* Times */}
      <h2 className="mb-2 mt-5 text-sm font-semibold uppercase tracking-wide text-ink-500">
        2. Pick a time
      </h2>
      {!current || current.hours.length === 0 ? (
        <p className="rounded-xl bg-ink-50 px-4 py-3 text-sm text-ink-500">
          The sauna is closed this day.
        </p>
      ) : (
        <div className="space-y-4">
          {lengths.length > 1 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">
                How long?
              </p>
              <div className="flex gap-2" role="radiogroup" aria-label="Session length">
                {lengths.map((n) => (
                  <button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={minutes === n}
                    onClick={() => {
                      setMinutes(n);
                      setError(null);
                      // Keep a picked time only if it still fits.
                      if (slot) {
                        const d = days.find((x) => slot.startsWith(x.day));
                        const at = new Date(slot);
                        const fits =
                          d &&
                          (checkStart(at, rules, toBusy(d), now, { privacy: "PRIVATE", minutes: n }).ok ||
                            checkStart(at, rules, toBusy(d), now, { privacy: "OPEN", minutes: n }).ok);
                        if (!fits) setSlot(null);
                      }
                    }}
                    className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                      minutes === n
                        ? "border-brand-600 bg-brand-600 text-white shadow-btn"
                        : "border-ink-200 bg-white text-ink-800 hover:border-brand-400 hover:bg-brand-50"
                    }`}
                  >
                    {n} minutes
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="text-sm text-ink-600">
            <b>Open</b> {current.hours.join(" · ")}
            {lengths.length === 1 ? ` · ${lengths[0]}-minute sessions` : ""}
          </p>

          {current.sessions.some((x) => x.joinable) && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">
                🤝 Join an open session
              </p>
              <div className="flex flex-wrap gap-2">
                {current.sessions
                  .filter((x) => x.joinable)
                  .map((x) => (
                    <button
                      key={x.start}
                      type="button"
                      onClick={() => choose(x.start)}
                      aria-pressed={slot === x.start}
                      className={`rounded-xl border px-3 py-2 text-left text-sm font-semibold transition ${
                        slot === x.start
                          ? "border-brand-600 bg-brand-600 text-white"
                          : "border-clay-300 bg-clay-100/60 text-ink-800 hover:border-brand-400"
                      }`}
                    >
                      {x.range}
                      <span className={`block text-[11px] font-medium ${slot === x.start ? "text-white/90" : "text-ink-600"}`}>
                        Open · {x.minutes} min · {x.spotsLeft} spot{x.spotsLeft === 1 ? "" : "s"} left
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">
              Available start times{lengths.length > 1 ? ` for ${minutes} minutes` : ""}
            </p>
            {suggestions.length === 0 ? (
              <p className="text-sm text-ink-500">No more open times this day — try another day.</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                {(showAll ? suggestions : suggestions.slice(0, 12)).map((x) => {
                  const selected = slot === x.start;
                  return (
                    <button
                      key={x.start}
                      type="button"
                      onClick={() => choose(x.start)}
                      aria-pressed={selected}
                      className={`rounded-xl border px-2 py-2.5 text-sm font-semibold transition ${
                        selected
                          ? "border-brand-600 bg-brand-600 text-white shadow-btn"
                          : "border-ink-200 bg-white text-ink-800 hover:border-brand-400 hover:bg-brand-50"
                      }`}
                    >
                      {x.label}
                    </button>
                  );
                })}
              </div>
            )}
            {suggestions.length > 12 && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="mt-2 text-xs font-medium text-brand-600 hover:underline"
              >
                {showAll ? "Show fewer" : `Show all ${suggestions.length} times`}
              </button>
            )}
          </div>

          <div className="rounded-xl border border-ink-200 bg-white p-3">
            <label className="text-sm font-medium text-ink-800" htmlFor="sauna-own-time">
              Or pick your own start time
            </label>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <input
                id="sauna-own-time"
                type="time"
                step={60}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="input w-36"
              />
              {typedCheck?.ok && (
                <button type="button" onClick={() => choose(typedCheck.iso)} className="btn-primary text-sm">
                  Choose {typedCheck.range}
                </button>
              )}
            </div>
            {typedCheck && (
              <p className={`mt-1.5 text-sm ${typedCheck.ok ? "text-green-700" : "text-red-600"}`} role="status">
                {typedCheck.ok
                  ? typedCheck.joining
                    ? `✓ ${typedCheck.range} — that's an open session you can join.`
                    : `✓ ${typedCheck.range} is free.`
                  : `✕ ${typedCheck.reason}`}
                {!typedCheck.ok && typedCheck.next && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={() => {
                        setTyped(typedCheck.next!.iso.slice(11, 16));
                        choose(typedCheck.next!.iso);
                      }}
                      className="font-semibold text-brand-700 underline"
                    >
                      Next open time: {typedCheck.next.label}
                    </button>
                  </>
                )}
              </p>
            )}
            <p className="mt-1 text-xs text-ink-500">
              Any time within open hours works — we keep {rules.bufferMinutes} minutes between
              sessions.
            </p>
          </div>

          {current.sessions.some((x) => !x.joinable) && (
            <p className="text-xs text-ink-500">
              Already booked:{" "}
              {current.sessions
                .filter((x) => !x.joinable)
                .map((x) => `${x.range}${x.mine ? " (yours)" : ""}`)
                .join(" · ")}
            </p>
          )}
        </div>
      )}

      {/* Confirm */}
      {chosen && (
        <div ref={panelRef} className="card mt-5 scroll-mt-24 border-brand-200 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-500">
            3. Confirm
          </h2>
          <p className="mt-1 text-lg font-semibold">
            {chosen.d.weekday}, {chosen.d.date} · {chosen.range}
          </p>
          <p className="text-sm text-ink-600">{chosen.minutes}-minute session</p>

          {joining ? (
            <p className="mt-3 rounded-xl bg-clay-100/60 px-3 py-2 text-sm text-ink-700">
              🤝 <b>Open session</b> — another member is going at this time. You&apos;re
              joining them ({chosen.spotsLeft} of {capacity} spots left).
            </p>
          ) : (
            <fieldset className="mt-4">
              <legend className="mb-2 text-sm font-medium text-ink-800">
                How would you like this session?
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  {
                    v: "PRIVATE" as const,
                    title: "🔒 Private",
                    text: "The sauna is all yours (plus any guests you bring). No one else can book this time.",
                  },
                  {
                    v: "OPEN" as const,
                    title: "🤝 Open",
                    text: `Other members can join you, up to ${capacity} people. Great for connecting!`,
                  },
                ].map((o) => (
                  <label
                    key={o.v}
                    className="flex cursor-pointer gap-2 rounded-xl border border-ink-200 p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50"
                  >
                    <input
                      type="radio"
                      name="sauna-privacy"
                      checked={privacy === o.v}
                      onChange={() => setPrivacy(o.v)}
                      className="mt-1"
                    />
                    <span>
                      <span className="font-semibold text-ink-900">{o.title}</span>
                      <span className="mt-0.5 block text-xs text-ink-600">{o.text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {maxHere > 1 && (
            <div className="mt-4">
              <label className="label" htmlFor="sauna-people">
                Who&apos;s coming?
              </label>
              <select
                id="sauna-people"
                className="input w-auto"
                value={people}
                onChange={(e) => setPeople(Number(e.target.value))}
              >
                {Array.from({ length: maxHere }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "Just me" : `Me + ${n - 1} guest${n === 2 ? "" : "s"}`}
                  </option>
                ))}
              </select>
              {people > 1 && (
                <>
                  <input
                    className="input mt-2"
                    placeholder="Guest name(s) — optional"
                    value={guestNames}
                    onChange={(e) => setGuestNames(e.target.value)}
                    aria-label="Guest names"
                  />
                  <p className="mt-1 text-xs text-ink-500">
                    Each guest uses one sauna session.
                  </p>
                </>
              )}
            </div>
          )}

          {payLine ? (
            <p className="mt-3 text-sm text-ink-700">✓ {payLine}</p>
          ) : (
            <div className="mt-4">
              <p className="text-sm font-medium text-ink-800">
                {gapPlan && day0
                  ? `Your ${gapPlan.name} ${coverageGap(gapPlan.coverage, day0)}, so it doesn't cover this day. To book it, choose one:`
                  : usedUpIncluded
                  ? `You've used your ${usedUpIncluded.perMonth} included sauna session${usedUpIncluded.perMonth === 1 ? "" : "s"} for ${monthName}. To book more, choose one — we'll bring you right back:`
                  : access.credits > 0 || selfCovered
                  ? "You need more sauna sessions for this booking — choose one:"
                  : "Choose how you'd like to pay — we'll bring you right back to finish booking:"}
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {plans.map((p) => (
                  <div
                    key={p.id}
                    className={`flex flex-col rounded-2xl border p-3 ${
                      p.saleCents != null ? "border-clay-300 ring-1 ring-clay-300" : "border-ink-200"
                    }`}
                  >
                    <div className="font-semibold leading-tight">{p.name}</div>
                    {p.memberOnly && (
                      <span className="badge mt-1 w-fit bg-brand-50 text-brand-700">✨ Members only</span>
                    )}
                    <PriceTag
                      fullCents={p.fullCents}
                      saleCents={p.saleCents}
                      per={p.kind === "UNLIMITED" ? "/month" : undefined}
                      size="md"
                      className="mt-1"
                    />
                    <p className="mt-0.5 text-xs text-ink-500">{p.note}</p>
                    <div className="mt-3">
                      <BuyButton
                        planId={p.id}
                        returnTo={`/sauna?slot=${encodeURIComponent(chosen.start)}&len=${chosen.minutes}`}
                        label="Choose"
                        className="btn-primary w-full text-sm"
                      />
                    </div>
                  </div>
                ))}
                {plans.length === 0 && (
                  <p className="text-sm text-ink-500">
                    Sauna plans aren&apos;t available online yet — please ask the studio.
                  </p>
                )}
              </div>
            </div>
          )}

          {!signed && payLine && (
            <p className="mt-4 rounded-xl bg-clay-100/60 px-3 py-2 text-sm text-ink-700">
              📝 First time? You&apos;ll read and sign our sauna waiver when you tap Book — it
              only takes a minute, and you only do it once.
            </p>
          )}

          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          {payLine && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                id="sauna-book-btn"
                type="button"
                className="btn-primary px-6"
                disabled={pending || needPrivacyChoice}
                onClick={book}
              >
                {pending ? "Booking…" : signed ? "Book this time" : "Sign waiver & book"}
              </button>
              <button
                type="button"
                className="btn-ghost text-sm"
                onClick={() => setSlot(null)}
              >
                Pick another time
              </button>
            </div>
          )}
          {cancelHours > 0 && (
            <p className="mt-3 text-xs text-ink-500">
              Plans change? Cancel up to {cancelHours} hour{cancelHours === 1 ? "" : "s"} before
              and you&apos;ll get your session back.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
