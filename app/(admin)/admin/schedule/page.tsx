import Link from "next/link";
import { prisma } from "@/lib/db";
import { dayLabel, timeLabel, groupBy, capacityLimited } from "@/lib/format";
import { CreateSessionForm } from "@/components/admin/CreateSessionForm";
import {
  CancelSessionButton,
  RegistrationToggle,
} from "@/components/admin/SessionControls";
import { EditSessionForm } from "@/components/admin/EditSessionForm";
import { studioNow } from "@/lib/time";
import { FreeWeekForm } from "@/components/admin/FreeWeekForm";
import { ensureFreeWeekRefunds, freeWeekOver, getFreeWeek } from "@/lib/freeWeek";

export const dynamic = "force-dynamic";

export default async function AdminSchedulePage() {
  await ensureFreeWeekRefunds();
  const freeWeek = await getFreeWeek();
  // Show today's classes for the whole day (Central), not just ones still ahead.
  const now = studioNow();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const [classTypes, instructors, sessions] = await Promise.all([
    // Include hidden (not-public) class types too, so staff can still schedule
    // them; active ones first, hidden ones labeled.
    prisma.classType.findMany({
      orderBy: [{ active: "desc" }, { name: "asc" }],
      select: { id: true, name: true, active: true },
    }),
    prisma.instructor.findMany({ orderBy: { name: "asc" } }),
    prisma.classSession.findMany({
      where: { startsAt: { gte: startOfToday }, cancelled: false },
      orderBy: { startsAt: "asc" },
      include: {
        classType: true,
        instructor: true,
        room: true,
        bookings: {
          where: { status: { in: ["BOOKED", "WAITLISTED", "ATTENDED", "NO_SHOW"] } },
          select: { status: true },
        },
      },
    }),
  ]);

  const byDay = groupBy(sessions, (s) => s.startsAt.toDateString());
  // Label hidden (not-public) types in the pickers.
  const classTypeOpts = classTypes.map((c) => ({
    id: c.id,
    name: c.active ? c.name : `${c.name} (hidden)`,
  }));

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 text-2xl font-bold">Schedule</h1>
          <p className="text-sm text-ink-500">
            Add classes and manage upcoming sessions.
          </p>
        </div>
        <Link href="/admin/schedule/history" className="btn-secondary text-sm">
          Past classes →
        </Link>
      </div>

      <section
        className={`card mb-6 p-5 ${freeWeek.enabled && !freeWeekOver(freeWeek, now) ? "border-brand-300 ring-2 ring-brand-200" : ""}`}
      >
        <h2 className="mb-3 font-semibold">🎉 Free class days</h2>
        <FreeWeekForm value={freeWeek} />
      </section>

      <div className="mb-8">
        <CreateSessionForm
          classTypes={classTypeOpts}
          instructors={instructors}
        />
      </div>

      <h2 className="mb-3 text-lg font-semibold">Upcoming sessions</h2>
      {sessions.length === 0 && (
        <div className="card p-6 text-center text-ink-500">
          Nothing scheduled yet — add your first class above.
        </div>
      )}

      <div className="space-y-6">
        {[...byDay.entries()].map(([day, list]) => (
          <section key={day}>
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-ink-500">
              {dayLabel(new Date(day))}
            </h3>
            <div className="space-y-2">
              {list.map((s) => {
                const confirmed = s.bookings.filter(
                  (b) => b.status !== "WAITLISTED"
                ).length;
                const waitlisted = s.bookings.filter(
                  (b) => b.status === "WAITLISTED"
                ).length;
                return (
                  <div key={s.id} className="card flex items-center gap-4 p-4">
                    <span
                      className="h-10 w-1.5 rounded-full"
                      style={{ backgroundColor: s.classType.color }}
                    />
                    <div className="w-16 shrink-0">
                      <div className="font-semibold">{timeLabel(s.startsAt)}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{s.classType.name}</span>
                        {s.theme && (
                          <span className="text-xs font-semibold text-brand-700">✨ {s.theme}</span>
                        )}
                        {s.isPrivate && (
                          <span className="badge bg-brand-100 text-brand-700">
                            Private
                          </span>
                        )}
                        {s.registrationClosed && (
                          <span className="badge bg-red-100 text-red-700">
                            Booking closed
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-ink-500">
                        {s.instructor.name}
                        {s.room ? ` · ${s.room.name}` : ""}
                      </div>
                    </div>
                    <div className="text-right text-sm">
                      <div className="font-semibold">
                        {capacityLimited(s.classType.name)
                          ? `${confirmed}/${s.capacity}`
                          : `${confirmed} booked`}
                      </div>
                      {waitlisted > 0 && (
                        <div className="text-xs text-amber-600">
                          +{waitlisted} waiting
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Link
                        href={`/admin/schedule/${s.id}`}
                        className="btn-ghost text-xs"
                      >
                        Roster
                      </Link>
                      <EditSessionForm
                        sessionId={s.id}
                        classTypes={classTypeOpts}
                        instructors={instructors}
                        current={{
                          classTypeId: s.classTypeId,
                          instructorId: s.instructorId,
                          roomName: s.room?.name ?? "",
                          date: s.startsAt.toISOString().slice(0, 10),
                          time: s.startsAt.toISOString().slice(11, 16),
                          capacity: s.capacity,
                          isPrivate: s.isPrivate,
                          theme: s.theme,
                        }}
                      />
                      <RegistrationToggle
                        sessionId={s.id}
                        closed={s.registrationClosed}
                      />
                      <CancelSessionButton sessionId={s.id} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
