// Finding and merging duplicate member accounts.
//
// People sometimes sign up twice (new email, typo, or forgot they had an
// account). New sign-ups are checked against existing accounts by email and
// by phone number, and staff can merge duplicates into one account.

import { prisma } from "./db";
import { toE164 } from "./phone";

// "ja•••@gmail.com" — enough to recognise, without revealing the address.
export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  if (!domain) return "•••";
  return `${name.slice(0, Math.min(2, name.length))}•••@${domain}`;
}

// The account for an email address — its main email or one of its other
// emails (kept from a merged duplicate).
export async function findUserByAnyEmail(email: string) {
  const e = email.trim().toLowerCase();
  if (!e) return null;
  const main = await prisma.user.findFirst({ where: { email: { equals: e, mode: "insensitive" } } });
  if (main) return main;
  const other = await prisma.userEmail.findUnique({ where: { email: e }, include: { user: true } });
  return other?.user ?? null;
}

// An existing account with this email (any capitalisation) or the same phone
// number (however it was typed).
export async function findExistingAccount(input: {
  email?: string | null;
  phone?: string | null;
  excludeId?: string;
}): Promise<{ user: { id: string; email: string; firstName: string; lastName: string; role: string }; by: "email" | "phone" } | null> {
  const select = { id: true, email: true, firstName: true, lastName: true, role: true };
  const email = input.email?.trim();
  if (email) {
    const u = await prisma.user.findFirst({
      where: {
        email: { equals: email, mode: "insensitive" },
        ...(input.excludeId ? { id: { not: input.excludeId } } : {}),
      },
      select,
    });
    if (u) return { user: u, by: "email" };
    const other = await prisma.userEmail.findUnique({
      where: { email: email.toLowerCase() },
      include: { user: { select } },
    });
    if (other && other.user.id !== input.excludeId) return { user: other.user, by: "email" };
  }
  const e164 = toE164(input.phone);
  if (e164) {
    const last4 = e164.slice(-4);
    const candidates = await prisma.user.findMany({
      where: {
        phone: { contains: last4 },
        ...(input.excludeId ? { id: { not: input.excludeId } } : {}),
      },
      select: { ...select, phone: true },
      take: 50,
    });
    const u = candidates.find((c) => toE164(c.phone) === e164);
    if (u) return { user: u, by: "phone" };
  }
  return null;
}

// Groups of member accounts that look like the same person: same phone
// number, or same first + last name.
export async function possibleDuplicateGroups() {
  const members = await prisma.user.findMany({
    where: { role: "MEMBER" },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const byKey = new Map<string, typeof members>();
  const add = (key: string, m: (typeof members)[number]) => {
    const list = byKey.get(key) ?? [];
    if (!list.some((x) => x.id === m.id)) list.push(m);
    byKey.set(key, list);
  };
  for (const m of members) {
    const phone = toE164(m.phone);
    if (phone) add(`phone:${phone}`, m);
    const name = `${m.firstName} ${m.lastName}`.trim().toLowerCase().replace(/\s+/g, " ");
    if (name.length > 2) add(`name:${name}`, m);
  }
  // Merge overlapping groups (e.g. same name AND same phone) into one.
  const groups: (typeof members)[] = [];
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    const hit = groups.find((g) => g.some((x) => list.some((y) => y.id === x.id)));
    if (hit) {
      for (const m of list) {
        if (!hit.some((x) => x.id === m.id)) hit.push(m);
      }
    } else {
      groups.push([...list]);
    }
  }
  return groups;
}

// What merging `mergeId` into `keepId` will move — shown before confirming.
export async function mergePreview(mergeId: string) {
  const [memberships, bookings, sauna, events, guests] = await Promise.all([
    prisma.membership.count({ where: { userId: mergeId } }),
    prisma.booking.count({ where: { userId: mergeId } }),
    prisma.saunaBooking.count({ where: { userId: mergeId } }),
    prisma.eventRegistration.count({ where: { userId: mergeId } }),
    prisma.guestBooking.count({ where: { hostUserId: mergeId } }),
  ]);
  return { memberships, bookings, sauna, events, guests };
}

// Move everything from the duplicate account into the one being kept, then
// delete the duplicate. One transaction: all or nothing.
export async function mergeAccounts(keepId: string, mergeId: string) {
  if (keepId === mergeId) throw new Error("Pick a different account to merge.");
  const [keep, dup] = await Promise.all([
    prisma.user.findUnique({ where: { id: keepId }, include: { instructor: true } }),
    prisma.user.findUnique({ where: { id: mergeId }, include: { instructor: true } }),
  ]);
  if (!keep || !dup) throw new Error("Account not found.");
  if (keep.role !== "MEMBER" || dup.role !== "MEMBER")
    throw new Error("Only member accounts can be merged.");

  await prisma.$transaction(async (tx) => {
    // Class bookings: both accounts may be on the same class. Keep one spot.
    const keepBookings = await tx.booking.findMany({
      where: { userId: keepId },
      select: { id: true, sessionId: true, status: true },
    });
    const keepBySession = new Map(keepBookings.map((b) => [b.sessionId, b]));
    const dupBookings = await tx.booking.findMany({
      where: { userId: mergeId },
      include: { session: { include: { classType: true } } },
    });
    for (const b of dupBookings) {
      const other = keepBySession.get(b.sessionId);
      if (!other) {
        await tx.booking.update({ where: { id: b.id }, data: { userId: keepId } });
        continue;
      }
      if (other.status === "CANCELLED" && b.status !== "CANCELLED") {
        // The duplicate holds the live spot — keep that one.
        await tx.booking.delete({ where: { id: other.id } });
        await tx.booking.update({ where: { id: b.id }, data: { userId: keepId } });
      } else {
        // Already booked on the kept account: drop the duplicate spot and
        // give back any credit it used.
        if (b.membershipId && b.status === "BOOKED") {
          await tx.membership.update({
            where: { id: b.membershipId },
            data: { creditsRemaining: { increment: b.session.classType.creditCost } },
          });
        }
        await tx.booking.delete({ where: { id: b.id } });
      }
    }

    await tx.membership.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    await tx.membership.updateMany({
      where: { giftedByUserId: mergeId },
      data: { giftedByUserId: keepId },
    });
    await tx.guestBooking.updateMany({ where: { hostUserId: mergeId }, data: { hostUserId: keepId } });
    await tx.saunaBooking.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    await tx.messageLog.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    await tx.eventRegistration.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    await tx.eventRegistration.updateMany({
      where: { purchasedByUserId: mergeId },
      data: { purchasedByUserId: keepId },
    });
    await tx.eventOrder.updateMany({ where: { buyerUserId: mergeId }, data: { buyerUserId: keepId } });
    await tx.giftCode.updateMany({ where: { memberId: mergeId }, data: { memberId: keepId } });
    await tx.memberOffer.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    await tx.introOffer.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    await tx.liabilityWaiver.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    // Keep every email address: the duplicate's emails stay on this account
    // (they can still sign in with them) until the right one is confirmed.
    await tx.userEmail.updateMany({ where: { userId: mergeId }, data: { userId: keepId } });
    await tx.passwordResetToken.deleteMany({ where: { userId: mergeId } });
    if (dup.instructor && !keep.instructor) {
      await tx.instructor.update({ where: { id: dup.instructor.id }, data: { userId: keepId } });
    } else if (dup.instructor) {
      await tx.instructor.update({ where: { id: dup.instructor.id }, data: { userId: null } });
    }

    // Combine the profile details.
    const earliest = (a: Date | null, b: Date | null) =>
      a && b ? (a < b ? a : b) : a ?? b;
    const latest = (a: Date | null, b: Date | null) => (a && b ? (a > b ? a : b) : a ?? b);
    const notes = [keep.notes, dup.notes ? `(from merged account ${dup.email}) ${dup.notes}` : null]
      .filter(Boolean)
      .join("\n\n");
    const takeStripe = !keep.stripeCustomerId && dup.stripeCustomerId;
    await tx.user.update({
      where: { id: mergeId },
      data: { stripeCustomerId: null, email: `merged-${mergeId}@merged.invalid` },
    });
    await tx.user.update({
      where: { id: keepId },
      data: {
        phone: keep.phone || dup.phone,
        notes: notes || null,
        ...(takeStripe ? { stripeCustomerId: dup.stripeCustomerId } : {}),
        saunaWaiverAt: earliest(keep.saunaWaiverAt, dup.saunaWaiverAt),
        lastLoginAt: latest(keep.lastLoginAt, dup.lastLoginAt),
        lastSeenAt: latest(keep.lastSeenAt, dup.lastSeenAt),
        createdAt: keep.createdAt < dup.createdAt ? keep.createdAt : dup.createdAt,
      },
    });
    await tx.user.delete({ where: { id: mergeId } });
    if (dup.email.toLowerCase() !== keep.email.toLowerCase()) {
      await tx.userEmail.upsert({
        where: { email: dup.email.toLowerCase() },
        create: { userId: keepId, email: dup.email.toLowerCase() },
        update: { userId: keepId },
      });
    }
  });

  return { keptEmail: keep.email, mergedEmail: dup.email };
}
