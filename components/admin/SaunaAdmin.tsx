"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormState, useFormStatus } from "react-dom";
import {
  addSaunaBlock,
  deleteSaunaBlock,
  saveSaunaSettingsForm,
  setSaunaBookingStatus,
  staffBookSauna,
  staffCancelSauna,
} from "@/app/actions/sauna";
import { DAY_NAMES, MAX_WINDOWS, type SaunaSettings } from "@/lib/saunaShared";
import { SAUNA_PROGRAMS } from "@/lib/saunaPrograms";

function Submit({ label, pendingLabel = "Saving…" }: { label: string; pendingLabel?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="btn-primary text-sm">
      {pending ? pendingLabel : label}
    </button>
  );
}

function Num({
  name,
  label,
  defaultValue,
  min,
  max,
  suffix,
  hint,
}: {
  name: string;
  label: string;
  defaultValue: number;
  min: number;
  max: number;
  suffix?: string;
  hint?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={`sauna-${name}`}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          id={`sauna-${name}`}
          name={name}
          type="number"
          min={min}
          max={max}
          defaultValue={defaultValue}
          className="input w-24"
        />
        {suffix && <span className="text-sm text-ink-500">{suffix}</span>}
      </div>
      {hint && <p className="mt-1 text-xs text-ink-500">{hint}</p>}
    </div>
  );
}

// ---- Settings ---------------------------------------------------------------

export function SaunaSettingsForm({ settings }: { settings: SaunaSettings }) {
  const [state, action] = useFormState(saveSaunaSettingsForm, {} as { ok?: boolean; error?: string });
  // Each day: up to 4 open-hours windows (none = closed).
  const [hours, setHours] = useState(settings.hours.map((h) => h.windows.map((w) => ({ ...w }))));
  const setWin = (day: number, n: number, key: "open" | "close", value: string) =>
    setHours((all) =>
      all.map((list, i) => (i === day ? list.map((w, j) => (j === n ? { ...w, [key]: value } : w)) : list))
    );
  const addWin = (day: number) =>
    setHours((all) =>
      all.map((list, i) => {
        if (i !== day || list.length >= MAX_WINDOWS) return list;
        const last = list[list.length - 1];
        // Start a new window an hour after the last one ends, by default.
        const startH = last ? Math.min(22, Number(last.close.slice(0, 2)) + 1) : 9;
        const pad = (n: number) => String(n).padStart(2, "0");
        return [...list, { open: `${pad(startH)}:00`, close: `${pad(Math.min(23, startH + 2))}:00` }];
      })
    );
  const removeWin = (day: number, n: number) =>
    setHours((all) => all.map((list, i) => (i === day ? list.filter((_, j) => j !== n) : list)));
  return (
    <form action={action} className="space-y-5">
      <label className="flex items-start gap-2 rounded-xl border border-brand-200 bg-brand-50 p-3">
        <input type="checkbox" name="enabled" defaultChecked={settings.enabled} className="mt-1" />
        <span>
          <span className="font-semibold text-ink-900">Sauna booking is on</span>
          <span className="block text-xs text-ink-600">
            Members see a “Sauna” tab in their account and can book times.
          </span>
        </span>
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="sauna-name">
            Name members see
          </label>
          <input id="sauna-name" name="name" defaultValue={settings.name} className="input" />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="sauna-description">
            Short description
          </label>
          <textarea
            id="sauna-description"
            name="description"
            defaultValue={settings.description}
            className="input min-h-[70px]"
          />
        </div>
      </div>

      <fieldset className="rounded-xl border border-ink-200 p-3">
        <legend className="px-1 text-sm font-semibold text-ink-800">Sunlighten health programs</legend>
        <p className="mb-2 text-xs text-ink-500">
          Members choose one when they book (or “Just sauna”). The program sets the session
          length. Each uses one session.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {SAUNA_PROGRAMS.map((p) => {
            const cur = settings.programs.find((x) => x.key === p.key);
            return (
              <div key={p.key} className="flex items-center justify-between gap-2 rounded-lg bg-ink-50 px-3 py-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name={`prog-${p.key}-on`} defaultChecked={cur?.enabled ?? true} />
                  <span>
                    {p.emoji} {p.name}
                  </span>
                </label>
                <span className="flex items-center gap-1 text-sm text-ink-500">
                  <input
                    type="number"
                    name={`prog-${p.key}-min`}
                    min={10}
                    max={180}
                    defaultValue={cur?.minutes ?? p.minutes}
                    className="input w-20 px-2 py-1"
                    aria-label={`${p.name} minutes`}
                  />
                  min
                </span>
              </div>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="sauna-lengths">
            Session lengths
          </label>
          <div className="flex items-center gap-2">
            <input
              id="sauna-lengths"
              name="lengths"
              defaultValue={settings.lengths.join(", ")}
              className="input w-28"
              inputMode="numeric"
            />
            <span className="text-sm text-ink-500">min</span>
          </div>
          <p className="mt-1 text-xs text-ink-500">
            For “Just sauna” (no program), e.g. “30, 45”. Each uses one session.
          </p>
        </div>
        <Num
          name="bufferMinutes"
          label="Time between sessions"
          defaultValue={settings.bufferMinutes}
          min={0}
          max={120}
          suffix="min"
          hint="To wipe down, restock towels and reheat."
        />
        <Num
          name="capacity"
          label="Sauna holds"
          defaultValue={settings.capacity}
          min={1}
          max={8}
          suffix="people"
          hint="Open sessions fill up to this. A private booking takes the whole sauna."
        />
        <Num
          name="maxPeople"
          label="People per booking"
          defaultValue={settings.maxPeople}
          min={1}
          max={8}
          hint="The member + guests. 1 = just the member. Each guest uses a session."
        />
        <Num name="bookAheadDays" label="Book up to" defaultValue={settings.bookAheadDays} min={1} max={60} suffix="days ahead" />
        <Num name="minNoticeMinutes" label="Book at least" defaultValue={settings.minNoticeMinutes} min={0} max={1440} suffix="min ahead" />
        <Num
          name="cancelHours"
          label="Free cancellation"
          defaultValue={settings.cancelHours}
          min={0}
          max={72}
          suffix="hrs before"
          hint="Cancel later than this and the session isn't returned."
        />
        <Num
          name="dailyLimit"
          label="Sessions per member per day"
          defaultValue={settings.dailyLimit}
          min={0}
          max={10}
          hint="0 = no limit."
        />
      </div>

      <fieldset>
        <legend className="label">Sauna hours</legend>
        <div className="divide-y divide-ink-100 rounded-xl border border-ink-200">
          {DAY_NAMES.map((d, i) => (
            <div key={d} className="flex flex-wrap items-start gap-3 px-3 py-2.5">
              <span className="w-24 pt-1.5 text-sm font-medium">{d}</span>
              <div className="flex-1 space-y-1.5">
                {hours[i].length === 0 && (
                  <span className="inline-block pt-1.5 text-sm text-ink-500">Closed</span>
                )}
                {hours[i].map((w, n) => (
                  <span key={n} className="flex flex-wrap items-center gap-2 text-sm">
                    <input
                      type="time"
                      name={`win-${i}-${n}-open`}
                      value={w.open}
                      onChange={(e) => setWin(i, n, "open", e.target.value)}
                      className="input w-32 px-2 py-1.5"
                      aria-label={`${d} window ${n + 1} opens`}
                    />
                    to
                    <input
                      type="time"
                      name={`win-${i}-${n}-close`}
                      value={w.close}
                      onChange={(e) => setWin(i, n, "close", e.target.value)}
                      className="input w-32 px-2 py-1.5"
                      aria-label={`${d} window ${n + 1} closes`}
                    />
                    <button
                      type="button"
                      onClick={() => removeWin(i, n)}
                      className="text-xs font-medium text-ink-500 hover:text-red-600"
                      aria-label={`Remove ${d} window ${n + 1}`}
                    >
                      ✕ Remove
                    </button>
                  </span>
                ))}
                {hours[i].length < MAX_WINDOWS && (
                  <button
                    type="button"
                    onClick={() => addWin(i)}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    + Add {hours[i].length === 0 ? "open hours" : "another time window"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-1 text-xs text-ink-500">
          Up to {MAX_WINDOWS} time windows a day (e.g. 6–9 AM, 11 AM–1 PM, 4–8 PM). Members can
          start a session at any time inside a window, as long as it ends by the window&apos;s
          closing time and keeps the time-between-sessions gap from other bookings. Remove
          every window to close the sauna that day.
        </p>
      </fieldset>

      <div>
        <label className="label" htmlFor="sauna-waiver">
          Liability waiver (members sign once, before their first session)
        </label>
        <textarea
          id="sauna-waiver"
          name="waiverText"
          defaultValue={settings.waiverText}
          className="input min-h-[220px] text-sm"
        />
        <p className="mt-1 text-xs text-ink-500">
          Members sign this together with the guidelines below and your cancellation policy
          (written from the “Free cancellation” setting). Health points follow Sunlighten&apos;s
          published contraindications — we recommend having an attorney review the final wording.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="sauna-waiver-email">
          Email each signed waiver to
        </label>
        <input
          id="sauna-waiver-email"
          name="waiverEmail"
          type="email"
          defaultValue={settings.waiverEmail}
          className="input"
        />
      </div>
      <div>
        <label className="label" htmlFor="sauna-guidelines">
          Safety guidelines (members agree once, before their first session)
        </label>
        <textarea
          id="sauna-guidelines"
          name="guidelines"
          defaultValue={settings.guidelines}
          className="input min-h-[150px] text-sm"
        />
      </div>

      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <div className="flex items-center gap-3">
        <Submit label="Save sauna settings" />
        {state?.ok && <span className="text-sm text-green-700">Saved ✓</span>}
      </div>
    </form>
  );
}

// ---- Book for a member ------------------------------------------------------

export type AdminSlotDay = {
  day: string;
  label: string;
  hours: string; // "6:00 – 9:00 AM · 4:00 – 8:00 PM"
  // Start times ("HH:MM") a new session fits, for each session length.
  times: Record<number, { time: string; label: string }[]>;
  // Open sessions a member can be added to.
  open: {
    time: string;
    range: string;
    minutes: number;
    program: string | null; // "💧 Detoxification"
    host: string | null;
    spotsLeft: number;
  }[];
};

export function SaunaStaffBookForm({
  members,
  days,
  maxPeople,
  lengths,
  programs,
}: {
  members: {
    id: string;
    name: string;
    credits: number;
    unlimited: boolean;
    included: string | null;
  }[];
  days: AdminSlotDay[];
  maxPeople: number;
  lengths: number[];
  programs: { key: string; name: string; minutes: number }[];
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [program, setProgram] = useState("");
  const [justMinutes, setMinutes] = useState(lengths[0]);
  const prog = programs.find((p) => p.key === program);
  const minutes = prog ? prog.minutes : justMinutes;
  const [day, setDay] = useState(
    days.find((d) => (d.times[lengths[0]] ?? []).length > 0 || d.open.length > 0)?.day ?? days[0]?.day
  );
  const [time, setTime] = useState("");
  // Joining an open session (its start time), or booking a new one.
  const [joinAt, setJoinAt] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<"PRIVATE" | "OPEN">("PRIVATE");
  const [showAll, setShowAll] = useState(false);
  const [memberId, setMemberId] = useState("");
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await staffBookSauna(prev, fd);
      if ("ok" in res && res.ok) {
        ref.current?.reset();
        setMemberId("");
        setTime("");
        setJoinAt(null);
      }
      return res;
    },
    {} as { ok?: boolean; error?: string }
  );
  const current = days.find((d) => d.day === day);
  const times = current?.times[minutes] ?? [];
  const joined = joinAt ? current?.open.find((o) => o.time === joinAt) ?? null : null;
  const m = members.find((x) => x.id === memberId);
  const pick = (t: string) => {
    setTime(t);
    setJoinAt(null);
  };
  const chip = (on: boolean) =>
    `rounded-lg border px-2 py-1.5 text-sm font-semibold transition ${
      on
        ? "border-brand-600 bg-brand-600 text-white"
        : "border-ink-200 bg-white text-ink-800 hover:border-brand-400 hover:bg-brand-50"
    }`;

  return (
    <form ref={ref} action={action} className="space-y-4">
      <div>
        <label className="label" htmlFor="sauna-book-member">
          Member
        </label>
        <select
          id="sauna-book-member"
          name="userId"
          className="input"
          value={memberId}
          onChange={(e) => setMemberId(e.target.value)}
          required
        >
          <option value="">Choose a member…</option>
          {members.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
              {x.unlimited
                ? " · Unlimited"
                : [x.included, x.credits > 0 ? `${x.credits} left` : null]
                    .filter(Boolean)
                    .map((t) => ` · ${t}`)
                    .join("")}
            </option>
          ))}
        </select>
        {m && !m.unlimited && !m.included && m.credits === 0 && (
          <p className="mt-1 text-xs text-amber-700">
            No sauna sessions on their account — tick “Complimentary” or add a plan
            to their profile first.
          </p>
        )}
      </div>

      <div>
        <label className="label" htmlFor="sauna-book-day">
          Day
        </label>
        <select
          id="sauna-book-day"
          className="input"
          value={day}
          onChange={(e) => {
            setDay(e.target.value);
            setTime("");
            setJoinAt(null);
            setShowAll(false);
          }}
        >
          {days.map((d) => (
            <option key={d.day} value={d.day}>
              {d.label}
              {d.open.length > 0 ? ` · ${d.open.length} open session${d.open.length === 1 ? "" : "s"}` : ""}
            </option>
          ))}
        </select>
        {current && (
          <p className="mt-1 text-xs text-ink-500">Sauna hours: {current.hours || "closed this day"}</p>
        )}
      </div>

      {/* New session */}
      <div className="rounded-xl border border-ink-200 p-3">
        <p className="text-sm font-semibold text-ink-900">Book a new session</p>
        {programs.length > 0 && (
          <div className="mt-2">
            <label className="label" htmlFor="sauna-book-program">
              Health program
            </label>
            <select
              id="sauna-book-program"
              className="input"
              value={program}
              onChange={(e) => {
                setProgram(e.target.value);
                setTime("");
                setJoinAt(null);
              }}
            >
              <option value="">Just sauna (no program)</option>
              {programs.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name} — {p.minutes} min
                </option>
              ))}
            </select>
          </div>
        )}
        {!prog && lengths.length > 1 && (
          <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Length">
            {lengths.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={justMinutes === n}
                onClick={() => {
                  setMinutes(n);
                  setTime("");
                  setJoinAt(null);
                }}
                className={chip(justMinutes === n)}
              >
                {n} min
              </button>
            ))}
          </div>
        )}

        <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-500">
          Available start times · {minutes} min
        </p>
        {times.length === 0 ? (
          <p className="mt-1 text-sm text-ink-500">No times left for a {minutes}-minute session this day.</p>
        ) : (
          <>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {(showAll ? times : times.slice(0, 12)).map((o) => (
                <button
                  key={o.time}
                  type="button"
                  aria-pressed={!joinAt && time === o.time}
                  onClick={() => pick(o.time)}
                  className={`${chip(!joinAt && time === o.time)} whitespace-nowrap px-1 text-xs`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {times.length > 12 && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="mt-1.5 text-xs font-medium text-brand-600 hover:underline"
              >
                {showAll ? "Show fewer" : `Show all ${times.length} times`}
              </button>
            )}
          </>
        )}
        <div className="mt-2 flex items-center gap-2 text-sm">
          <label htmlFor="sauna-book-time" className="text-xs text-ink-500">
            Or type a time:
          </label>
          <input
            id="sauna-book-time"
            type="time"
            step={60}
            value={joinAt ? "" : time}
            onChange={(e) => pick(e.target.value)}
            className="input w-32 px-2 py-1"
          />
        </div>
        <div className="mt-3">
          <span className="label">Private or open?</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(["PRIVATE", "OPEN"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={privacy === v}
                onClick={() => setPrivacy(v)}
                className={chip(privacy === v && !joinAt)}
              >
                {v === "PRIVATE" ? "🔒 Private" : "🤝 Open to others"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Open sessions */}
      <div className="rounded-xl border border-clay-300 bg-clay-100/40 p-3">
        <p className="text-sm font-semibold text-ink-900">🤝 Or add them to an open session</p>
        {!current || current.open.length === 0 ? (
          <p className="mt-1 text-sm text-ink-500">No open sessions with room this day.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {current.open.map((o) => {
              const on = joinAt === o.time;
              return (
                <li
                  key={o.time}
                  className={`flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 ${
                    on ? "border-brand-500 ring-1 ring-brand-500" : "border-ink-200"
                  }`}
                >
                  <span className="min-w-0 text-sm">
                    <span className="block font-semibold">{o.range}</span>
                    <span className="block text-xs text-ink-700">
                      {o.program ?? "🧖‍♀️ Just sauna"} · {o.minutes} min
                    </span>
                    <span className="block text-xs text-ink-500">
                      {o.host ? `With ${o.host} · ` : ""}
                      {o.spotsLeft} spot{o.spotsLeft === 1 ? "" : "s"} left
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setJoinAt(on ? null : o.time);
                      setTime(on ? "" : o.time);
                    }}
                    className={on ? "btn-primary shrink-0 text-xs" : "btn-secondary shrink-0 text-xs"}
                  >
                    {on ? "✓ Selected" : "Add to this"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* What gets booked */}
      <input type="hidden" name="startsAt" value={day && time ? `${day}T${time}:00.000Z` : ""} />
      <input type="hidden" name="privacy" value={joinAt ? "OPEN" : privacy} />
      <input type="hidden" name="program" value={joinAt ? "" : program} />
      <input type="hidden" name="minutes" value={joinAt ? joined?.minutes ?? minutes : minutes} />

      {maxPeople > 1 && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="sauna-book-people">
              People
            </label>
            <select id="sauna-book-people" name="people" className="input">
              {Array.from({ length: maxPeople }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sauna-book-guests">
              Guest names
            </label>
            <input id="sauna-book-guests" name="guestNames" className="input" />
          </div>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm text-ink-700">
        <input type="checkbox" name="comp" />
        Complimentary (doesn&apos;t use a session)
      </label>

      {time && current && (
        <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-ink-800" role="status">
          <b>Booking:</b> {current.label} at{" "}
          {new Date(`${day}T${time}:00Z`).toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            timeZone: "UTC",
          })}{" "}
          ·{" "}
          {joined
            ? `joining the open ${joined.program ?? "session"}${joined.host ? ` with ${joined.host}` : ""}`
            : `${prog ? prog.name : "Just sauna"}, ${minutes} min · ${privacy === "OPEN" ? "open" : "private"}`}
        </p>
      )}
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.ok && <p className="text-sm text-green-700">Booked ✓ — they&apos;ve been emailed.</p>}
      <Submit label="Book sauna" pendingLabel="Booking…" />
    </form>
  );
}

// ---- Block time ---------------------------------------------------------------

export function SaunaBlockForm() {
  const ref = useRef<HTMLFormElement>(null);
  const [allDay, setAllDay] = useState(true);
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await addSaunaBlock(prev, fd);
      if ("ok" in res && res.ok) ref.current?.reset();
      return res;
    },
    {} as { ok?: boolean; error?: string }
  );
  return (
    <form ref={ref} action={action} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="sauna-block-date">
            Date
          </label>
          <input id="sauna-block-date" name="date" type="date" className="input" required />
        </div>
        <label className="mt-6 flex items-center gap-2 text-sm text-ink-700">
          <input
            type="checkbox"
            name="allDay"
            checked={allDay}
            onChange={(e) => setAllDay(e.target.checked)}
          />
          All day
        </label>
      </div>
      {!allDay && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="sauna-block-from">
              From
            </label>
            <input id="sauna-block-from" name="from" type="time" className="input" required />
          </div>
          <div>
            <label className="label" htmlFor="sauna-block-to">
              To
            </label>
            <input id="sauna-block-to" name="to" type="time" className="input" required />
          </div>
        </div>
      )}
      <div>
        <label className="label" htmlFor="sauna-block-reason">
          Reason (just for staff)
        </label>
        <input
          id="sauna-block-reason"
          name="reason"
          className="input"
          placeholder="e.g. Maintenance, holiday, private event"
        />
      </div>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      <Submit label="Block this time" />
    </form>
  );
}

export function DeleteBlockButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      type="button"
      disabled={pending}
      className="text-xs font-medium text-ink-500 hover:text-red-600"
      onClick={() =>
        start(async () => {
          await deleteSaunaBlock(id);
          router.refresh();
        })
      }
    >
      {pending ? "…" : "Remove"}
    </button>
  );
}

// ---- Per-booking actions ------------------------------------------------------

export function SaunaBookingActions({
  id,
  status,
  past,
  usesSession,
}: {
  id: string;
  status: string;
  past: boolean;
  usesSession: boolean;
}) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (fn: () => Promise<unknown>) =>
    start(async () => {
      await fn();
      router.refresh();
    });

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {past || status !== "BOOKED" ? (
        <>
          {(["ATTENDED", "NO_SHOW"] as const).map((s) => (
            <button
              key={s}
              type="button"
              disabled={pending}
              onClick={() => run(() => setSaunaBookingStatus(id, status === s ? "BOOKED" : s))}
              className={`badge ${
                status === s
                  ? s === "ATTENDED"
                    ? "bg-green-100 text-green-700"
                    : "bg-amber-100 text-amber-800"
                  : "bg-ink-100 text-ink-500 hover:bg-ink-200"
              }`}
            >
              {s === "ATTENDED" ? "Came ✓" : "No-show"}
            </button>
          ))}
        </>
      ) : null}
      {status === "BOOKED" && (
        <button
          type="button"
          disabled={pending}
          className="text-xs font-medium text-ink-500 hover:text-red-600"
          onClick={() => {
            if (!confirm("Cancel this sauna booking?")) return;
            const refund = usesSession
              ? confirm("Give the member their session back?\n\nOK = yes, return it · Cancel = no")
              : false;
            run(() => staffCancelSauna(id, refund));
          }}
        >
          Cancel
        </button>
      )}
    </div>
  );
}
