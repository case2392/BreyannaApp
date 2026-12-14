import Link from "next/link";
import { prisma } from "@/lib/db";
import { money } from "@/lib/format";
import { continuePlansQuery, getIntroSettings, introDateLabel, introLastDay, introWindow, runIntroUpkeep } from "@/lib/intro";
import { IntroReachedOut, IntroSettingsForm, IntroStaffControls } from "@/components/admin/IntroTools";

export const dynamic = "force-dynamic";

const DAY = 24 * 3600e3;

export default async function IntroOffersPage() {
  // Sends any due reminders and wraps up finished intros (also runs daily).
  await runIntroUpkeep();
  const [settings, intros, plans, classPlans, unused] = await Promise.all([
    getIntroSettings(),
    prisma.introOffer.findMany({
      orderBy: { endsAt: "asc" },
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } } },
    }),
    continuePlansQuery(),
    prisma.membershipPlan.findMany({
      where: { category: "CLASS", kind: "UNLIMITED" },
      orderBy: [{ active: "desc" }, { priceCents: "desc" }],
      select: { id: true, name: true },
    }),
    prisma.giftCode.count({ where: { giftType: "INTRO", redeemedAt: null } }),
  ]);
  const planName = new Map(classPlans.map((p) => [p.id, p.name]));
  const planPrice = new Map(plans.map((p) => [p.id, p.priceCents]));
  const now = Date.now();
  const soonCut = now + settings.reminderDays * DAY;

  const active = intros.filter((i) => i.status === "ACTIVE" || i.status === "PAYMENT_FAILED");
  const endingSoon = active.filter((i) => i.endsAt.getTime() <= soonCut || i.status === "PAYMENT_FAILED");
  const later = active.filter((i) => !endingSoon.includes(i));
  const done = intros
    .filter((i) => i.status === "CONVERTED" || i.status === "ENDED")
    .sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime());
  const converted = intros.filter((i) => i.status === "CONVERTED").length;
  const finished = done.length;

  function Row({ i }: { i: (typeof intros)[number] }) {
    const daysLeft = Math.ceil((i.endsAt.getTime() - now) / DAY);
    const plan = planName.get(i.continuePlanId) ?? "—";
    const price = planPrice.get(i.continuePlanId);
    const isActive = i.status === "ACTIVE";
    return (
      <li className="flex flex-col gap-2 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <Link href={`/admin/members/${i.user.id}`} className="font-semibold hover:text-brand-600">
            {i.user.firstName} {i.user.lastName}
          </Link>
          <div className="text-xs text-ink-500">
            {i.user.phone && (
              <>
                <a href={`sms:${i.user.phone}`} className="text-brand-600 hover:underline">
                  {i.user.phone}
                </a>
                {" · "}
              </>
            )}
            <a href={`mailto:${i.user.email}`} className="text-brand-600 hover:underline">
              {i.user.email}
            </a>
          </div>
          <div className="mt-1 text-sm text-ink-700">
            {i.status === "CONVERTED" ? (
              <span className="badge bg-green-100 text-green-700">🎉 Now on {plan}</span>
            ) : i.status === "ENDED" ? (
              <span className="badge bg-ink-100 text-ink-600">Didn&apos;t continue</span>
            ) : i.status === "PAYMENT_FAILED" ? (
              <span className="badge bg-red-100 text-red-700">Payment didn&apos;t go through</span>
            ) : (
              <>
                <b>
                  {introDateLabel(i.startsAt).replace(/^\w+, /, "")} – {introLastDay(i.endsAt)}
                </b>{" "}
                <span className="text-ink-500">
                  ({i.startsAt.getTime() > now ? "starts soon" : daysLeft <= 0 ? "ends today" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left`})
                </span>
                {" · "}
                {i.continuing ? (
                  <span className="font-medium text-brand-700">
                    Continuing → {plan}
                    {price != null ? ` (${money(price)}/mo)` : ""} from {introDateLabel(i.endsAt).replace(/^\w+, /, "")}
                  </span>
                ) : (
                  <span className="font-medium text-amber-700">Not continuing</span>
                )}
              </>
            )}
          </div>
          <div className="mt-0.5 text-xs text-ink-500">
            Bought {introDateLabel(i.createdAt)} · paid {money(i.pricePaidCents)}
            {i.reminderSentAt ? ` · reminder sent ${introDateLabel(i.reminderSentAt)}` : ""}
          </div>
        </div>
        <div className="flex flex-col items-start gap-2 lg:items-end">
          <IntroReachedOut id={i.id} reachedOutAt={i.reachedOutAt?.toISOString() ?? null} />
          {isActive && (
            <IntroStaffControls
              id={i.id}
              planId={i.continuePlanId}
              continuing={i.continuing}
              plans={plans.map((p) => ({ id: p.id, label: `${p.name} — ${money(p.priceCents)}/mo` }))}
            />
          )}
        </div>
      </li>
    );
  }

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Intro offers</h1>
      <p className="mb-6 text-sm text-ink-500">
        Everyone who started the in-studio intro ({money(settings.priceCents)} for {settings.days} days of{" "}
        {settings.introPlanId ? planName.get(settings.introPlanId) : "Dwell Collective"}). You and they both get
        a reminder {settings.reminderDays} days before it ends.
      </p>
      {introWindow(settings).fixed && (
        <p className="mb-6 -mt-4 rounded-xl bg-brand-50 px-4 py-2 text-sm text-ink-800">
          📅 Bought now (through{" "}
          {introDateLabel(new Date(`${settings.fixedUntil}T18:00:00Z`)).replace(/^\w+, /, "")}): the intro runs{" "}
          <b>
            {introDateLabel(introWindow(settings).startsAt)} – {introLastDay(introWindow(settings).endsAt)}
          </b>
          , and memberships start {introDateLabel(introWindow(settings).endsAt)}.
        </p>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card p-4">
          <div className="text-xs text-ink-500">In their intro</div>
          <div className="text-2xl font-bold">{active.length}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-500">Reach out now</div>
          <div className={`text-2xl font-bold ${endingSoon.filter((i) => !i.reachedOutAt).length ? "text-amber-700" : ""}`}>
            {endingSoon.filter((i) => !i.reachedOutAt).length}
          </div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-500">Became members</div>
          <div className="text-2xl font-bold">
            {converted}
            {finished > 0 && (
              <span className="ml-1 text-sm font-normal text-ink-500">
                of {finished} ({Math.round((converted / finished) * 100)}%)
              </span>
            )}
          </div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-500">Unused intro cards</div>
          <div className="text-2xl font-bold">{unused}</div>
        </div>
      </div>

      <section className="card mb-6 border-amber-200 p-5">
        <h2 className="font-semibold">⏰ Ending in the next {settings.reminderDays} days — reach out</h2>
        {endingSoon.length === 0 ? (
          <p className="mt-1 text-sm text-ink-500">No one right now.</p>
        ) : (
          <ul className="mt-2 divide-y divide-ink-100">
            {endingSoon.map((i) => (
              <Row key={i.id} i={i} />
            ))}
          </ul>
        )}
      </section>

      <section className="card mb-6 p-5">
        <h2 className="font-semibold">In their intro</h2>
        {later.length === 0 ? (
          <p className="mt-1 text-sm text-ink-500">No one else right now.</p>
        ) : (
          <ul className="mt-2 divide-y divide-ink-100">
            {later.map((i) => (
              <Row key={i.id} i={i} />
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section className="card mb-6 p-5">
          <h2 className="font-semibold">Finished</h2>
          <ul className="mt-2 divide-y divide-ink-100">
            {done.map((i) => (
              <Row key={i.id} i={i} />
            ))}
          </ul>
        </section>
      )}

      <section className="card p-5">
        <h2 className="mb-1 font-semibold">Offer settings</h2>
        <p className="mb-3 text-xs text-ink-500">
          To hand out the offer, make cards in{" "}
          <Link href="/admin/qr-gifts" className="font-medium text-brand-600">
            QR Code Gift Recipients
          </Link>{" "}
          and choose “Intro offer” as the gift. New clients only (anyone who has never had a monthly
          membership). Changes apply to people who start the intro from now on.
        </p>
        <IntroSettingsForm
          fixedStart={settings.fixedStart}
          fixedEnd={settings.fixedEnd}
          fixedUntil={settings.fixedUntil}
          priceCents={settings.priceCents}
          days={settings.days}
          introPlanId={settings.introPlanId}
          reminderDays={settings.reminderDays}
          plans={classPlans}
        />
      </section>
    </div>
  );
}
