import Link from "next/link";
import type { SaunaUsage } from "@/lib/sauna";
import { dayLabelLong, rangeLabel } from "@/lib/saunaShared";
import { programName } from "@/lib/saunaPrograms";
import { SaunaCancelButton } from "@/components/SaunaCancelButton";
import { SaunaRescheduleButton } from "@/components/SaunaRescheduleButton";
import { SaunaBookingActions } from "@/components/admin/SaunaAdmin";
import { SaunaEditBooking, type EditProgramOption } from "@/components/admin/SaunaEditBooking";

type Booking = SaunaUsage["history"][number];

const mins = (b: Booking) => Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60000);

// How a session was paid for, in a few words.
function paidWith(b: Booking) {
  if (!b.membership) return "Complimentary";
  const plan = b.membership.plan;
  const self = b.usedIncluded
    ? `Included with ${plan.name}`
    : plan.kind === "UNLIMITED"
    ? `${plan.name} (unlimited)`
    : `${plan.name}`;
  const guests = b.packId && b.creditsUsed > 0 ? ` + ${b.creditsUsed} guest session${b.creditsUsed === 1 ? "" : "s"}` : "";
  return self + guests;
}

function statusBadge(b: Booking, now: Date, staff: boolean) {
  if (b.status === "CANCELLED")
    return b.lateCancel
      ? { text: "Late cancel", cls: "bg-amber-100 text-amber-800" }
      : { text: "Cancelled", cls: "bg-ink-100 text-ink-500" };
  if (b.status === "ATTENDED") return { text: "Attended", cls: "bg-green-100 text-green-700" };
  if (b.status === "NO_SHOW") return { text: "No-show", cls: "bg-amber-100 text-amber-800" };
  if (b.endsAt <= now)
    return staff
      ? { text: "Not checked in", cls: "bg-ink-100 text-ink-600" }
      : { text: "Completed", cls: "bg-green-100 text-green-700" };
  return { text: "Booked", cls: "bg-brand-50 text-brand-700" };
}

// The member's sauna: sessions left, visits, upcoming and history. `staff`
// shows the CRM version (check-in, cancel with/without refund, move any time).
export function SaunaUsagePanel({
  usage,
  staff = false,
  cancelHours,
  lengths,
  programs = [],
}: {
  usage: SaunaUsage;
  staff?: boolean;
  cancelHours: number;
  lengths: number[];
  // Staff editing: the health programs to choose from.
  programs?: EditProgramOption[];
}) {
  const { now, stats } = usage;
  const monthName = now.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const hasAccess = Boolean(usage.unlimited) || usage.included.length > 0 || usage.packCredits > 0;
  const nothing = !hasAccess && usage.upcoming.length === 0 && usage.history.length === 0;

  if (nothing)
    return (
      <div className="card p-4 text-sm text-ink-500">
        {staff ? "No sauna plan or sessions yet." : "No sauna sessions yet."}{" "}
        {!staff && (
          <Link href="/sauna" className="font-medium text-brand-600">
            Book the sauna →
          </Link>
        )}
      </div>
    );

  return (
    <div className="card p-4 text-sm" id="sauna-usage">
      {/* What they have left */}
      <div className="space-y-1">
        {usage.unlimited && (
          <p className="font-semibold text-brand-700">∞ Unlimited sauna · {usage.unlimited.name}</p>
        )}
        {!usage.unlimited &&
          usage.included.map((m) => (
            <p key={m.id} className="font-semibold text-brand-700">
              {m.left} of {m.perMonth} included session{m.perMonth === 1 ? "" : "s"} left in {monthName}
              <span className="ml-1 font-normal text-ink-500">({m.name})</span>
            </p>
          ))}
        {usage.packCredits > 0 && (
          <p className="font-semibold text-brand-700">
            {usage.packCredits} sauna session{usage.packCredits === 1 ? "" : "s"} left in{" "}
            {staff ? "their" : "your"} pack
          </p>
        )}
        {!hasAccess && (
          <p className="text-ink-500">
            No sauna plan right now.
            {!staff && (
              <>
                {" "}
                <Link href="/sauna" className="font-medium text-brand-600">
                  See options →
                </Link>
              </>
            )}
          </p>
        )}
      </div>

      {/* Numbers */}
      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-ink-100 pt-3 text-center">
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-ink-500">This month</dt>
          <dd className="text-lg font-bold">{stats.thisMonth}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-ink-500">Total visits</dt>
          <dd className="text-lg font-bold">{stats.visits}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-wide text-ink-500">Upcoming</dt>
          <dd className="text-lg font-bold">{usage.upcoming.length}</dd>
        </div>
      </dl>
      {(stats.noShows > 0 || stats.lateCancels > 0 || stats.firstVisit) && (
        <p className="mt-1 text-center text-xs text-ink-500">
          {[
            stats.firstVisit ? `First visit ${dayLabelLong(stats.firstVisit)}` : null,
            stats.noShows > 0 ? `${stats.noShows} no-show${stats.noShows === 1 ? "" : "s"}` : null,
            stats.lateCancels > 0
              ? `${stats.lateCancels} late cancel${stats.lateCancels === 1 ? "" : "s"}`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}

      {/* Upcoming */}
      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-500">Upcoming</h3>
      {usage.upcoming.length === 0 ? (
        <p className="mt-1 text-ink-500">
          Nothing booked.{" "}
          {!staff && (
            <Link href="/sauna" className="font-medium text-brand-600">
              Book a time →
            </Link>
          )}
        </p>
      ) : (
        <ul className="mt-1 divide-y divide-ink-100">
          {usage.upcoming.map((b) => {
            const late = b.startsAt.getTime() - now.getTime() < cancelHours * 3600e3;
            const started = b.startsAt <= now;
            return (
              <li key={b.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                <div>
                  <div className="font-semibold">{dayLabelLong(b.startsAt)}</div>
                  <div className="text-xs text-ink-500">
                    {rangeLabel(b.startsAt, b.endsAt)} · {mins(b)} min ·{" "}
                    {programName(b.program) ? `${programName(b.program)} · ` : ""}
                    {b.privacy === "OPEN" ? "open session" : "private"}
                    {b.people > 1 ? ` · ${b.people} people` : ""}
                  </div>
                  <div className="text-xs text-ink-500">{paidWith(b)}</div>
                </div>
                {started ? (
                  <span className="badge bg-green-100 text-green-700">Now</span>
                ) : (
                  <span className="flex flex-col items-end gap-1">
                    {staff ? (
                      <>
                        <SaunaBookingActions
                          id={b.id}
                          status={b.status}
                          past={false}
                          usesSession={b.creditsUsed > 0 || b.usedIncluded}
                        />
                        <SaunaEditBooking
                          id={b.id}
                          startIso={b.startsAt.toISOString()}
                          minutes={mins(b)}
                          privacy={b.privacy}
                          program={b.program}
                          programs={programs}
                          lengths={lengths}
                        />
                      </>
                    ) : (
                      <>
                        {!late && (
                          <SaunaRescheduleButton
                            id={b.id}
                            startIso={b.startsAt.toISOString()}
                            minutes={mins(b)}
                            lengths={b.program ? [] : lengths}
                          />
                        )}
                        <SaunaCancelButton
                          id={b.id}
                          late={late}
                          usesSession={b.creditsUsed > 0 || b.usedIncluded}
                        />
                      </>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* History */}
      {usage.history.length > 0 && (
        <details className="mt-3" open={staff}>
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-ink-500">
            History ({usage.history.length})
          </summary>
          <ul className="mt-1 divide-y divide-ink-100">
            {usage.history.map((b) => {
              const badge = statusBadge(b, now, staff);
              return (
                <li key={b.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">{dayLabelLong(b.startsAt)}</div>
                    <div className="text-xs text-ink-500">
                      {rangeLabel(b.startsAt, b.endsAt)} · {mins(b)} min
                      {programName(b.program) ? ` · ${programName(b.program)}` : ""}
                      {b.people > 1 ? ` · ${b.people} people` : ""} · {paidWith(b)}
                    </div>
                    {b.status === "CANCELLED" && b.lateCancel && (
                      <div className="text-xs text-amber-700">
                        Cancelled within {cancelHours} hours — counted as used
                      </div>
                    )}
                  </div>
                  {staff && b.status !== "CANCELLED" ? (
                    <SaunaBookingActions
                      id={b.id}
                      status={b.status}
                      past
                      usesSession={b.creditsUsed > 0 || b.usedIncluded}
                    />
                  ) : (
                    <span className={`badge ${badge.cls}`}>{badge.text}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {!staff && (
        <p className="mt-3 text-xs text-ink-500">
          You can change or cancel a session up to {cancelHours} hours before it starts.
        </p>
      )}
    </div>
  );
}
