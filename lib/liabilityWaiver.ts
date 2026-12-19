// Dwell Studio's General Release of Liability — signed online by members and
// guests (or recorded by staff as signed on paper). Based on the studio's own
// paper form, with additions common to fitness-studio waivers and Nebraska
// law (age of majority 19; Lancaster County venue). Have an attorney review.

import { createHmac } from "crypto";
import { prisma } from "./db";

export const WAIVER_VERSION = "2026-12";

export const LIABILITY_WAIVER_TEXT = `GENERAL RELEASE OF LIABILITY, ASSUMPTION OF RISK & HOLD HARMLESS AGREEMENT
DWELL STUDIO — Lincoln, Nebraska

PLEASE READ CAREFULLY. THIS IS A LEGAL DOCUMENT THAT AFFECTS YOUR LEGAL RIGHTS, INCLUDING YOUR RIGHT TO SUE.

1. PHYSICAL CONDITION. To the best of my knowledge, I am in good physical condition and fully able to participate in this/these exercise(s). I understand that Dwell Studio and its instructors are not medical professionals and do not provide medical advice. I have been advised to consult a physician before beginning any exercise program, especially if I am pregnant, postpartum, recovering from an injury or surgery, or have any medical condition. I will tell my instructor about any condition or injury that may affect my participation, and I will stop exercising and notify staff if I feel pain, dizziness, shortness of breath or any discomfort.

2. ASSUMPTION OF RISK. I am fully aware of the risks and hazards connected with participation in movement classes, including but not limited to: aerobics, circuit, cycle, dance, HIIT, kettlebell, pilates, drumstick, kickboxing, strength training, fusion, restorative movement, worship-centered movement, and classes where children are present (such as Mommy & Me), as well as the use of the studio's equipment (including stationary bikes, weights and mats) and the premises. These risks include, but are not limited to, muscle strains and sprains, falls, cardiac events, injury from equipment, and other physical injury or even death. I hereby elect to voluntarily participate, knowing that the associated physical activity may be hazardous to me and my property. I VOLUNTARILY ASSUME FULL RESPONSIBILITY FOR ANY RISKS OR LOSS, PROPERTY DAMAGE, OR PERSONAL INJURY, INCLUDING DEATH, that may be sustained by me, or loss or damage to property owned by me, as a result of participation in this/these class(es), whether those risks are known or unknown to me.

3. RELEASE AND WAIVER. I HEREBY RELEASE, WAIVE, DISCHARGE, AND COVENANT NOT TO SUE Dwell Studio, Breyanna Broeker, her officers, owners, instructors, volunteers, agents, and employees (hereinafter referred to as RELEASEES) from any and all liability, claims, demands, actions and causes of action whatsoever arising out of or related to any loss, damage, or injury, including death, that may be sustained by me, or to any property belonging to me, while participating in physical activity, or while on or upon the premises where the event/class is being conducted, INCLUDING ANY CLAIMS ARISING FROM THE ORDINARY NEGLIGENCE OF THE RELEASEES, to the fullest extent permitted by Nebraska law. This release does not apply to gross negligence or willful and wanton misconduct.

4. HOLD HARMLESS AND INDEMNITY. I agree to indemnify and hold harmless the RELEASEES from any loss, liability, damage or cost, including attorney's fees, that they may incur as a result of my participation or my actions at the studio, including claims brought by anyone on my behalf.

5. STUDIO RULES & PERSONAL PROPERTY. I agree to follow the instructions of Dwell Studio's instructors and staff, to use equipment only as instructed, and to wear appropriate clothing and footwear. Dwell Studio is not responsible for lost, stolen or damaged personal property.

6. CHILDREN IN CLASS. If I bring a child to a class (such as Mommy & Me), I am solely responsible for supervising my child at all times, I accept the risks described above on my child's behalf, and to the fullest extent permitted by law I release the RELEASEES and agree to indemnify them for any claim brought by or on behalf of my child.

7. MEDICAL EMERGENCIES. In the event of an injury or medical emergency, I authorize Dwell Studio staff to provide or obtain first aid and to call emergency medical services on my behalf. I understand I am responsible for any resulting medical costs.

8. BINDING EFFECT. It is my expressed intent that this release and hold harmless agreement shall bind the members of my family and spouse, if I am alive, and my heirs, assigns and personal representative, if I am deceased, and shall be deemed as a RELEASE, WAIVER, DISCHARGE, and COVENANT NOT TO SUE the above named RELEASEES. This agreement applies to this class and to all future classes, events and visits at Dwell Studio.

9. GOVERNING LAW & SEVERABILITY. I hereby further agree that this Waiver of Liability and Hold Harmless Agreement shall be construed in accordance with the laws of the State of Nebraska, and that any dispute shall be brought in the courts of Lancaster County, Nebraska. I agree that this agreement is intended to be as broad and inclusive as permitted by Nebraska law, and that if any portion is held invalid, the remainder shall continue in full legal force and effect.

10. AGE. I certify that I am at least 19 years of age (the age of majority in Nebraska). If I am under 19, my parent or legal guardian must also sign below, and by signing they agree to all of the terms above on my behalf and on their own behalf.

11. ELECTRONIC SIGNATURE. I agree that typing my name and checking the box below is my electronic signature, has the same legal effect as a handwritten signature, and that Dwell Studio may keep this agreement in electronic form.

In signing this release, I acknowledge and represent that I HAVE READ THE FOREGOING Waiver of Liability and Hold Harmless Agreement, UNDERSTAND AND SIGN IT VOLUNTARILY as my own free act and deed; no oral representations, statements or inducements, apart from the foregoing written agreements, have been made; and I EXECUTE THIS RELEASE FOR FULL, ADEQUATE AND COMPLETE CONSIDERATION FULLY INTENDING TO BE BOUND BY SAME.

This Release has been carefully read and fully understood by the undersigned. The terms have been explained to me and I am freely, knowingly and voluntarily entering into this Release effective immediately.`;

// ---- Signing links (no login needed): "u.<userId>" or "g.<guestBookingId>" -----

const SECRET = process.env.AUTH_SECRET || "breyanna-dev-secret-change-me";
const sig = (v: string) => createHmac("sha256", SECRET).update(`waiver:${v}`).digest("base64url").slice(0, 22);

export function waiverToken(kind: "u" | "g", id: string) {
  return `${kind}.${id}.${sig(`${kind}.${id}`)}`;
}
export function readWaiverToken(t: string | undefined | null): { kind: "u" | "g"; id: string } | null {
  if (!t) return null;
  const [kind, id, s] = t.split(".");
  if ((kind !== "u" && kind !== "g") || !id || !s) return null;
  return sig(`${kind}.${id}`) === s ? { kind, id } : null;
}
export function waiverLink(kind: "u" | "g", id: string) {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || "https://www.dwellstudiolnk.com").replace(/\/$/, "");
  return `${base}/sign-waiver?t=${waiverToken(kind, id)}`;
}

// ---- Who has signed ------------------------------------------------------------

const last10 = (p?: string | null) => (p ?? "").replace(/\D/g, "").slice(-10);

export async function memberWaiver(userId: string) {
  return prisma.liabilityWaiver.findFirst({ where: { userId }, orderBy: { signedAt: "desc" } });
}

// For a class roster: which members and guests have signed (a guest counts as
// signed if they signed before under the same email or phone).
export async function waiverStatus(
  people: { id: string; email: string | null; phone: string | null }[],
  guests: { id: string; email: string | null; phone: string | null }[]
) {
  const userIds = people.map((p) => p.id);
  const emails = [...people, ...guests].map((g) => g.email?.toLowerCase()).filter(Boolean) as string[];
  const rows = await prisma.liabilityWaiver.findMany({
    where: {
      OR: [
        { userId: { in: userIds } },
        { guestBookingId: { in: guests.map((g) => g.id) } },
        ...(emails.length ? [{ email: { in: emails, mode: "insensitive" as const } }] : []),
        { phone: { not: null }, userId: null },
      ],
    },
    select: { userId: true, guestBookingId: true, email: true, phone: true, signedAt: true, signedVia: true, photoConsent: true },
    orderBy: { signedAt: "desc" },
  });
  const members = new Map<string, { signedAt: Date; signedVia: string; photoConsent: boolean }>();
  for (const r of rows) if (r.userId && !members.has(r.userId)) members.set(r.userId, r);
  // A member who signed earlier as someone's guest (same email or phone).
  for (const p of people) {
    if (members.has(p.id)) continue;
    const hit = rows.find(
      (r) =>
        !r.userId &&
        ((p.email && r.email && r.email.toLowerCase() === p.email.toLowerCase()) ||
          (last10(p.phone).length === 10 && last10(r.phone) === last10(p.phone)))
    );
    if (hit) members.set(p.id, hit);
  }
  const guestMap = new Map<string, { signedAt: Date; signedVia: string; photoConsent: boolean }>();
  for (const g of guests) {
    const hit = rows.find(
      (r) =>
        r.guestBookingId === g.id ||
        (g.email && r.email && r.email.toLowerCase() === g.email.toLowerCase()) ||
        (last10(g.phone).length === 10 && last10(r.phone) === last10(g.phone))
    );
    if (hit) guestMap.set(g.id, hit);
  }
  return { members, guests: guestMap };
}
