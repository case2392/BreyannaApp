import { MemberEmails } from "@/components/admin/MemberEmails";
import { RosterWaiver } from "@/components/admin/RosterWaiver";
import { memberWaiver, waiverLink } from "@/lib/liabilityWaiver";
import { commPrefLabel } from "@/lib/commPrefs";
import { StaffCommPref } from "@/components/admin/StaffCommPref";
import { SpecialOffers } from "@/components/admin/SpecialOffers";
import { MergeAccounts } from "@/components/admin/MergeAccounts";
import { toE164, formatPhone } from "@/lib/phone";
import { stripeMonthlyRate } from "@/lib/stripeRate";
import { MembershipPriceEditor } from "@/components/admin/MembershipPriceEditor";
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { shortDate, dayLabel, timeLabel, money, timeAgo } from "@/lib/format";
import { MemberNotes } from "@/components/admin/MemberNotes";
import { GuestPassControl } from "@/components/admin/GuestPassControl";
import { availableGuestPasses } from "@/lib/booking";
import { studioNow } from "@/lib/time";
import { stripe, stripeEnabled } from "@/lib/stripe";
import { getSaunaSettings, saunaUsage } from "@/lib/sauna";
import { SaunaUsagePanel } from "@/components/SaunaUsage";
import { activePrograms } from "@/lib/saunaPrograms";
import {
  GrantMembership,
  DeleteMemberButton,
  RemoveMembershipButton,
  ResetMemberPassword,
} from "@/components/admin/MemberTools";

export const dynamic = "force-dynamic";

const statusColor: Record<string, string> = {
  ACTIVE: "bg-green-100 text-green-700",
  EXPIRED: "bg-ink-100 text-ink-500",
  CANCELLED: "bg-red-100 text-red-700",
  PAST_DUE: "bg-amber-100 text-amber-800",
};

export default async function MemberDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const [member, plans, lastBooking, eventRegs] = await Promise.all([
    prisma.user.findUnique({
      where: { id: params.id },
      include: {
        memberships: { include: { plan: true }, orderBy: { createdAt: "desc" } },
        bookings: {
          where: { status: { not: "CANCELLED" } },
          include: { session: { include: { classType: true } } },
          orderBy: { session: { startsAt: "desc" } },
          take: 10,
        },
      },
    }),
    prisma.membershipPlan.findMany({
      where: { active: true },
      orderBy: { priceCents: "asc" },
      select: { id: true, name: true },
    }),
    // Most recent time this member booked a class (any status).
    prisma.booking.findFirst({
      where: { userId: params.id },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    // This member's event registrations (upcoming + past).
    prisma.eventRegistration.findMany({
      where: { userId: params.id },
      include: { event: { select: { id: true, name: true, startsAt: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  if (!member || member.role !== "MEMBER") notFound();

  // Special prices for this member, and every plan (incl. not-for-sale ones).
  const [offers, allPlans, otherEmails, waiver, liability, sauna, saunaSettings] = await Promise.all([
    prisma.memberOffer.findMany({
      where: { userId: member.id },
      include: { plan: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.membershipPlan.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] }),
    prisma.userEmail.findMany({
      where: { userId: member.id },
      select: { id: true, email: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.saunaWaiver.findFirst({ where: { userId: member.id }, orderBy: { signedAt: "desc" } }),
    memberWaiver(member.id),
    saunaUsage(member.id),
    getSaunaSettings(),
  ]);

  // For "Duplicate accounts": every other member, and this member's phone.
  const otherMembers = await prisma.user.findMany({
    where: { role: "MEMBER", id: { not: member.id } },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  const myPhone = toE164(member.phone);

  // Older subscriptions (from before rates were recorded): read the amount
  // Stripe actually charges them and save it, so their real price shows here.
  for (const m of member.memberships) {
    if (
      m.stripeSubscriptionId &&
      m.customPriceCents == null &&
      (m.status === "ACTIVE" || m.status === "PAST_DUE")
    ) {
      const rate = await stripeMonthlyRate(m.stripeSubscriptionId);
      if (rate != null) {
        await prisma.membership.update({ where: { id: m.id }, data: { customPriceCents: rate } });
        m.customPriceCents = rate;
      }
    }
  }

  const now = new Date();
  const activeMems = member.memberships.filter(
    (mm) => mm.status === "ACTIVE" && mm.expiresAt > now
  );
  const guestPassesAvailable = availableGuestPasses(activeMems);
  // Two monthly class memberships at once is almost always a mistake.
  const monthlyActive = activeMems.filter(
    (mm) => mm.plan.category === "CLASS" && mm.plan.kind === "UNLIMITED" && !mm.plan.requiresPlanIds && mm.source !== "INTRO"
  );
  // Lifetime spend: the real total from Stripe (initial + every renewal +
  // events + donations by this customer). Falls back to what's stored locally
  // if Stripe isn't available or they have no Stripe customer yet.
  let totalSpent = member.memberships.reduce(
    (sum, m) => sum + m.pricePaidCents,
    0
  );
  if (stripeEnabled() && stripe && member.stripeCustomerId) {
    try {
      let sum = 0;
      const add = (list: any[]) => {
        for (const c of list)
          if (c.status === "succeeded") sum += c.amount - (c.amount_refunded ?? 0);
      };
      let res = await stripe.charges.list({
        customer: member.stripeCustomerId,
        limit: 100,
      });
      add(res.data);
      let guard = 0;
      while (res.has_more && guard++ < 20) {
        res = await stripe.charges.list({
          customer: member.stripeCustomerId,
          limit: 100,
          starting_after: res.data[res.data.length - 1].id,
        });
        add(res.data);
      }
      totalSpent = sum;
    } catch {
      /* keep the local fallback */
    }
  }

  return (
    <div>
      <Link href="/admin/members" className="text-sm text-brand-600">
        ← Back to members
      </Link>

      <div className="mt-3 flex items-center gap-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-100 text-xl font-bold text-brand-700">
          {member.firstName[0]}
          {member.lastName[0]}
        </div>
        <div className="flex-1">
          <h1 className="text-2xl font-bold">
            {member.firstName} {member.lastName}
          </h1>
          <div className="text-sm text-ink-500">
            {member.email}
            {member.phone ? ` · ${member.phone}` : ""}
          </div>
        </div>
        <DeleteMemberButton userId={member.id} />
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        {(() => {
          const seen = member.lastSeenAt ?? member.lastLoginAt;
          return (
            <div className="card p-4">
              <div className="text-xs text-ink-500">Last seen</div>
              <div className="text-lg font-semibold">{timeAgo(seen)}</div>
              <div className="text-xs text-ink-400">
                {seen ? shortDate(seen) : "Hasn't visited yet"}
              </div>
            </div>
          );
        })()}
        <div className="card p-4">
          <div className="text-xs text-ink-500">Last booked a class</div>
          <div className="text-lg font-semibold">
            {timeAgo(lastBooking?.createdAt)}
          </div>
          <div className="text-xs text-ink-400">
            {lastBooking ? shortDate(lastBooking.createdAt) : "No bookings yet"}
          </div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-500">Member since</div>
          <div className="text-lg font-semibold">{shortDate(member.createdAt)}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-500">Lifetime spend</div>
          <div className="text-lg font-semibold">{money(totalSpent)}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs text-ink-500">Bookings</div>
          <div className="text-lg font-semibold">{member.bookings.length}</div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-3 font-semibold">Memberships</h2>
          {monthlyActive.length > 1 && (
            <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-ink-800">
              ⚠ <b>{monthlyActive.length} monthly memberships at once</b> (
              {monthlyActive.map((m) => m.plan.name).join(" + ")}) — they may have bought a new plan instead of
              upgrading. Check Stripe for a double charge and remove the one they don&apos;t need.
            </div>
          )}
          <div className="card mb-3 p-4">
            <GrantMembership userId={member.id} plans={plans} />
          </div>
          <div className="space-y-2">
            {member.memberships.length === 0 && (
              <div className="card p-4 text-sm text-ink-500">
                No memberships purchased.
              </div>
            )}
            {member.memberships.map((m) => {
              // A Stripe-linked membership is a real paid subscription, even if
              // it was first created as a temporary comp.
              const comp =
                (m.source === "COMP" || m.source === "GIFT") &&
                !m.stripeSubscriptionId;
              const expired = m.expiresAt < now;
              const label =
                m.status === "ACTIVE" && expired ? "EXPIRED" : m.status;
              const validity =
                m.plan.kind === "UNLIMITED"
                  ? comp
                    ? "Unlimited · never expires"
                    : `Unlimited · ${m.autoRenew ? "renews" : "expires"} ${shortDate(m.expiresAt)}`
                  : `${m.creditsRemaining} ${
                      m.plan.category === "SAUNA" ? "sauna sessions" : "credits"
                    } left · no expiry`;
              const cost = comp
                ? m.source === "GIFT"
                  ? "Gift"
                  : "Complimentary"
                : m.plan.kind === "UNLIMITED" && (m.stripeSubscriptionId || m.customPriceCents != null)
                ? `${money(m.customPriceCents ?? m.plan.priceCents)}/mo${
                    m.customPriceCents != null && m.customPriceCents !== m.plan.priceCents
                      ? ` (plan price is now ${money(m.plan.priceCents)})`
                      : ""
                  }`
                : `paid ${money(m.pricePaidCents)}`;
              return (
                <div key={m.id} className="card p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium">{m.plan.name}</div>
                    <div className="flex items-center gap-2">
                      {comp && (
                        <span className="badge bg-brand-50 text-brand-700">
                          {m.source === "GIFT" ? "Gift" : "Comp"}
                        </span>
                      )}
                      <span className={`badge ${statusColor[label]}`}>
                        {label === "PAST_DUE" ? "Payment failed" : label}
                      </span>
                    </div>
                  </div>
                  <div className="mt-1 text-xs text-ink-500">
                    {validity} · {cost}
                  </div>
                  {m.pausedUntil && m.pausedUntil > now && (
                    <div className="mt-2 rounded-lg bg-brand-50 px-2 py-1 text-xs text-brand-800">
                      ⏸ Paused {m.pausedFrom ? `${shortDate(m.pausedFrom)} ` : ""}– {shortDate(m.pausedUntil)}
                      {m.pauseReason ? ` · Reason: ${m.pauseReason}` : ""}
                    </div>
                  )}
                  {m.cancelRequestedAt && (
                    <div className="mt-2 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-800">
                      Cancelled by member {shortDate(m.cancelRequestedAt)}
                      {m.plan.kind === "UNLIMITED" && !expired ? ` · access until ${shortDate(m.expiresAt)}` : ""}
                      {m.cancelReason ? ` · Reason: ${m.cancelReason}` : ""}
                    </div>
                  )}
                  {m.status === "ACTIVE" && m.autoRenew && !expired && (
                    <div className="mt-2 inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2 py-1 text-xs font-medium text-brand-700">
                      🔄 Renews {shortDate(m.expiresAt)}
                    </div>
                  )}
                  {m.status === "ACTIVE" && (
                    <div className="mt-2 flex items-start justify-between gap-3">
                      <MembershipPriceEditor
                        membershipId={m.id}
                        kind={m.plan.kind === "UNLIMITED" ? "MONTHLY" : "ONE_TIME"}
                        billedOnline={Boolean(m.stripeSubscriptionId)}
                        regularCents={m.plan.priceCents}
                        currentCents={
                          m.plan.kind === "UNLIMITED"
                            ? m.customPriceCents ?? m.plan.priceCents
                            : m.pricePaidCents
                        }
                        custom={
                          m.customPriceCents != null && m.customPriceCents !== m.plan.priceCents
                        }
                        nextPayment={m.autoRenew ? shortDate(m.expiresAt) : null}
                      />
                      <RemoveMembershipButton membershipId={m.id} />
                    </div>
                  )}

                </div>
              );
            })}
          </div>

          <h2 className="mb-3 mt-6 font-semibold">Guest passes</h2>
          <div className="card p-4">
            <GuestPassControl
              userId={member.id}
              available={guestPassesAvailable}
            />
          </div>

          <h2 className="mb-3 mt-6 font-semibold">General Release of Liability</h2>
          <div className="card p-4 text-sm">
            {liability ? (
              <>
                <p>
                  <span className="badge mr-2 bg-green-100 text-green-700">✓ Signed</span>
                  {liability.signedVia === "PAPER"
                    ? `Paper form, recorded ${shortDate(liability.signedAt)}`
                    : `${liability.signedAt.toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" })} · as ${liability.signedName}${liability.signedVia === "STUDIO" ? " (studio device)" : ""}`}
                </p>
                {liability.signedVia !== "PAPER" && (
                  <>
                    <p className="mt-1 text-xs text-ink-600">
                      Emergency contact: <b>{liability.emergencyContact}</b>
                      {liability.isMinor ? ` · Under 19 — guardian: ${liability.guardianName}` : ""} · Photos OK:{" "}
                      {liability.photoConsent ? "yes" : "no"}
                    </p>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs font-medium text-brand-600">View what they signed</summary>
                      <div className="mt-2 max-h-80 overflow-y-auto whitespace-pre-line rounded-lg bg-ink-50 p-3 text-xs leading-relaxed text-ink-700">
                        {liability.text}
                      </div>
                    </details>
                  </>
                )}
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <RosterWaiver kind="u" id={member.id} signed={null} signLink={waiverLink("u", member.id)} />
              </div>
            )}
          </div>

          <h2 className="mb-3 mt-6 font-semibold">Sauna waiver</h2>
          <div className="card p-4 text-sm">
            {waiver ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge bg-green-100 text-green-700">✓ Signed</span>
                  <span className="text-ink-700">
                    {waiver.signedAt.toLocaleString("en-US", {
                      timeZone: "America/Chicago",
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}{" "}
                    · signed as <b>{waiver.signedName}</b>
                  </span>
                </div>
                <div className="mt-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-ink-500">
                    Health conditions or concerns
                  </span>
                  <p className={`mt-0.5 ${waiver.healthNotes ? "font-medium text-red-700" : "text-ink-500"}`}>
                    {waiver.healthNotes ?? "None shared"}
                  </p>
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-medium text-brand-600">
                    View what they signed
                  </summary>
                  <div className="mt-2 max-h-80 overflow-y-auto whitespace-pre-line rounded-lg bg-ink-50 p-3 text-xs leading-relaxed text-ink-700">
                    {waiver.text}
                  </div>
                </details>
              </>
            ) : (
              <p className="text-ink-600">
                <span className="badge mr-2 bg-amber-100 text-amber-800">Not signed</span>
                They&apos;ll be asked to sign it the first time they book the sauna.
              </p>
            )}
          </div>

          <h2 className="mb-3 mt-6 font-semibold">Studio notes</h2>
          <MemberNotes userId={member.id} initial={member.notes ?? ""} />

          <h2 className="mb-3 mt-6 font-semibold">How they like to hear from us</h2>
          <div className="card p-4 text-sm">
            <p>
              <span
                className={`badge mr-2 ${member.commPref ? "bg-brand-50 text-brand-800" : "bg-amber-100 text-amber-800"}`}
              >
                {commPrefLabel(member.commPref)}
              </span>
              {member.commPrefAt
                ? `Chosen ${shortDate(member.commPrefAt)} · ${
                    { SIGNUP: "at sign-up", PROMPT: "when asked in the app", ACCOUNT: "on their Account page", STAFF: "set by staff" }[
                      member.commPrefSource ?? ""
                    ] ?? ""
                  }`
                : "They'll be asked the next time they open the app."}
            </p>
            {member.smsConsentAt && (member.commPref === "TEXT" || member.commPref === "BOTH") && (
              <p className="mt-1 text-xs text-ink-500">Agreed to texts {shortDate(member.smsConsentAt)}.</p>
            )}
            {member.smsOptOutAt && (
              <p className="mt-1 text-xs font-medium text-red-700">
                Replied STOP to texts on {shortDate(member.smsOptOutAt)} — they won&apos;t get texts until they reply START or choose texts again.
              </p>
            )}
            <div className="mt-3">
              <StaffCommPref userId={member.id} current={member.commPref} />
              <p className="mt-1 text-xs text-ink-500">Only change this when they&apos;ve asked you to.</p>
            </div>
          </div>

          <h2 className="mb-3 mt-6 font-semibold">Email addresses</h2>
          <MemberEmails userId={member.id} main={member.email} others={otherEmails} />

          <h2 className="mb-3 mt-6 font-semibold">Account</h2>
          <div className="card p-4">
            <ResetMemberPassword userId={member.id} />
          </div>

          <h2 className="mb-3 mt-6 font-semibold">Special prices</h2>
          <SpecialOffers
            userId={member.id}
            plans={allPlans.map((p) => ({
              id: p.id,
              name: p.name,
              price: `${money(p.priceCents)}${p.kind === "UNLIMITED" ? "/mo" : ""}`,
              hidden: !p.active,
              monthly: p.kind === "UNLIMITED",
            }))}
            currentPlanIds={member.memberships
              .filter((m) => m.status === "ACTIVE")
              .map((m) => m.planId)}
            offers={offers.map((o) => {
              const fmt = (d: Date) =>
                d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
              const expired = !o.usedAt && o.expiresAt != null && o.expiresAt < new Date();
              return {
                id: o.id,
                planName: o.plan.name,
                price: `${money(o.priceCents)}${o.plan.kind === "UNLIMITED" ? "/mo" : ""}`,
                status: o.usedAt ? "used" : expired ? "expired" : "open",
                detail: o.usedAt
                  ? `Claimed ${fmt(o.usedAt)}`
                  : o.expiresAt
                  ? `${expired ? "Ended" : "Until"} ${fmt(o.expiresAt)}`
                  : `Created ${fmt(o.createdAt)} · no end date`,
                note: o.note,
              };
            })}
          />

          <h2 className="mb-3 mt-6 font-semibold">Duplicate accounts</h2>
          <MergeAccounts
            keep={{
              id: member.id,
              name: `${member.firstName} ${member.lastName}`,
              email: member.email,
            }}
            suggestions={otherMembers
              .filter((o) => {
                const samePhone = myPhone && toE164(o.phone) === myPhone;
                const sameName =
                  `${o.firstName} ${o.lastName}`.trim().toLowerCase() ===
                  `${member.firstName} ${member.lastName}`.trim().toLowerCase();
                return samePhone || sameName;
              })
              .map((o) => ({
                id: o.id,
                name: `${o.firstName} ${o.lastName}`,
                email: o.email,
                phone: o.phone ? formatPhone(o.phone) : null,
                reason:
                  myPhone && toE164(o.phone) === myPhone ? "same phone" : "same name",
              }))}
            members={otherMembers.map((o) => ({
              id: o.id,
              name: `${o.firstName} ${o.lastName}`,
              email: o.email,
              phone: o.phone ? formatPhone(o.phone) : null,
            }))}
          />
        </div>

        <div>
          <h2 className="mb-3 font-semibold">Recent activity</h2>
          <div className="space-y-2">
            {member.bookings.length === 0 && eventRegs.length === 0 && (
              <div className="card p-4 text-sm text-ink-500">No activity yet.</div>
            )}
            {member.bookings.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between rounded-xl border border-ink-200 bg-white px-4 py-3"
              >
                <div>
                  <div className="font-medium">{b.session.classType.name}</div>
                  <div className="text-xs text-ink-500">
                    {dayLabel(b.session.startsAt)} · {timeLabel(b.session.startsAt)}
                  </div>
                  {b.staffMode && (
                    <div className="text-xs font-medium text-brand-700">
                      {b.staffMode === "GIFT" ? "🎁 Gift" : "Exception — used their membership"}
                      {b.staffNote ? `: ${b.staffNote}` : ""}
                    </div>
                  )}
                </div>
                <span className="badge bg-ink-100 text-ink-700">
                  {b.status.toLowerCase()}
                </span>
              </div>
            ))}

            {eventRegs.length > 0 && (
              <>
                <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-500">
                  Events
                </h3>
                {[...eventRegs]
                  .sort(
                    (a, b) =>
                      (b.event.startsAt?.getTime() ?? Infinity) -
                      (a.event.startsAt?.getTime() ?? Infinity)
                  )
                  .map((r) => {
                    const upcoming = r.event.startsAt
                      ? r.event.startsAt >= studioNow()
                      : true;
                    return (
                      <div
                        key={r.id}
                        className="flex items-center justify-between rounded-xl border border-ink-200 bg-white px-4 py-3"
                      >
                        <div>
                          <div className="font-medium">
                            {r.event.name}{" "}
                            <span className="badge ml-1 bg-clay-200 text-clay-500">
                              Event
                            </span>
                          </div>
                          <div className="text-xs text-ink-500">
                            {r.event.startsAt
                              ? `${dayLabel(r.event.startsAt)} · ${timeLabel(
                                  r.event.startsAt
                                )}`
                              : "Date TBA"}
                            {r.status === "PAID" ? " · paid" : ""}
                          </div>
                        </div>
                        <span className="badge bg-ink-100 text-ink-700">
                          {upcoming ? "upcoming" : "past"}
                        </span>
                      </div>
                    );
                  })}
              </>
            )}
          </div>

          <div className="mb-3 mt-6 flex items-center justify-between">
            <h2 className="font-semibold">Sauna</h2>
            <Link href="/admin/sauna" className="text-xs font-medium text-brand-600 hover:underline">
              Sauna schedule →
            </Link>
          </div>
          <SaunaUsagePanel
            usage={sauna}
            staff
            cancelHours={saunaSettings.cancelHours}
            lengths={saunaSettings.lengths}
            programs={activePrograms(saunaSettings.programs).map((p) => ({
              key: p.key,
              name: p.name,
              emoji: p.emoji,
              minutes: p.minutes,
            }))}
          />
        </div>
      </div>
    </div>
  );
}
