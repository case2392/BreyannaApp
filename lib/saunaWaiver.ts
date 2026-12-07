// Sauna liability waiver: signed once before a member's first session. Each
// signed copy is kept on their account and emailed to the studio (and to the
// member for their records).

import { prisma } from "./db";
import { sendEmail } from "./messaging";
import { getSaunaSettings } from "./sauna";
import { composeWaiver } from "./saunaShared";

export function latestWaiver(userId: string) {
  return prisma.saunaWaiver.findFirst({ where: { userId }, orderBy: { signedAt: "desc" } });
}

export async function hasSignedWaiver(userId: string) {
  return (await prisma.saunaWaiver.count({ where: { userId } })) > 0;
}

export async function signWaiver(
  userId: string,
  input: { signedName: string; healthNotes?: string; agree: boolean }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const name = input.signedName.trim().slice(0, 120);
  const notes = input.healthNotes?.trim().slice(0, 2000) || null;
  if (!input.agree) return { ok: false, error: "Please tick the box to agree to the waiver." };
  if (name.split(/\s+/).length < 2)
    return { ok: false, error: "Please type your full name (first and last) to sign." };

  const [user, s] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    getSaunaSettings(),
  ]);
  if (!user) return { ok: false, error: "Please sign in." };
  const text = composeWaiver(s);
  const signedAt = new Date();
  await prisma.$transaction([
    prisma.saunaWaiver.create({ data: { userId, signedName: name, healthNotes: notes, text, signedAt } }),
    prisma.user.update({ where: { id: userId }, data: { saunaWaiverAt: signedAt } }),
  ]);

  const when = signedAt.toLocaleString("en-US", {
    timeZone: "America/Chicago",
    dateStyle: "long",
    timeStyle: "short",
  });
  const summary =
    `Member: ${user.firstName} ${user.lastName}\n` +
    `Email: ${user.email}\n` +
    (user.phone ? `Phone: ${user.phone}\n` : "") +
    `Signed (typed signature): ${name}\n` +
    `Signed on: ${when} (Central)\n` +
    `Health conditions or concerns: ${notes ?? "None shared"}\n`;

  // To the studio's inbox, with everything they agreed to.
  await sendEmail(
    s.waiverEmail,
    `Sauna waiver signed: ${user.firstName} ${user.lastName}${notes ? " — health notes included" : ""}`,
    `${summary}\n----------------------------------------\n\n${text}`
  ).catch(() => {});
  // A copy for the member.
  if (user.email) {
    await sendEmail(
      user.email,
      "Your Dwell sauna waiver",
      `Hi ${user.firstName},\n\nThank you for signing the Dwell Studio sauna waiver — here's a copy for your records.\n\n${summary}\n----------------------------------------\n\n${text}\n\nSee you in the sauna!\nDwell Studio`
    ).catch(() => {});
  }
  return { ok: true };
}
