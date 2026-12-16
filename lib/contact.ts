// Send a member a message the way they like to hear from us (email, text or
// both — see lib/commPrefs.ts). Logs each send. Never throws.

import { prisma } from "./db";
import { sendEmail, sendSms, smsConfigured } from "./messaging";
import { canText, wantsEmail } from "./commPrefs";

export async function messageMember(
  userId: string,
  msg: { kind: string; subject: string; email: string; text: string }
): Promise<{ email: boolean; text: boolean }> {
  const out = { email: false, text: false };
  try {
    const u = await prisma.user.findUnique({ where: { id: userId } });
    if (!u) return out;
    const textOk = canText(u) && smsConfigured();
    const sendMail = Boolean(u.email) && (wantsEmail(u) || !textOk);
    if (textOk) {
      const r = await sendSms(u.phone!, msg.text);
      out.text = r.ok;
      await prisma.messageLog.create({
        data: { userId, channel: "SMS", to: u.phone!, kind: msg.kind, status: r.simulated ? "SIMULATED" : r.ok ? "SENT" : "FAILED", error: r.error },
      });
    }
    if (sendMail) {
      const r = await sendEmail(u.email, msg.subject, msg.email);
      out.email = r.ok;
      await prisma.messageLog.create({
        data: { userId, channel: "EMAIL", to: u.email, kind: msg.kind, status: r.simulated ? "SIMULATED" : r.ok ? "SENT" : "FAILED", error: r.error },
      });
    }
  } catch {}
  return out;
}
