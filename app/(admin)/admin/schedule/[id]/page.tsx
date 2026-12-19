import Link from "next/link";
import { commPrefLabel } from "@/lib/commPrefs";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { dayLabel, timeLabel, capacityLimited } from "@/lib/format";
import {
  AttendanceControls,
  RegistrationToggle,
} from "@/components/admin/SessionControls";
import { AddToClassForm } from "@/components/admin/AddToClassForm";
import { GuestCancelButton } from "@/components/admin/GuestCancelButton";
import { RemoveBookingButton } from "@/components/admin/RemoveBookingButton";
import { EditSessionForm } from "@/components/admin/EditSessionForm";
import { SessionNotes } from "@/components/admin/SessionNotes";
import { CopyInviteLink } from "@/components/admin/CopyInviteLink";
import { RosterChecks } from "@/components/admin/RosterChecks";
import { RosterWaiver, SendWaiversButton } from "@/components/admin/RosterWaiver";
import { waiverLink, waiverStatus } from "@/lib/liabilityWaiver";
import { introLastDay } from "@/lib/intro";

export const dynamic = "force-dynamic";

// How a member likes to hear from us, under their name on the roster.
function PrefersLine({
  user,
}: {
  user: { commPref: string | null; smsOptOutAt: Date | null };
}) {
  const stopped = Boolean(user.smsOptOutAt) && (user.commPref === "TEXT" || user.commPref === "BOTH");
  return (
    <span
      className={`block text-[11px] ${
        user.commPref ? "font-medium text-brand-700" : "text-ink-400"
      }`}
    >
      Prefers: {commPrefLabel(user.commPref)}
      {stopped ? " · replied STOP to texts" : ""}
    </span>
  );
}

export default async function RosterPage({
  params,
}: {
  params: { id: string };
}) {
  const [session, members, classTypes, instructors] = await Promise.all([
    prisma.classSession.findUnique({
      where: { id: params.id },
      include: {
        classType: true,
        instructor: true,
        room: true,
        bookings: {
          include: { user: true },
          orderBy: { createdAt: "asc" },
        },
        guestBookings: {
          include: { host: { select: { firstName: true, lastName: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    prisma.user.findMany({
      where: { role: "MEMBER" },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: { id: true, firstName: true, lastName: true },
    }),
    prisma.classType.findMany({
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: { id: true, name: true, active: true },
    }),
    prisma.instructor.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  if (!session) notFound();

  // Anyone with a live (non-cancelled) booking can't be added again.
  const activeBookings = session.bookings.filter((b) => b.status !== "CANCELLED");
  const bookedIds = new Set(activeBookings.map((b) => b.userId));
  const addable = members
    .filter((m) => !bookedIds.has(m.id))
    .map((m) => ({ id: m.id, name: `${m.firstName} ${m.lastName}` }));

  const confirmed = activeBookings.filter((b) => b.status !== "WAITLISTED");
  const waitlist = activeBookings.filter((b) => b.status === "WAITLISTED");
  const cancelled = session.bookings.filter((b) => b.status === "CANCELLED");
  const cancelledGuests = session.guestBookings.filter(
    (g) => g.status === "CANCELLED"
  );
  const activeGuests = session.guestBookings.filter(
    (g) => g.status !== "CANCELLED"
  );

  // "1st class?" — classes each person came to (or is booked into) before this
  // one: their own bookings plus times they came as someone's guest. Guests
  // are matched by email or phone.
  const digits = (p?: string | null) => (p ?? "").replace(/\D/g, "").slice(-10);
  const earlierWhere = {
    status: { in: ["BOOKED", "ATTENDED"] },
    session: { startsAt: { lt: session.startsAt }, cancelled: false },
  };
  const people = [
    ...confirmed.map((b) => ({ key: `m${b.id}`, userId: b.userId, email: b.user.email, phone: b.user.phone })),
    ...activeGuests.map((g) => ({ key: `g${g.id}`, userId: null as string | null, email: g.email, phone: g.phone })),
  ];
  const emails = Array.from(new Set(people.map((x) => x.email?.toLowerCase()).filter(Boolean))) as string[];
  const [earlierMine, earlierGuest] = await Promise.all([
    prisma.booking.findMany({
      where: { ...earlierWhere, user: { OR: [{ id: { in: people.map((x) => x.userId).filter(Boolean) as string[] } }, ...emails.map((e) => ({ email: { equals: e, mode: "insensitive" as const } }))] } },
      select: { userId: true, user: { select: { email: true, phone: true } } },
    }),
    prisma.guestBooking.findMany({
      where: { ...earlierWhere, OR: [{ phone: { not: null } }, { email: { not: null } }] },
      select: { email: true, phone: true },
    }),
  ]);
  const priorFor = (x: (typeof people)[number]) => {
    const e = x.email?.toLowerCase();
    const d = digits(x.phone);
    const same = (email?: string | null, phone?: string | null) =>
      (e && email?.toLowerCase() === e) || (d.length >= 7 && digits(phone) === d);
    return (
      earlierMine.filter((b) => (x.userId && b.userId === x.userId) || same(b.user.email, b.user.phone)).length +
      earlierGuest.filter((g) => same(g.email, g.phone)).length
    );
  };
  const prior = new Map(people.map((x) => [x.key, priorFor(x)]));
  const firstTimers = people.filter((x) => prior.get(x.key) === 0).length;
  // People on their 2-week intro.
  const intros = await prisma.introOffer.findMany({
    where: { userId: { in: confirmed.map((b) => b.userId) }, status: "ACTIVE" },
    select: { userId: true, endsAt: true, continuing: true },
  });
  const introBy = new Map(intros.map((i) => [i.userId, i]));

  // Waiver (General Release of Liability) for everyone on the roster.
  const waivers = await waiverStatus(
    confirmed.map((b) => ({ id: b.userId, email: b.user.email, phone: b.user.phone })),
    activeGuests.map((g) => ({ id: g.id, email: g.email, phone: g.phone }))
  );
  // Photo/video permission from the waiver: true / false, or null when it
  // was a paper form (not recorded online — ask them).
  const photoOk = (w?: { signedVia: string; photoConsent: boolean }) =>
    !w || w.signedVia === "PAPER" ? null : w.photoConsent;
  const waiverLabel = (w?: { signedAt: Date; signedVia: string }) =>
    w ? (w.signedVia === "PAPER" ? "paper" : w.signedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" })) : "";
  const photoCount =
    confirmed.filter((b) => photoOk(waivers.members.get(b.userId)) === true).length +
    activeGuests.filter((g) => photoOk(waivers.guests.get(g.id)) === true).length;
  const unsignedCount =
    confirmed.filter((b) => !waivers.members.has(b.userId)).length + activeGuests.filter((g) => !waivers.guests.has(g.id)).length;

  // Naive wall-clock date/time strings for the edit form (match how times are
  // stored — see lib/time.ts).
  const iso = session.startsAt.toISOString();
  const editCurrent = {
    classTypeId: session.classTypeId,
    instructorId: session.instructorId,
    roomName: session.room?.name ?? "",
    date: iso.slice(0, 10),
    time: iso.slice(11, 16),
    capacity: session.capacity,
    isPrivate: session.isPrivate,
    theme: session.theme,
  };

  return (
    <div>
      <Link href="/admin/schedule" className="text-sm text-brand-600">
        ← Back to schedule
      </Link>
      <h1 className="mt-2 text-2xl font-bold">{session.classType.name}</h1>
      {session.theme && (
        <p className="text-sm font-semibold text-brand-700">✨ {session.theme}</p>
      )}
      <p className="mb-6 text-sm text-ink-500">
        {dayLabel(session.startsAt)} · {timeLabel(session.startsAt)} ·{" "}
        {session.instructor.name}
        {session.room ? ` · ${session.room.name}` : ""}
        {session.cancelled && (
          <span className="badge ml-2 bg-red-100 text-red-700">Cancelled</span>
        )}
        {session.isPrivate && (
          <span className="badge ml-2 bg-brand-100 text-brand-700">
            Private · invite-only
          </span>
        )}
      </p>

      {session.isPrivate && session.inviteToken && !session.cancelled && (
        <div className="card mb-6 p-5">
          <h2 className="mb-1 font-semibold">Invite link</h2>
          <p className="mb-3 text-xs text-ink-500">
            Share this link only with the people you&apos;re inviting. This class
            is hidden from the site and the member schedule — it can only be
            booked through this link.
          </p>
          <CopyInviteLink token={session.inviteToken} />
        </div>
      )}

      {!session.cancelled && (
        <div className="mb-6 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <RegistrationToggle
              sessionId={session.id}
              closed={session.registrationClosed}
            />
            {session.registrationClosed ? (
              <span className="text-sm text-red-600">
                Booking is closed — members can&apos;t sign up (you still can below).
              </span>
            ) : (
              <span className="text-sm text-ink-500">Booking is open.</span>
            )}
          </div>
          <EditSessionForm
            sessionId={session.id}
            classTypes={classTypes.map((c) => ({
              id: c.id,
              name: c.active ? c.name : `${c.name} (hidden)`,
            }))}
            instructors={instructors}
            current={editCurrent}
          />
        </div>
      )}

      <div className="card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            Roster (
            {capacityLimited(session.classType.name)
              ? `${confirmed.length + activeGuests.length}/${session.capacity}`
              : `${confirmed.length + activeGuests.length} booked`}
            )
          </h2>
          {people.length > 0 && !session.cancelled && <SendWaiversButton sessionId={session.id} count={unsignedCount} />}
          {people.length > 0 && (
            <span className="text-xs text-ink-500">
              ✨ {firstTimers} first-timer{firstTimers === 1 ? "" : "s"} ·{" "}
              {[...confirmed, ...activeGuests].filter((x) => x.reachedOutAt).length} reached out
              {" · 📸 "}
              {photoCount} OK for photos
            </span>
          )}
        </div>
        {confirmed.length === 0 ? (
          <p className="text-sm text-ink-500">No-one booked yet.</p>
        ) : (
          <ul className="divide-y divide-ink-100">
            {confirmed.map((b) => (
              <li
                key={b.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="font-medium">
                    {b.user.firstName} {b.user.lastName}
                    {introBy.get(b.userId) && (
                      <Link
                        href="/admin/intro-offers"
                        className="badge ml-2 bg-brand-100 align-middle text-brand-800"
                        title={introBy.get(b.userId)!.continuing ? "Continuing after the intro" : "Not continuing after the intro"}
                      >
                        Intro · ends {introLastDay(introBy.get(b.userId)!.endsAt).replace(/^\w+, /, "")}
                      </Link>
                    )}
                  </div>
                  <div className="text-xs text-ink-500">
                    {b.user.email}
                    {b.user.phone && (
                      <>
                        {" · "}
                        <a href={`tel:${b.user.phone}`} className="text-brand-600 hover:underline">
                          {b.user.phone}
                        </a>
                      </>
                    )}
                  </div>
                  <PrefersLine user={b.user} />
                  {b.staffMode && (
                    <div className="text-xs font-medium text-brand-700">
                      {b.staffMode === "GIFT" ? "🎁 Gift" : "Exception — used their membership"}
                      {b.staffNote ? `: ${b.staffNote}` : ""}
                    </div>
                  )}
                  <div className="mt-1.5">
                    <RosterWaiver
                      kind="u"
                      id={b.userId}
                      signed={waivers.members.has(b.userId) ? { label: waiverLabel(waivers.members.get(b.userId)), photo: photoOk(waivers.members.get(b.userId)) } : null}
                      signLink={waiverLink("u", b.userId)}
                    />
                  </div>
                  <RosterChecks
                    kind="member"
                    id={b.id}
                    firstClass={prior.get(`m${b.id}`) === 0}
                    priorClasses={prior.get(`m${b.id}`) ?? 0}
                    reachedOutAt={b.reachedOutAt?.toISOString() ?? null}
                  />
                </div>
                <div className="flex items-center gap-3">
                  <AttendanceControls bookingId={b.id} status={b.status} />
                  <RemoveBookingButton
                    bookingId={b.id}
                    name={`${b.user.firstName} ${b.user.lastName}`}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {activeGuests.length > 0 && (
        <div className="card mt-4 p-5">
          <h2 className="mb-3 font-semibold">
            Guests &amp; gifts ({activeGuests.length})
          </h2>
          <ul className="divide-y divide-ink-100">
            {activeGuests.map((g) => {
              const gift = g.source === "GIFT";
              return (
                <li
                  key={g.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                >
                  <div className="min-w-0">
                    <div className="font-medium">
                      {g.firstName} {g.lastName}{" "}
                      <span className="badge ml-1 bg-clay-200 text-clay-500">
                        {gift ? "Gift" : g.source === "FREE" ? "Free guest 🎉" : "Guest"}
                      </span>
                    </div>
                    <div className="text-xs text-ink-500">
                      {[g.phone, g.email].filter(Boolean).join(" · ")}
                      {(g.phone || g.email) && " · "}
                      {gift ? "gifted by" : "guest of"} {g.host.firstName}{" "}
                      {g.host.lastName}
                    </div>
                    <div className="mt-1.5">
                      <RosterWaiver
                        kind="g"
                        id={g.id}
                        signed={waivers.guests.has(g.id) ? { label: waiverLabel(waivers.guests.get(g.id)), photo: photoOk(waivers.guests.get(g.id)) } : null}
                        signLink={waiverLink("g", g.id)}
                      />
                    </div>
                    <RosterChecks
                      kind="guest"
                      id={g.id}
                      firstClass={prior.get(`g${g.id}`) === 0}
                      priorClasses={prior.get(`g${g.id}`) ?? 0}
                      reachedOutAt={g.reachedOutAt?.toISOString() ?? null}
                    />
                  </div>
                  <GuestCancelButton id={g.id} />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {waitlist.length > 0 && (
        <div className="card mt-4 p-5">
          <h2 className="mb-3 font-semibold">Waitlist ({waitlist.length})</h2>
          <ol className="space-y-2 text-sm">
            {waitlist.map((b, i) => (
              <li
                key={b.id}
                className="flex items-center justify-between gap-3"
              >
                <span>
                  {i + 1}. {b.user.firstName} {b.user.lastName}{" "}
                  <span className="text-ink-500">— {b.user.email}</span>
                  <PrefersLine user={b.user} />
                </span>
                <RemoveBookingButton
                  bookingId={b.id}
                  name={`${b.user.firstName} ${b.user.lastName}`}
                />
              </li>
            ))}
          </ol>
        </div>
      )}

      {(cancelled.length > 0 || cancelledGuests.length > 0) && (
        <div className="card mt-4 p-5">
          <h2 className="mb-1 font-semibold">
            Cancelled ({cancelled.length + cancelledGuests.length})
          </h2>
          <p className="mb-3 text-xs text-ink-400">
            Members and guests who cancelled, or were removed by staff.
          </p>
          <ul className="divide-y divide-ink-100">
            {cancelled.map((b) => (
              <li key={b.id} className="py-2 text-sm">
                <div>
                  <span className="font-medium">
                    {b.user.firstName} {b.user.lastName}
                  </span>{" "}
                  <span className="text-ink-500">— {b.user.email}</span>
                  <span className="badge ml-2 bg-ink-100 text-ink-500">
                    {b.cancelReason ? "Removed" : "Cancelled"}
                  </span>
                </div>
                {(b.cancelReason || b.memberCancelReason) && (
                  <div className="mt-0.5 text-xs text-ink-500">
                    Reason: {b.cancelReason ?? b.memberCancelReason}
                  </div>
                )}
              </li>
            ))}
            {cancelledGuests.map((g) => (
              <li key={g.id} className="py-2 text-sm">
                <span className="font-medium">
                  {g.firstName} {g.lastName}
                </span>{" "}
                <span className="text-ink-500">
                  — guest of {g.host.firstName} {g.host.lastName}
                </span>
                <span className="badge ml-2 bg-ink-100 text-ink-500">
                  Cancelled
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card mt-4 p-5">
        <h2 className="mb-1 font-semibold">Class notes</h2>
        <p className="mb-3 text-xs text-ink-400">
          A record for this class — who gave a heads-up they couldn&apos;t make
          it, how it went, anything worth remembering.
        </p>
        <SessionNotes sessionId={session.id} initial={session.notes ?? ""} />
      </div>

      {!session.cancelled && (
        <div className="mt-4">
          <AddToClassForm sessionId={session.id} members={addable} />
        </div>
      )}
    </div>
  );
}
