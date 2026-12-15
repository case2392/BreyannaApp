import { prisma } from "./db";
import { capacityLimited } from "./format";
import { freeGuestDay, getFreeWeek, inFreeWeek } from "./freeWeek";
import { introWindows } from "./intro";
import type { Membership, MembershipPlan } from "@prisma/client";

type MembershipWithPlan = Membership & { plan: MembershipPlan };

export type BookResult =
  | { ok: true; status: "BOOKED" | "WAITLISTED" }
  | { ok: false; error: string };

// How many guest passes a set of memberships makes available right now.
export function availableGuestPasses(
  memberships: {
    plan: { guestPassesPerMonth: number };
    guestPassesBonus: number;
    guestPassesUsed: number;
  }[]
): number {
  return memberships.reduce(
    (sum, m) =>
      sum +
      Math.max(
        0,
        m.plan.guestPassesPerMonth + m.guestPassesBonus - m.guestPassesUsed
      ),
    0
  );
}

// Count how many people currently hold a confirmed spot (members + guests).
async function countBooked(sessionId: string): Promise<number> {
  const [members, guests] = await Promise.all([
    prisma.booking.count({
      where: { sessionId, status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] } },
    }),
    prisma.guestBooking.count({
      where: { sessionId, status: { in: ["BOOKED", "ATTENDED", "NO_SHOW"] } },
    }),
  ]);
  return members + guests;
}

// Find the member's usable membership for a given credit cost.
// Prefers UNLIMITED, then the pack expiring soonest with enough credits.
// A membership covers a class if its plan isn't restricted, or the class name
// contains the plan's restriction keyword (e.g. a Mommy & Me membership only
// covers classes with "Mommy" in the name).
export function planCoversClass(
  plan: { restrictedClass: string | null },
  className: string
): boolean {
  const r = plan.restrictedClass?.trim();
  if (!r) return true;
  return className.toLowerCase().includes(r.toLowerCase());
}

// Parse a comma-separated list of plan ids; null when empty.
export function parsePlanIds(raw: string | null | undefined): string[] | null {
  const ids = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ids.length > 0 ? ids : null;
}

// Who may book a class, resolved once per booking.
export type ClassAccess = {
  name: string;
  classTypeId?: string;
  // Explicit list chosen by staff on the class type. When set, it is the ONLY
  // rule: a membership qualifies iff its plan is in this list.
  allowedPlanIds: string[] | null;
  // Fallback (no explicit list): the class is gated to its own plan.
  gated: boolean;
};

// Can this specific membership book this class?
function membershipCoversClass(
  membership: {
    planId: string;
    plan: { restrictedClass: string | null; kind: string; category?: string };
    grandfathered: boolean;
  },
  access: ClassAccess
): boolean {
  // Sauna plans only ever book the sauna.
  if (membership.plan.category === "SAUNA") return false;
  // 1) Staff picked exactly which plans can book this class — that's final.
  if (access.allowedPlanIds) {
    return access.allowedPlanIds.includes(membership.planId);
  }
  // 2) Fallback for classes not configured yet. Gated classes need a plan
  //    dedicated to them. Older packs bought before gating stay grandfathered —
  //    but never single-class (drop-in) passes, which are for adult classes only.
  const grandfathered =
    membership.grandfathered && membership.plan.kind !== "DROP_IN";
  if (access.gated && !grandfathered) {
    const r = membership.plan.restrictedClass?.trim();
    return Boolean(r) && access.name.toLowerCase().includes(r!.toLowerCase());
  }
  return planCoversClass(membership.plan, access.name);
}

// Fallback gating for classes with no explicit plan list: staff ticked the old
// "Only bookable with its own pack" option, or a plan is dedicated to the class
// by its "only for classes containing" keyword.
export async function classIsGated(classType: {
  name: string;
  requiresMatchingPlan: boolean;
}): Promise<boolean> {
  if (classType.requiresMatchingPlan) return true;
  const plans = await prisma.membershipPlan.findMany({
    where: { restrictedClass: { not: null } },
    select: { restrictedClass: true },
  });
  const name = classType.name.toLowerCase();
  return plans.some((p) => {
    const r = p.restrictedClass?.trim().toLowerCase();
    return Boolean(r) && name.includes(r!);
  });
}

// Resolve who may book a class type.
export async function classAccess(classType: {
  id?: string;
  name: string;
  requiresMatchingPlan: boolean;
  allowedPlanIds: string | null;
}): Promise<ClassAccess> {
  const allowedPlanIds = parsePlanIds(classType.allowedPlanIds);
  return {
    name: classType.name,
    classTypeId: classType.id,
    allowedPlanIds,
    gated: allowedPlanIds ? false : await classIsGated(classType),
  };
}

// 2-week intro memberships only cover classes inside the intro's dates
// (e.g. Grand Opening: Dec 21 – Jan 3); other memberships are unchanged.
async function withinIntroDates<T extends { id: string; source: string }>(list: T[], at?: Date): Promise<T[]> {
  const intros = list.filter((m) => m.source === "INTRO");
  if (!at || intros.length === 0) return list;
  const win = await introWindows(intros.map((m) => m.id));
  return list.filter((m) => {
    if (m.source !== "INTRO") return true;
    const w = win.get(m.id);
    return !w || (at >= w.start && at < w.end);
  });
}

async function findUsableMembership(
  userId: string,
  creditCost: number,
  access: ClassAccess,
  // Staff override: any class membership or pack works, whatever the class.
  override = false,
  // When the class starts (studio time) — a 2-week intro only covers its dates.
  sessionStartsAt?: Date
): Promise<MembershipWithPlan | null> {
  const now = new Date();
  const memberships = await withinIntroDates(
    await prisma.membership.findMany({
      where: { userId, status: "ACTIVE", expiresAt: { gt: now } },
      include: { plan: true },
      orderBy: { expiresAt: "asc" },
    }),
    sessionStartsAt
  );

  const usable = override
    ? memberships.filter((m) => m.plan.category !== "SAUNA")
    : memberships.filter((m) => membershipCoversClass(m, access));

  const unlimited = usable.find((m) => m.plan.kind === "UNLIMITED");
  if (unlimited) return unlimited;

  return (
    usable.find(
      (m) => m.plan.kind !== "UNLIMITED" && m.creditsRemaining >= creditCost
    ) ?? null
  );
}

// ---- Monthly bonus classes ---------------------------------------------------
// A plan can include N classes a month from classes it can't normally book
// (e.g. Mommy & Me Unlimited: 1 adult class a month). Counted per calendar
// month of the class; cancelling frees it up again.

type Tx = Pick<typeof prisma, "booking" | "membership">;

export async function bonusUsedInMonth(membershipId: string, d: Date, db: Tx = prisma) {
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
  return db.booking.count({
    where: {
      bonusMembershipId: membershipId,
      status: { in: ["BOOKED", "WAITLISTED", "ATTENDED", "NO_SHOW"] },
      session: { startsAt: { gte: start, lt: end } },
    },
  });
}

// The member's memberships with a bonus that can be used on this class type,
// and whether one still has a bonus left for the class's month.
export async function findBonusMembership(
  userId: string,
  classTypeId: string,
  startsAt: Date
) {
  const list = await prisma.membership.findMany({
    where: {
      userId,
      status: "ACTIVE",
      expiresAt: { gt: new Date() },
      plan: { category: "CLASS", bonusClassesPerMonth: { gt: 0 } },
    },
    include: { plan: true },
    orderBy: { expiresAt: "asc" },
  });
  const eligible = list.filter((m) =>
    (parsePlanIds(m.plan.bonusClassTypeIds) ?? []).includes(classTypeId)
  );
  for (const m of eligible) {
    if ((await bonusUsedInMonth(m.id, startsAt)) < m.plan.bonusClassesPerMonth)
      return { membership: m, usedUp: null };
  }
  return { membership: null, usedUp: eligible[0] ?? null };
}

// "This class can only be booked with: …" — listing only plans someone can
// actually buy, plus a nudge if they qualify for an add-on that covers it.
async function allowedPlansMessage(userId: string, allowedPlanIds: string[]) {
  const plans = await prisma.membershipPlan.findMany({
    where: { id: { in: allowedPlanIds }, active: true },
    select: { name: true, requiresPlanIds: true },
  });
  const forSale = plans.filter((p) => !p.requiresPlanIds).map((p) => p.name);
  const mine = await prisma.membership.findMany({
    where: { userId, status: "ACTIVE", expiresAt: { gt: new Date() } },
    select: { planId: true },
  });
  const myIds = new Set(mine.map((m) => m.planId));
  const addOn = plans.find((p) =>
    (p.requiresPlanIds ?? "").split(",").some((id) => myIds.has(id))
  );
  return (
    (forSale.length ? `This class can be booked with: ${forSale.join(", ")}.` : "This class isn't included in your plan.") +
    (addOn ? ` Or add the ${addOn.name} from your Plans page.` : "")
  );
}

// Book a member into a class (or waitlist them if it is full).
// Staff booking on a member's behalf can pass opts.staff to book even when
// registration is closed, and opts.comp to add them without requiring/using credits.
export async function bookClass(
  userId: string,
  sessionId: string,
  opts?: {
    staff?: boolean;
    comp?: boolean;
    allowPrivate?: boolean;
    override?: boolean;
    // Staff exception note (why a gift/override was given).
    note?: string;
  }
): Promise<BookResult> {
  const session = await prisma.classSession.findUnique({
    where: { id: sessionId },
    include: { classType: true },
  });
  if (!session) return { ok: false, error: "Class not found." };
  if (session.cancelled) return { ok: false, error: "This class was cancelled." };
  // Invite-only classes can only be booked via their invite link (or by staff).
  if (session.isPrivate && !opts?.staff && !opts?.allowPrivate)
    return { ok: false, error: "This class is invite-only." };
  if (!opts?.staff && session.registrationClosed)
    return { ok: false, error: "Registration for this class is closed." };

  // Already have a booking? (unique constraint also guards this)
  const existing = await prisma.booking.findUnique({
    where: { userId_sessionId: { userId, sessionId } },
  });
  if (existing && existing.status !== "CANCELLED") {
    return { ok: false, error: "Already on the list for this class." };
  }

  const creditCost = session.classType.creditCost;
  // Free community classes, free class days (e.g. Grand Opening week) and
  // staff comps need no membership or credits.
  const isFree = session.classType.free || inFreeWeek(await getFreeWeek(), session.startsAt);

  let membership: MembershipWithPlan | null = null;
  let bonus: MembershipWithPlan | null = null;
  if (!isFree && !opts?.comp) {
    const access = await classAccess(session.classType);
    membership = await findUsableMembership(
      userId,
      creditCost,
      access,
      Boolean(opts?.staff && opts?.override),
      session.startsAt
    );
    // Not covered? Their plan may include a monthly bonus class for this one.
    let bonusUsedUp: MembershipWithPlan | null = null;
    if (!membership) {
      const b = await findBonusMembership(userId, session.classTypeId, session.startsAt);
      bonus = b.membership;
      bonusUsedUp = b.usedUp;
    }
    if (!membership && !bonus && bonusUsedUp) {
      const n = bonusUsedUp.plan.bonusClassesPerMonth;
      const month = session.startsAt.toLocaleDateString("en-US", {
        month: "long",
        timeZone: "UTC",
      });
      return {
        ok: false,
        error: `You've used your ${n === 1 ? "" : `${n} `}bonus class${n === 1 ? "" : "es"} for ${month} with your ${bonusUsedUp.plan.name}. Buy a single class to book this one.`,
      };
    }
    if (!membership && !bonus && opts?.staff && opts?.override) {
      return {
        ok: false,
        error:
          "They don't have a class membership or pack with credits left — add them as a gift instead.",
      };
    }
    if (!membership && !bonus) {
      // On a 2-week intro, but this class is outside its dates?
      const intro = await prisma.introOffer.findFirst({
        where: { userId, status: "ACTIVE" },
        orderBy: { createdAt: "desc" },
      });
      if (intro) {
        const w = (await introWindows([intro.introMembershipId ?? ""])).get(intro.introMembershipId ?? "");
        if (w && (session.startsAt < w.start || session.startsAt >= w.end)) {
          const fmt = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
          return {
            ok: false,
            error:
              session.startsAt >= w.end
                ? `Your 2-week intro covers classes ${fmt(w.start)} – ${fmt(new Date(w.end.getTime() - 60e3))}. Classes after that are booked with your membership, which starts ${fmt(w.end)} — you can book this one then.`
                : `Your 2-week intro starts ${fmt(w.start)} — this class is before then.`,
          };
        }
      }
      // If they have an active membership that just doesn't cover this class
      // style, give a clearer message than "you need a membership".
      const activeCount = await prisma.membership.count({
        where: { userId, status: "ACTIVE", expiresAt: { gt: new Date() } },
      });
      return {
        ok: false,
        error: access.allowedPlanIds
          ? await allowedPlansMessage(userId, access.allowedPlanIds)
          : access.gated
          ? `This class can only be booked with a ${session.classType.name} membership or pack.`
          : activeCount > 0
          ? "Your membership doesn't cover this class — buy a single class or class pack to book it."
          : "You need an active membership or class pack to book.",
      };
    }
  }

  // Capacity/waitlist only applies to cycle classes (limited bikes); other
  // classes are effectively unlimited and always confirm.
  const limited = capacityLimited(session.classType.name);
  const taken = limited ? await countBooked(sessionId) : 0;
  const isFull = limited && taken >= session.capacity;
  const status = isFull ? "WAITLISTED" : "BOOKED";

  // Only charge a credit for a confirmed spot (not free, not unlimited, not waitlisted).
  const chargeCredit =
    !isFree &&
    status === "BOOKED" &&
    membership !== null &&
    membership.plan.kind !== "UNLIMITED";
  const membershipId = chargeCredit && membership ? membership.id : null;
  const bonusMembershipId = bonus?.id ?? null;
  const staffMode = opts?.staff ? (opts.comp ? "GIFT" : opts.override ? "OVERRIDE" : null) : null;
  const staffNote = staffMode ? opts?.note?.trim().slice(0, 300) || null : null;

  try {
  await prisma.$transaction(async (tx) => {
    // Re-check the monthly bonus inside the transaction (double taps).
    if (bonus && (await bonusUsedInMonth(bonus.id, session.startsAt, tx)) >= bonus.plan.bonusClassesPerMonth)
      throw new Error("BONUS_USED");
    if (existing) {
      await tx.booking.update({
        where: { id: existing.id },
        data: {
          status,
          membershipId,
          bonusMembershipId,
          staffMode,
          staffNote,
          createdAt: new Date(),
        },
      });
    } else {
      await tx.booking.create({
        data: {
          userId,
          sessionId,
          status,
          membershipId,
          bonusMembershipId,
          staffMode,
          staffNote,
        },
      });
    }
    if (membershipId) {
      await tx.membership.update({
        where: { id: membershipId },
        data: { creditsRemaining: { decrement: creditCost } },
      });
    }
  });
  } catch (e: any) {
    if (e?.message === "BONUS_USED")
      return { ok: false, error: "You've already used your bonus class for that month." };
    throw e;
  }

  return { ok: true, status };
}

type CancelResult =
  | { ok: false; error: string }
  | { ok: true; promotedUserId: string | null; sessionId: string };

type BookingForCancel = Awaited<
  ReturnType<typeof findBookingForCancel>
>;

function findBookingForCancel(bookingId: string) {
  return prisma.booking.findUnique({
    where: { id: bookingId },
    include: { session: { include: { classType: true } } },
  });
}

// Cancel a booking on a member's own request: refund the credit and promote the
// first person waiting.
export async function cancelBooking(
  userId: string,
  bookingId: string
): Promise<CancelResult> {
  const booking = await findBookingForCancel(bookingId);
  if (!booking || booking.userId !== userId)
    return { ok: false, error: "Booking not found." };
  if (booking.status === "CANCELLED")
    return { ok: false, error: "Already cancelled." };
  return cancelBookingRecord(booking);
}

// Staff removes a member from a roster, optionally noting why. Same refund and
// waitlist-promotion behaviour as a self-cancel.
export async function staffCancelBooking(
  bookingId: string,
  reason?: string
): Promise<CancelResult> {
  const booking = await findBookingForCancel(bookingId);
  if (!booking) return { ok: false, error: "Booking not found." };
  if (booking.status === "CANCELLED")
    return { ok: false, error: "Already cancelled." };
  return cancelBookingRecord(booking, { reason });
}

// Shared cancel + refund + waitlist-promotion, used by member and staff cancels.
async function cancelBookingRecord(
  booking: NonNullable<BookingForCancel>,
  opts?: { reason?: string }
): Promise<CancelResult> {
  const reason = opts?.reason?.trim() || null;

  // Captures who (if anyone) was promoted off the waitlist, so the caller can
  // notify them. Set inside the transaction.
  let promotedUserId: string | null = null;
  // Free classes / free class days: whoever is next gets the spot free.
  const freeClass =
    booking.session.classType.free || inFreeWeek(await getFreeWeek(), booking.session.startsAt);

  await prisma.$transaction(async (tx) => {
    // Refund the credit that was spent, if any.
    if (booking.membershipId) {
      await tx.membership.update({
        where: { id: booking.membershipId },
        data: {
          creditsRemaining: {
            increment: booking.session.classType.creditCost,
          },
        },
      });
    }
    await tx.booking.update({
      where: { id: booking.id },
      data: { status: "CANCELLED", membershipId: null, cancelReason: reason },
    });

    // If a confirmed spot opened up, promote the longest-waiting person.
    const wasConfirmed = booking.status === "BOOKED";
    if (wasConfirmed) {
      const next = await tx.booking.findFirst({
        where: { sessionId: booking.sessionId, status: "WAITLISTED" },
        orderBy: { createdAt: "asc" },
        include: { session: { include: { classType: true } } },
      });
      if (next) {
        // Try to charge a credit from their best membership.
        const now = new Date();
        const memberships = await withinIntroDates(
          await tx.membership.findMany({
            where: {
              userId: next.userId,
              status: "ACTIVE",
              expiresAt: { gt: now },
            },
            include: { plan: true },
            orderBy: { expiresAt: "asc" },
          }),
          next.session.startsAt
        );
        const cost = next.session.classType.creditCost;
        const className = next.session.classType.name;
        const nextAccess = await classAccess(next.session.classType);
        const usable = memberships.filter((m) =>
          membershipCoversClass(m, nextAccess)
        );
        const unlimited = usable.find((m) => m.plan.kind === "UNLIMITED");
        const pack = usable.find(
          (m) => m.plan.kind !== "UNLIMITED" && m.creditsRemaining >= cost
        );
        const chosen = unlimited ?? pack;
        if (freeClass) {
          await tx.booking.update({
            where: { id: next.id },
            data: { status: "BOOKED", membershipId: null, bonusMembershipId: null },
          });
          promotedUserId = next.userId;
        } else if (next.bonusMembershipId) {
          // Waiting on their monthly bonus class — no credit to charge.
          await tx.booking.update({
            where: { id: next.id },
            data: { status: "BOOKED" },
          });
          promotedUserId = next.userId;
        } else if (chosen) {
          const charge = chosen.plan.kind !== "UNLIMITED";
          await tx.booking.update({
            where: { id: next.id },
            data: { status: "BOOKED", membershipId: charge ? chosen.id : null },
          });
          if (charge) {
            await tx.membership.update({
              where: { id: chosen.id },
              data: { creditsRemaining: { decrement: cost } },
            });
          }
          promotedUserId = next.userId;
        }
        // If they have no usable membership, leave them waitlisted.
      }
    }
  });

  return { ok: true, promotedUserId, sessionId: booking.sessionId };
}

// ---- Guest passes ---------------------------------------------------------

export type GuestInput = {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string | null;
};

// Book a guest into a class using one of the host member's guest passes.
export async function bookGuest(
  hostUserId: string,
  sessionId: string,
  guest: GuestInput,
  opts?: { staff?: boolean }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const firstName = guest.firstName.trim();
  const lastName = guest.lastName.trim();
  const phone = guest.phone.trim();
  const email = (guest.email ?? "").trim() || null;
  if (!firstName || !lastName)
    return { ok: false, error: "Enter the guest's first and last name." };
  if (phone.replace(/\D/g, "").length < 10)
    return { ok: false, error: "Please enter your guest's phone number (10 digits) — we need it to welcome them." };

  const session = await prisma.classSession.findUnique({
    where: { id: sessionId },
    include: { classType: true },
  });
  if (!session) return { ok: false, error: "Class not found." };
  if (session.cancelled) return { ok: false, error: "This class was cancelled." };
  if (!opts?.staff && session.registrationClosed)
    return { ok: false, error: "Registration for this class is closed." };

  // Free guest days (e.g. Grand Opening week): no guest pass needed or used —
  // one free guest per member per class.
  const freeGuest = freeGuestDay(await getFreeWeek(), session.startsAt);
  let usable: { id: string } | null = null;
  if (freeGuest) {
    const already = await prisma.guestBooking.count({
      where: { sessionId, hostUserId, source: "FREE", status: { not: "CANCELLED" } },
    });
    if (already > 0 && !opts?.staff)
      return { ok: false, error: "You've already added your free guest for this class — one per class this week." };
  } else {
    const now = new Date();
    const memberships = await prisma.membership.findMany({
      where: { userId: hostUserId, status: "ACTIVE", expiresAt: { gt: now } },
      include: { plan: true },
    });
    usable =
      memberships.find(
        (m) => m.plan.guestPassesPerMonth + m.guestPassesBonus - m.guestPassesUsed > 0
      ) ?? null;
    if (!usable)
      return { ok: false, error: "You don't have any guest passes available." };
  }

  if (capacityLimited(session.classType.name)) {
    const taken = await countBooked(sessionId);
    if (taken >= session.capacity)
      return { ok: false, error: "This class is full." };
  }

  await prisma.$transaction([
    prisma.guestBooking.create({
      data: {
        sessionId,
        hostUserId,
        membershipId: usable?.id ?? null,
        source: freeGuest ? "FREE" : "PASS",
        firstName,
        lastName,
        phone,
        email,
        status: "BOOKED",
      },
    }),
    ...(usable
      ? [
          prisma.membership.update({
            where: { id: usable.id },
            data: { guestPassesUsed: { increment: 1 } },
          }),
        ]
      : []),
  ]);

  return { ok: true };
}

// Cancel a guest booking and refund the pass.
export async function cancelGuestBooking(
  guestBookingId: string
): Promise<{ ok: boolean; sessionId?: string }> {
  const gb = await prisma.guestBooking.findUnique({
    where: { id: guestBookingId },
  });
  if (!gb || gb.status === "CANCELLED") return { ok: false };
  await prisma.$transaction([
    prisma.guestBooking.update({
      where: { id: gb.id },
      data: { status: "CANCELLED" },
    }),
    ...(gb.membershipId
      ? [
          prisma.membership.update({
            where: { id: gb.membershipId },
            data: { guestPassesUsed: { decrement: 1 } },
          }),
        ]
      : []),
  ]);
  return { ok: true, sessionId: gb.sessionId };
}
