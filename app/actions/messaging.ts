"use server";

import { canText, wantsEmail } from "@/lib/commPrefs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { resolveAudience } from "@/lib/audiences";
import {
  sendEmail,
  sendSms,
  sendEmailBatch,
  emailConfigured,
  smsConfigured,
} from "@/lib/messaging";
import { toE164, formatPhone } from "@/lib/phone";
import {
  AUTOMATIONS,
  TRIGGER_KEYS,
  ensureAutomations,
  automationDef,
} from "@/lib/automations";
import { randomUUID } from "crypto";

async function requireStaff() {
  const user = await getCurrentUser();
  if (!user || !isStaff(user.role)) throw new Error("Not authorized");
  return user;
}

// Run async work over a list in small concurrent batches.
async function inBatches<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

export async function sendCampaign(_prev: unknown, formData: FormData) {
  const staff = await requireStaff();

  const channel = String(formData.get("channel") || "EMAIL") as "EMAIL" | "SMS";
  const audience = String(formData.get("audience") || "all");
  const subject = String(formData.get("subject") || "").trim();
  const body = String(formData.get("body") || "").trim();

  if (!body) return { error: "Please write a message." };
  // Don't pretend to send: if the channel isn't connected nothing would arrive.
  if (channel === "SMS" && !smsConfigured())
    return {
      error:
        "Texting isn't connected yet, so this text wouldn't reach anyone. See “Email & text setup” at the top of this page — or use Members → Copy phone numbers to text from your phone.",
    };
  if (channel === "EMAIL" && !emailConfigured())
    return {
      error:
        "Email isn't connected yet, so this wouldn't reach anyone. See “Email & text setup” at the top of this page.",
    };
  if (channel === "EMAIL" && !subject)
    return { error: "Please add a subject line for emails." };

  // The composer always submits the exact checked recipient ids (a segment can
  // be picked, then individuals unchecked). Fall back to resolving the segment
  // server-side only if no explicit list was sent.
  const ids = String(formData.get("memberIds") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  let recipients;
  if (ids.length > 0) {
    const found = await prisma.user.findMany({
      where: { id: { in: ids }, role: "MEMBER" },
    });
    // Preserve the submitted order.
    const pos = new Map(ids.map((id, i) => [id, i]));
    recipients = found.sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
  } else {
    recipients = await resolveAudience(audience);
  }

  if (recipients.length === 0)
    return { error: "Please choose at least one person to message." };

  // Respect how each person likes to hear from us: texts only to people who
  // agreed to texts (and didn't reply STOP); emails to everyone except those
  // who chose texts only.
  const reachable = recipients.filter((r) => (channel === "EMAIL" ? wantsEmail(r) : canText(r)));

  if (reachable.length === 0) {
    return {
      error:
        channel === "EMAIL"
          ? "No members in this audience have an email address."
          : "No one in this group has chosen to receive texts yet (they choose email, text or both when they sign up or open the app).",
    };
  }

  const campaign = await prisma.campaign.create({
    data: {
      channel,
      subject: channel === "EMAIL" ? subject : null,
      body,
      audience,
      status: "DRAFT",
      recipientCount: reachable.length,
    },
  });

  let sent = 0;
  let failed = 0;
  let simulatedAny = false;

  // Collected per-recipient delivery records, written in one go at the end.
  const logs: {
    userId: string;
    to: string;
    status: string;
    error: string | null;
  }[] = [];

  if (channel === "EMAIL") {
    // Send in batches of up to 100 in a SINGLE Resend request each — this avoids
    // the per-second rate limit that was failing most recipients. If a batch
    // request fails, fall back to individual sends so we can record exactly who
    // failed and why.
    for (let i = 0; i < reachable.length; i += 100) {
      const chunk = reachable.slice(i, i + 100);
      const batch = await sendEmailBatch(
        chunk.map((r) => ({ to: r.email!, subject, text: body }))
      );
      if (batch.ok) {
        if (batch.simulated) simulatedAny = true;
        for (const r of chunk) {
          sent++;
          logs.push({
            userId: r.id,
            to: r.email!,
            status: batch.simulated ? "SIMULATED" : "SENT",
            error: null,
          });
        }
      } else {
        // Granular fallback (throttled to respect the rate limit).
        for (const r of chunk) {
          const result = await sendEmail(r.email!, subject, body);
          if (result.simulated) simulatedAny = true;
          if (result.ok) {
            sent++;
            logs.push({
              userId: r.id,
              to: r.email!,
              status: result.simulated ? "SIMULATED" : "SENT",
              error: null,
            });
          } else {
            failed++;
            logs.push({
              userId: r.id,
              to: r.email!,
              status: "FAILED",
              error: result.error ?? "Send failed.",
            });
          }
          await new Promise((res) => setTimeout(res, 250));
        }
      }
    }
  } else {
    await inBatches(reachable, 4, async (r) => {
      const result = await sendSms(r.phone!, body);
      if (result.simulated) simulatedAny = true;
      if (result.ok) sent++;
      else failed++;
      logs.push({
        userId: r.id,
        to: r.phone!,
        status: result.simulated ? "SIMULATED" : result.ok ? "SENT" : "FAILED",
        error: result.error ?? null,
      });
    });
  }

  if (logs.length > 0) {
    await prisma.messageLog.createMany({
      data: logs.map((l) => ({
        campaignId: campaign.id,
        userId: l.userId,
        channel,
        to: l.to,
        kind: "campaign",
        status: l.status,
        error: l.error,
      })),
    });
  }

  await prisma.campaign.update({
    where: { id: campaign.id },
    data: {
      status: failed > 0 && sent === 0 ? "FAILED" : "SENT",
      sentCount: sent,
      failedCount: failed,
      simulated: simulatedAny,
      sentAt: new Date(),
      createdById: staff.id,
    },
  });

  revalidatePath("/admin/messages");
  return {
    ok: true,
    sent,
    failed,
    simulated: simulatedAny,
    total: reachable.length,
  };
}

// Send a test email to the signed-in staff member and report exactly what
// happened, so email delivery can be diagnosed from inside the CRM.
export async function sendTestEmail() {
  const staff = await requireStaff();
  const from = process.env.RESEND_FROM || "onboarding@resend.dev (Resend default)";
  const result = await sendEmail(
    staff.email,
    "Dwell Studio — test email ✅",
    "This is a test from your Dwell Studio CRM.\n\nIf you're reading this, email delivery is working. If you never receive it, the send failed — check the on-screen result in the CRM."
  );
  return {
    to: staff.email,
    from,
    replyToConfigured: Boolean(process.env.RESEND_REPLY_TO),
    ...result,
  };
}

// Send a test text to a number the staff member chooses.
export async function sendTestText(phone: string) {
  await requireStaff();
  if (!smsConfigured())
    return { ok: false, error: "Texting isn't connected yet." };
  const to = toE164(phone);
  if (!to) return { ok: false, error: `Not a valid phone number: ${phone}` };
  const r = await sendSms(
    to,
    "Dwell Studio test text ✅ If you got this, texting from your CRM works."
  );
  return r.ok ? { ok: true, to: formatPhone(to) } : { ok: false, error: r.error };
}

// Update an existing automation (built-in default or a custom one), keyed by
// its unique `key`.
export async function saveAutomation(_prev: unknown, formData: FormData) {
  await requireStaff();
  await ensureAutomations();

  const key = String(formData.get("key") || "");
  const existing = await prisma.automation.findUnique({ where: { key } });
  if (!existing) return { error: "That automation no longer exists." };

  const enabled = formData.get("enabled") === "on";
  const channel = String(formData.get("channel") || "EMAIL") as
    | "EMAIL"
    | "SMS"
    | "BOTH";
  const subject = String(formData.get("subject") || "").trim();
  const template = String(formData.get("template") || "").trim();

  if (!template) return { error: "The message template can't be empty." };

  await prisma.automation.update({
    where: { key },
    data: { enabled, channel, subject: subject || null, template },
  });

  revalidatePath("/admin/automations");
  return { ok: true };
}

// Create a new automation for a trigger, optionally scoped to one class type.
export async function createAutomation(_prev: unknown, formData: FormData) {
  await requireStaff();
  await ensureAutomations();

  const trigger = String(formData.get("trigger") || "");
  const def = automationDef(trigger);
  if (!def) return { error: "Please choose a valid trigger." };

  const classTypeIdRaw = String(formData.get("classTypeId") || "").trim();
  const classTypeId = classTypeIdRaw || null;

  if (classTypeId && !def.supportsClassType) {
    return { error: "This automation can't be limited to a class type." };
  }
  if (classTypeId) {
    const ct = await prisma.classType.findUnique({ where: { id: classTypeId } });
    if (!ct) return { error: "That class type no longer exists." };
    // Only one custom automation per (trigger, class type) to keep it simple.
    const dupe = await prisma.automation.findFirst({
      where: { trigger, classTypeId },
    });
    if (dupe) {
      return {
        error: "There's already a version of this automation for that class.",
      };
    }
  }

  const channel = String(formData.get("channel") || "EMAIL") as
    | "EMAIL"
    | "SMS"
    | "BOTH";
  const name = String(formData.get("name") || "").trim();
  const subject = String(formData.get("subject") || "").trim();
  const template = String(formData.get("template") || "").trim();

  if (!template) return { error: "The message template can't be empty." };

  await prisma.automation.create({
    data: {
      key: randomUUID(),
      trigger,
      name,
      classTypeId,
      channel,
      enabled: true,
      subject: subject || null,
      template,
    },
  });

  revalidatePath("/admin/automations");
  return { ok: true };
}

// Delete a custom automation. Built-in defaults (keyed by their trigger) can't
// be deleted — turn them off instead.
export async function deleteAutomation(key: string) {
  await requireStaff();
  if (TRIGGER_KEYS.includes(key)) {
    return { error: "You can turn the default off, but it can't be deleted." };
  }
  await prisma.automation.deleteMany({ where: { key } });
  revalidatePath("/admin/automations");
  return { ok: true };
}
