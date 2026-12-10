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
  // Suggested start times ("HH:MM") and open sessions to join, for each
  // session length.
  options: Record<number, { time: string; label: string }[]>;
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
    days.find((d) => (d.options[lengths[0]] ?? []).length > 0)?.day ?? days[0]?.day
  );
  const [time, setTime] = useState("");
  const [memberId, setMemberId] = useState("");
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await staffBookSauna(prev, fd);
      if ("ok" in res && res.ok) {
        ref.current?.reset();
        setMemberId("");
      }
      return res;
    },
    {} as { ok?: boolean; error?: string }
  );
  const current = days.find((d) => d.day === day);
  const options = current?.options[minutes] ?? [];
  const m = members.find((x) => x.id === memberId);

  return (
    <form ref={ref} action={action} className="space-y-3">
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
      {programs.length > 0 && (
        <div>
          <label className="label" htmlFor="sauna-book-program">
            Session
          </label>
          <select
            id="sauna-book-program"
            name="program"
            className="input"
            value={program}
            onChange={(e) => setProgram(e.target.value)}
          >
            <option value="">Just sauna (no program)</option>
            {programs.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} — {p.minutes} min
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-ink-500">
            Joining an open session? They&apos;ll share that session&apos;s program.
          </p>
        </div>
      )}
      {!prog && lengths.length > 1 && (
        <fieldset>
          <legend className="label">Length</legend>
          <div className="flex gap-2">
            {lengths.map((n) => (
              <label
                key={n}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink-200 px-3 py-1.5 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50"
              >
                <input
                  type="radio"
                  name="minutes"
                  value={n}
                  checked={justMinutes === n}
                  onChange={() => setMinutes(n)}
                />
                {n} min
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {lengths.length === 1 && <input type="hidden" name="minutes" value={lengths[0]} />}
      <div className="grid grid-cols-2 gap-3">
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
            }}
          >
            {days.map((d) => (
              <option key={d.day} value={d.day}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sauna-book-time">
            Start time
          </label>
          <input
            id="sauna-book-time"
            type="time"
            step={60}
            list={`sauna-times-${day}`}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="input"
            required
          />
          <datalist id={`sauna-times-${day}`}>
            {options.map((o) => (
              <option key={o.time} value={o.time} label={o.label} />
            ))}
          </datalist>
          <input type="hidden" name="startsAt" value={day && time ? `${day}T${time}:00.000Z` : ""} />
        </div>
      </div>
      {current && (
        <p className="-mt-1 text-xs text-ink-500">
          Open {current.hours || "— closed this day"}.
          {options.length > 0 && (
            <>
              {" "}Free starts:{" "}
              {options.slice(0, 8).map((o, i) => (
                <button
                  key={o.time}
                  type="button"
                  onClick={() => setTime(o.time)}
                  className="font-medium text-brand-700 underline-offset-2 hover:underline"
                >
                  {i > 0 ? ", " : ""}
                  {o.label}
                </button>
              ))}
              {options.length > 8 ? "…" : ""}
            </>
          )}
        </p>
      )}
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
      <div>
        <label className="label" htmlFor="sauna-book-privacy">
          Session
        </label>
        <select id="sauna-book-privacy" name="privacy" className="input">
          <option value="PRIVATE">Private — no one else can book this time</option>
          <option value="OPEN">Open — other members can join</option>
        </select>
        <p className="mt-1 text-xs text-ink-500">
          Times marked “open session” already have someone in an open session — choose Open to
          add them to it.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm text-ink-700">
        <input type="checkbox" name="comp" />
        Complimentary (doesn&apos;t use a session)
      </label>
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
