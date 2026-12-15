"use client";

import { useState, useTransition } from "react";
import { book, unbook, undoBooking } from "@/app/actions/member";
import { ReasonDialog } from "@/components/ReasonDialog";
import { ClassDialog, type ClassInfo } from "@/components/ClassDialog";

type Props = {
  sessionId: string;
  bookingId?: string;
  myStatus?: "BOOKED" | "WAITLISTED" | null;
  isFull: boolean;
  started: boolean;
  closed?: boolean;
  // Class details — when given, "Book" asks to confirm first.
  info?: ClassInfo;
  // When they booked (for "Oops, undo" in the first few minutes).
  bookedAtIso?: string | null;
};

const UNDO_MS = 15 * 60e3;

export function BookButton({
  sessionId,
  bookingId,
  myStatus,
  isFull,
  started,
  closed,
  info,
  bookedAtIso,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [justBooked, setJustBooked] = useState(false);

  function doBook() {
    setError(null);
    startTransition(async () => {
      const res = await book(sessionId);
      if (!res.ok) setError(res.error ?? "Something went wrong.");
      else {
        setConfirming(false);
        setJustBooked(true);
      }
    });
  }
  // With class details, a tap on Book opens a confirmation first.
  const startBook = () => (info ? setConfirming(true) : doBook());

  function doUndo() {
    if (!bookingId) return;
    setError(null);
    startTransition(async () => {
      const res = await undoBooking(bookingId);
      if (!res.ok) setError(res.error ?? "Something went wrong.");
      else setJustBooked(false);
    });
  }
  const canUndo =
    Boolean(bookingId) &&
    (myStatus === "BOOKED" || myStatus === "WAITLISTED") &&
    (justBooked || (bookedAtIso ? Date.now() - new Date(bookedAtIso).getTime() < UNDO_MS : false));

  const [asking, setAsking] = useState(false);

  // Leaving a waitlist needs no reason; cancelling a booked spot does.
  function doCancel(reason?: string) {
    if (!bookingId) return;
    setError(null);
    startTransition(async () => {
      const res = await unbook(bookingId, reason);
      if (!res.ok) setError(res.error ?? "Something went wrong.");
      else setAsking(false);
    });
  }

  if (started) {
    return <span className="text-xs text-ink-500">Closed</span>;
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {/* Booked/waitlisted members can still leave, even once booking closes. */}
      {confirming && info && (
        <ClassDialog info={info} title={isFull ? "Join the waitlist?" : "Book this class?"} onClose={() => setConfirming(false)}>
          {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={doBook} disabled={pending} className="btn-primary">
              {pending ? "Booking…" : isFull ? "Yes, join the waitlist" : "Yes, book my spot"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="btn-ghost">
              Not now
            </button>
          </div>
        </ClassDialog>
      )}
      {canUndo && (
        <button onClick={doUndo} disabled={pending} className="text-[11px] font-medium text-ink-500 underline hover:text-red-600">
          {pending ? "…" : "Oops, undo"}
        </button>
      )}
      {myStatus === "BOOKED" && !canUndo && (
        <button onClick={() => setAsking(true)} disabled={pending} className="btn-secondary text-xs">
          {pending ? "…" : "Cancel"}
        </button>
      )}
      {asking && (
        <ReasonDialog
          title="Cancel this class?"
          intro="Your spot will open up for someone else, and any credit you used comes back to you."
          reasons={["I'm sick", "Schedule conflict", "Family / kids", "Travel", "Other"]}
          confirmLabel="Cancel my spot"
          pending={pending}
          error={error}
          onConfirm={(reason) => doCancel(reason)}
          onClose={() => setAsking(false)}
        />
      )}
      {myStatus === "WAITLISTED" && !canUndo && (
        <button onClick={() => doCancel()} disabled={pending} className="btn-secondary text-xs">
          {pending ? "…" : "Leave waitlist"}
        </button>
      )}
      {!myStatus && closed && (
        <span className="text-xs text-ink-500">Registration closed</span>
      )}
      {!myStatus && !closed && !isFull && (
        <button onClick={startBook} disabled={pending} className="btn-primary text-xs">
          {pending ? "…" : "Book"}
        </button>
      )}
      {!myStatus && !closed && isFull && (
        <button onClick={startBook} disabled={pending} className="btn-secondary text-xs">
          {pending ? "…" : "Join waitlist"}
        </button>
      )}
      {error && !confirming && <span className="max-w-[10rem] text-right text-xs text-red-600">{error}</span>}
    </div>
  );
}
