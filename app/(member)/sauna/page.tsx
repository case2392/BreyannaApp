import Link from "next/link";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { finalizeCheckoutSession } from "@/lib/membership";
import { money } from "@/lib/format";
import { activeSale } from "@/lib/sale";
import { studioNow } from "@/lib/time";
import {
  getSaunaSettings,
  includedLeftByMonth,
  monthKey,
  saunaAvailability,
  saunaMemberships,
  upcomingSaunaBookings,
} from "@/lib/sauna";
import {
  clockLabel,
  composeWaiver,
  dayKey,
  dayLabelLong,
  lengthsLabel,
  rangeLabel,
} from "@/lib/saunaShared";
import { hasSignedWaiver } from "@/lib/saunaWaiver";
import { SaunaBooker, type SaunaDay } from "@/components/SaunaBooker";
import { SaunaGuide } from "@/components/SaunaProgramPicker";
import { activePrograms, programName } from "@/lib/saunaPrograms";
import { SaunaCancelButton } from "@/components/SaunaCancelButton";
import { SaunaRescheduleButton } from "@/components/SaunaRescheduleButton";
import { memberExtrasFor } from "@/lib/offers";
import { MemberExtrasPanel } from "@/components/MemberExtras";
import { displayMoney } from "@/components/PriceTag";

export const dynamic = "force-dynamic";

export default async function SaunaPage({
  searchParams,
}: {
  searchParams: { slot?: string; len?: string; prog?: string; status?: string; session_id?: string };
}) {
  const user = (await getCurrentUser())!;
  // Back from paying for a sauna plan: make sure it's active right away.
  if (searchParams.session_id) {
    await finalizeCheckoutSession(user.id, searchParams.session_id);
  }

  const s = await getSaunaSettings();
  const staff = isStaff(user.role);
  if (!s.enabled && !staff) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <div className="text-4xl" aria-hidden="true">
          🧖‍♀️
        </div>
        <h1 className="mt-3 text-2xl font-semibold">{s.name}</h1>
        <p className="mt-2 text-sm text-ink-600">
          Sauna booking is opening soon — check back shortly!
        </p>
      </div>
    );
  }

  const now = studioNow();
  const signedWaiver = await hasSignedWaiver(user.id);
  const [access, upcoming, plans, availability, me, extras] = await Promise.all([
    saunaMemberships(user.id),
    upcomingSaunaBookings(user.id),
    prisma.membershipPlan.findMany({
      where: { active: true, category: "SAUNA", requiresPlanIds: null },
      orderBy: { priceCents: "asc" },
    }),
    saunaAvailability(s, user.id),
    prisma.user.findUnique({ where: { id: user.id }, select: { saunaWaiverAt: true } }),
    memberExtrasFor(user.id),
  ]);
  // Member-only sauna add-ons they qualify for (e.g. Unlimited Sauna Add-On)
  // go first among the ways to pay.
  const saunaAddOns = extras.addOns.filter((a) => a.plan.category === "SAUNA");

  // Their booked classes in the booking window — for sauna-before/after-class
  // advice.
  const windowStart = new Date(`${dayKey(now)}T00:00:00Z`);
  const windowEnd = new Date(windowStart.getTime() + (s.bookAheadDays + 1) * 24 * 3600e3);
  const myClasses = await prisma.booking.findMany({
    where: {
      userId: user.id,
      status: "BOOKED",
      session: { startsAt: { gte: windowStart, lt: windowEnd }, cancelled: false },
    },
    select: { session: { select: { startsAt: true, classType: { select: { name: true, duration: true } } } } },
  });

  // Included monthly sessions left (the booking window can span two months).
  const months = Array.from(
    new Map(
      availability.map(({ day }) => {
        const d = new Date(`${day}T00:00:00Z`);
        return [monthKey(d), d] as const;
      })
    ).values()
  );
  if (months.length === 0) months.push(now);
  const leftByMonth = await includedLeftByMonth(access.included, months);
  const monthName = (k: string) =>
    new Date(`${k}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const thisMonth = monthKey(now);

  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 24 * 3600e3));
  const days: SaunaDay[] = availability.map((a) => {
    const d = new Date(`${a.day}T00:00:00Z`);
    return {
      day: a.day,
      weekday: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
      date: d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
      relative: a.day === today ? "Today" : a.day === tomorrow ? "Tomorrow" : null,
      hours: a.windows.map((w) => rangeLabel(w.start, w.end)),
      sessions: a.sessions.map((x) => ({
        start: x.start.toISOString(),
        range: rangeLabel(x.start, x.end),
        minutes: x.minutes,
        program: x.program,
        host: x.host,
        privacy: x.privacy,
        spotsLeft: x.spotsLeft,
        mine: x.mine,
        joinable: x.joinable && !x.mine,
      })),
      suggestions: a.suggestions.map((x) => ({ start: x.toISOString(), label: clockLabel(x) })),
      busy: a.busy.map((b) => ({
        s: b.startsAt.toISOString(),
        e: b.endsAt.toISOString(),
        mine: b.mine,
        blocked: b.blocked,
        people: b.people,
        privacy: b.privacy,
        program: b.program ?? null,
      })),
    };
  });

  const order: Record<string, number> = { DROP_IN: 0, PACK: 1, UNLIMITED: 2 };
  const addOnOptions = saunaAddOns.map(({ plan: p, regular }) => {
    const price = activeSale(p)?.saleCents ?? p.priceCents;
    const save = regular ? regular.priceCents - price : 0;
    return {
      id: p.id,
      name: p.name,
      kind: p.kind,
      fullCents: save > 0 ? regular!.priceCents : p.priceCents,
      saleCents: save > 0 ? price : activeSale(p)?.saleCents ?? null,
      memberOnly: true,
      note:
        save > 0
          ? `Members only · save ${displayMoney(save)}${p.kind === "UNLIMITED" ? "/mo" : ""}`
          : "Members only",
    };
  });
  const planOptions = [
    ...addOnOptions,
    ...plans
    .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9))
    // The member-only version replaces the regular one in this list.
    .filter((p) => !saunaAddOns.some((a) => a.regular?.id === p.id))
    .map((p) => {
      const sale = activeSale(p);
      const price = sale?.saleCents ?? p.priceCents;
      return {
        id: p.id,
        name: p.name,
        kind: p.kind,
        fullCents: p.priceCents,
        saleCents: sale?.saleCents ?? null,
        memberOnly: false,
        note:
          p.kind === "UNLIMITED"
            ? "Unlimited sessions · renews monthly"
            : p.credits > 1
            ? `${p.credits} sessions · ${money(Math.round(price / p.credits))} each`
            : "One session",
      };
    }),
  ];

  const MIN = 60 * 1000;
  const hasAccess =
    Boolean(access.unlimited) || access.credits > 0 || access.included.length > 0;

  return (
    <div>
      {!s.enabled && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Preview — members can&apos;t see this page until you turn on sauna booking in{" "}
          <Link href="/admin/sauna" className="font-semibold underline">
            CRM → Sauna
          </Link>
          .
        </div>
      )}
      <div className="mb-6">
        <h1 className="text-2xl font-bold">{s.name}</h1>
        <p className="mt-1 max-w-2xl text-sm text-ink-600">{s.description}</p>
        <p className="mt-1 text-xs text-ink-500">
          Choose a Sunlighten health program or just sauna ({lengthsLabel(s)}), any time during
          open hours · private, or open to other members (up to {s.capacity} at once)
        </p>
      </div>

      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        {/* Access */}
        <div className="card p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-500">
            Your sauna access
          </h2>
          {hasAccess ? (
            <div className="mt-2 space-y-1">
              {access.unlimited && (
                <p className="text-lg font-semibold text-brand-700">
                  ∞ {access.unlimited.plan.name}
                  {access.unlimited.plan.category !== "SAUNA" && (
                    <span className="block text-xs font-normal text-ink-500">
                      Unlimited sauna is included with your membership
                    </span>
                  )}
                </p>
              )}
              {!access.unlimited &&
                access.included.map((m) => {
                  const left = leftByMonth[m.id]?.[thisMonth] ?? m.plan.saunaPerMonth;
                  return (
                    <p key={m.id} className="text-lg font-semibold text-brand-700">
                      {left} of {m.plan.saunaPerMonth} left in {monthName(thisMonth)}
                      <span className="block text-xs font-normal text-ink-500">
                        {m.plan.saunaPerMonth} sauna session
                        {m.plan.saunaPerMonth === 1 ? "" : "s"} a month included with your{" "}
                        {m.plan.name}
                      </span>
                    </p>
                  );
                })}
              {access.credits > 0 && (
                <p
                  className={
                    access.unlimited || access.included.length > 0
                      ? "text-sm text-ink-600"
                      : "text-lg font-semibold text-brand-700"
                  }
                >
                  {access.credits} sauna session{access.credits === 1 ? "" : "s"} left
                  {access.unlimited || access.included.length > 0 ? " in your pack" : ""}
                </p>
              )}
            </div>
          ) : (
            <p className="mt-2 text-sm text-ink-600">
              No sauna plan yet — pick a time below and you can choose a single
              session, a pack or unlimited right there.
            </p>
          )}
          <Link href="/memberships" className="mt-3 inline-block text-xs font-medium text-brand-600">
            See all plans →
          </Link>
        </div>

        {/* Upcoming */}
        <div className="card p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-500">
            Your upcoming sessions
          </h2>
          {upcoming.length === 0 ? (
            <p className="mt-2 text-sm text-ink-500">Nothing booked yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-ink-100">
              {upcoming.map((b) => {
                const late = b.startsAt.getTime() - now.getTime() < s.cancelHours * 60 * MIN;
                const started = b.startsAt.getTime() <= now.getTime();
                return (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <div className="text-sm font-semibold">{dayLabelLong(b.startsAt)}</div>
                      <div className="text-xs text-ink-500">
                        {rangeLabel(b.startsAt, b.endsAt)}
                        {programName(b.program) ? ` · ${programName(b.program)}` : ""}
                        {b.people > 1 ? ` · ${b.people} people` : ""}
                        {b.privacy === "OPEN" ? " · open session" : " · private"}
                      </div>
                    </div>
                    {started ? (
                      <span className="badge bg-green-100 text-green-700">Now</span>
                    ) : (
                      <span className="flex flex-col items-end gap-1">
                        {!late && <SaunaRescheduleButton id={b.id} startIso={b.startsAt.toISOString()} minutes={Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60000)} lengths={b.program ? [] : s.lengths} />}
                        <SaunaCancelButton
                          id={b.id}
                          late={late}
                          usesSession={b.creditsUsed > 0 || b.usedIncluded}
                        />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {saunaAddOns.length > 0 && (
        <div className="mb-6">
          <MemberExtrasPanel extras={extras} category="SAUNA" returnTo="/sauna" title="A member perk for you" />
        </div>
      )}

      <SaunaBooker
        days={days}
        access={{
          unlimited: access.unlimitedAll.map((m) => ({ name: m.plan.name, coverage: m.coverage })),
          credits: access.credits,
          included: access.included.map((m) => ({
            name: m.plan.name,
            perMonth: m.plan.saunaPerMonth,
            leftByMonth: leftByMonth[m.id] ?? {},
            coverage: m.coverage,
          })),
        }}
        plans={planOptions}
        needsWaiver={!signedWaiver}
        waiverText={composeWaiver(s)}
        memberName={`${user.firstName} ${user.lastName}`}
        maxPeople={s.maxPeople}
        capacity={s.capacity}
        cancelHours={s.cancelHours}
        initialSlot={searchParams.slot ?? null}
        initialMinutes={Number(searchParams.len) || null}
        initialProgram={searchParams.prog ?? null}
        programs={activePrograms(s.programs)}
        classes={myClasses.map((b) => ({
          start: b.session.startsAt.toISOString(),
          end: new Date(b.session.startsAt.getTime() + b.session.classType.duration * 60000).toISOString(),
          name: b.session.classType.name,
        }))}
        rules={{ ...s, guidelines: "", description: "" }}
        nowIso={now.toISOString()}
        justPurchased={searchParams.status === "success"}
      />

      <div className="mt-8">
        <SaunaGuide />
      </div>
    </div>
  );
}
