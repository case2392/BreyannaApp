import { prisma } from "@/lib/db";
import { commPrefLabel } from "@/lib/commPrefs";
import { shortDate, timeAgo } from "@/lib/format";
import { AddMemberForm } from "@/components/admin/MemberTools";
import { MembersTable, type MemberRow } from "@/components/admin/MembersTable";
import { possibleDuplicateGroups } from "@/lib/accounts";

export const dynamic = "force-dynamic";

export default async function MembersPage() {
  const now = new Date();
  const members = await prisma.user.findMany({
    where: { role: "MEMBER" },
    orderBy: { createdAt: "desc" },
    include: {
      memberships: {
        where: {
          OR: [
            { status: "ACTIVE", expiresAt: { gt: now } },
            { status: "PAST_DUE" },
          ],
        },
        include: { plan: true },
      },
      _count: { select: { bookings: true } },
      otherEmails: { select: { email: true } },
    },
  });

  const rows: MemberRow[] = members.map((m) => {
    const active = m.memberships.filter((mm) => mm.status === "ACTIVE");
    const renewing = active.find((mm) => mm.autoRenew);
    return {
      id: m.id,
      firstName: m.firstName,
      lastName: m.lastName,
      email: m.email,
      otherEmails: m.otherEmails.map((e) => e.email),
      phone: m.phone,
      commPref: m.smsOptOutAt && m.commPref === "TEXT" ? "💬 Text (replied STOP)" : commPrefLabel(m.commPref),
      plans: Array.from(new Set(active.map((mm) => mm.plan.name))),
      pastDue: m.memberships.some((mm) => mm.status === "PAST_DUE"),
      renews: renewing ? shortDate(renewing.expiresAt) : null,
      lastSeen: timeAgo(m.lastSeenAt ?? m.lastLoginAt),
      joined: shortDate(m.createdAt),
      bookings: m._count.bookings,
    };
  });

  const dupGroups = await possibleDuplicateGroups();

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-bold">Members</h1>
      </div>

      {dupGroups.length > 0 && (
        <details className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-ink-800">
          <summary className="cursor-pointer font-semibold text-amber-800">
            ⚠ {dupGroups.length} possible duplicate account{dupGroups.length === 1 ? "" : "s"} — review
          </summary>
          <p className="mt-2 text-xs text-ink-600">
            Same phone number or same name. Open the account you want to keep, then use
            “Duplicate accounts” on their profile to merge the other one in.
          </p>
          <ul className="mt-2 space-y-2">
            {dupGroups.map((g, i) => (
              <li key={i} className="flex flex-wrap gap-x-4 gap-y-1">
                {g.map((m) => (
                  <a
                    key={m.id}
                    href={`/admin/members/${m.id}`}
                    className="font-medium text-brand-700 underline-offset-2 hover:underline"
                  >
                    {m.firstName} {m.lastName}{" "}
                    <span className="font-normal text-ink-500">({m.email})</span>
                  </a>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="mb-4">
        <AddMemberForm />
      </div>

      <MembersTable members={rows} />
    </div>
  );
}
