import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db";
import { toE164 } from "@/lib/phone";
import { notifyStudio } from "@/lib/notify";

// Twilio calls this when someone texts the studio number (set it as the
// "incoming messages" webhook). Records STOP / START so we never text someone
// who opted out. Twilio itself sends the standard STOP/HELP replies.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STOP = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE"];
const START = ["START", "YES", "UNSTOP", "OPTIN"];

// Twilio signs each request: HMAC-SHA1 of the URL + sorted params.
function validSignature(url: string, params: Record<string, string>, signature: string | null) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token || !signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const expected = createHmac("sha1", token).update(data).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

const empty = () => new NextResponse("<Response></Response>", { headers: { "Content-Type": "text/xml" } });

export async function POST(request: Request) {
  const raw = await request.text();
  const params = Object.fromEntries(new URLSearchParams(raw));
  const base = (process.env.NEXT_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  const url = base ? `${base}/api/twilio/inbound` : request.url;
  if (!validSignature(url, params, request.headers.get("x-twilio-signature")))
    return new NextResponse("Forbidden", { status: 403 });

  const from = toE164(params.From ?? "");
  const word = (params.Body ?? "").trim().toUpperCase();
  if (!from) return empty();

  // Their account(s) with this number (numbers are typed many ways).
  const last10 = from.replace(/\D/g, "").slice(-10);
  const users = (await prisma.user.findMany({ where: { phone: { not: null } }, select: { id: true, phone: true, firstName: true, lastName: true } })).filter(
    (u) => (u.phone ?? "").replace(/\D/g, "").slice(-10) === last10
  );

  if (STOP.includes(word)) {
    await prisma.user.updateMany({ where: { id: { in: users.map((u) => u.id) } }, data: { smsOptOutAt: new Date() } });
  } else if (START.includes(word)) {
    await prisma.user.updateMany({
      where: { id: { in: users.map((u) => u.id) } },
      data: { smsOptOutAt: null, smsConsentAt: new Date() },
    });
  } else if (word !== "HELP" && word !== "INFO" && params.Body?.trim()) {
    // A real reply — pass it on to the studio.
    const who = users[0] ? `${users[0].firstName} ${users[0].lastName}` : from;
    await notifyStudio(`Text from ${who}`, `${who} (${from}) texted the studio number:\n\n${params.Body.trim()}`);
  }
  return empty();
}
