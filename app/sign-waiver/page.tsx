import Link from "next/link";
import { prisma } from "@/lib/db";
import { getCurrentUser, isStaff } from "@/lib/auth";
import { LIABILITY_WAIVER_TEXT, memberWaiver, readWaiverToken } from "@/lib/liabilityWaiver";
import { LiabilityWaiverForm } from "@/components/LiabilityWaiverForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign your waiver · Dwell Studio", robots: { index: false, follow: false } };

// The General Release of Liability: from a signing link (members and guests,
// no login needed) or for the signed-in member.
export default async function SignWaiverPage({ searchParams }: { searchParams: { t?: string } }) {
  const me = await getCurrentUser();
  const t = readWaiverToken(searchParams.t);
  let name: string | null = null;
  let already: Date | null = null;
  if (t?.kind === "g") {
    const g = await prisma.guestBooking.findUnique({ where: { id: t.id } });
    if (g) name = `${g.firstName} ${g.lastName}`;
  } else {
    const uid = t?.kind === "u" ? t.id : me?.id;
    const u = uid ? await prisma.user.findUnique({ where: { id: uid } }) : null;
    if (u) {
      name = `${u.firstName} ${u.lastName}`;
      already = (await memberWaiver(u.id))?.signedAt ?? null;
    }
  }
  const studioDevice = Boolean(t && me && isStaff(me.role));

  return (
    <main id="main-content" className="min-h-screen bg-gradient-to-br from-brand-50 via-ink-50 to-clay-100 px-4 py-8">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-5 text-center">
          <p className="eyebrow">Dwell Studio</p>
          <h1 className="mt-1 text-3xl font-semibold">General Release of Liability</h1>
          {name && (
            <p className="mt-2 text-sm text-ink-600">
              For <b>{name}</b>
              {studioDevice ? " — signing on the studio's device" : ""}
            </p>
          )}
        </div>
        {!name ? (
          <div className="card p-6 text-center text-sm text-ink-700">
            {searchParams.t ? "This signing link isn't valid — please ask the studio for a new one." : "Please sign in to sign your waiver."}
            {!searchParams.t && (
              <div className="mt-3">
                <Link href="/login?next=/sign-waiver" className="btn-primary">
                  Sign in
                </Link>
              </div>
            )}
          </div>
        ) : (
          <>
            {already && (
              <p className="mb-4 rounded-xl bg-green-50 px-4 py-3 text-sm text-green-800">
                ✓ Already signed on {already.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.
                You don&apos;t need to sign again, but you&apos;re welcome to (for example, to update your emergency contact).
              </p>
            )}
            <LiabilityWaiverForm token={searchParams.t} name={name} waiverText={LIABILITY_WAIVER_TEXT} studioDevice={studioDevice} />
          </>
        )}
      </div>
    </main>
  );
}
