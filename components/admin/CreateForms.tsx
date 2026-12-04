"use client";

import { SaleFields } from "@/components/admin/SaleFields";
import { BulletEditor } from "@/components/admin/BulletEditor";
import {
  PlanCategoryPicker,
  SaunaIncludedField,
  BonusClassesField,
  AddOnField,
  kindOptions,
} from "@/components/admin/PlanCategoryPicker";
import { useRef, useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import {
  createClassType,
  createInstructor,
  createPlan,
  createRoom,
} from "@/app/actions/admin";
import { PlanChecklist, type PlanOpt } from "@/components/admin/PlanChecklist";
import {
  ClassAccessChecklist,
  type ClassAccessOpt,
} from "@/components/admin/ClassAccessChecklist";

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={pending}>
      {pending ? "Saving…" : label}
    </button>
  );
}

function Err({ msg }: { msg?: string }) {
  if (!msg) return null;
  return (
    <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      {msg}
    </p>
  );
}

export function CreateClassTypeForm({ plans = [] }: { plans?: PlanOpt[] }) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await createClassType(prev, fd);
      if (res?.ok) ref.current?.reset();
      return res;
    },
    {} as { error?: string; ok?: boolean }
  );

  return (
    <form ref={ref} action={action} className="card p-5">
      <h3 className="mb-4 font-semibold">New class type</h3>
      <Err msg={state?.error} />
      <div className="space-y-3">
        <div>
          <label className="label">Name</label>
          <input name="name" className="input" placeholder="e.g. Vinyasa Yoga" required />
        </div>
        <div>
          <label className="label">Description</label>
          <input name="description" className="input" placeholder="Optional" />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="label">Minutes</label>
            <input name="duration" type="number" className="input" defaultValue={60} />
          </div>
          <div>
            <label className="label">Capacity</label>
            <input name="capacity" type="number" className="input" defaultValue={12} />
          </div>
          <div>
            <label className="label">Credits</label>
            <input name="creditCost" type="number" className="input" defaultValue={1} />
          </div>
        </div>
        <div>
          <label className="label">Color</label>
          <input name="color" type="color" className="h-10 w-16 rounded border border-ink-200" defaultValue="#6A7A5F" />
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="free" />
          <span className="text-sm text-ink-700">
            Free class — anyone can book without a membership or credits
          </span>
        </label>
        <PlanChecklist plans={plans} />
      </div>
      <div className="mt-4">
        <Submit label="Add class type" />
      </div>
    </form>
  );
}

export function CreateInstructorForm() {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await createInstructor(prev, fd);
      if (res?.ok) ref.current?.reset();
      return res;
    },
    {} as { error?: string; ok?: boolean }
  );

  return (
    <form ref={ref} action={action} className="card p-5">
      <h3 className="mb-4 font-semibold">New instructor</h3>
      <Err msg={state?.error} />
      <div className="space-y-3">
        <div>
          <label className="label">Name</label>
          <input name="name" className="input" required />
        </div>
        <div>
          <label className="label">Bio</label>
          <input name="bio" className="input" placeholder="Optional" />
        </div>
      </div>
      <div className="mt-4">
        <Submit label="Add instructor" />
      </div>
    </form>
  );
}

export function CreateRoomForm() {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await createRoom(prev, fd);
      if (res?.ok) ref.current?.reset();
      return res;
    },
    {} as { error?: string; ok?: boolean }
  );

  return (
    <form ref={ref} action={action} className="card p-5">
      <h3 className="mb-4 font-semibold">New room</h3>
      <Err msg={state?.error} />
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2">
          <label className="label">Room name</label>
          <input name="name" className="input" placeholder="e.g. Cycle Room" required />
        </div>
        <div>
          <label className="label">Capacity</label>
          <input name="capacity" type="number" className="input" defaultValue={12} />
        </div>
      </div>
      <div className="mt-4">
        <Submit label="Add room" />
      </div>
    </form>
  );
}

export function CreatePlanForm({
  classTypes = [],
  bonusClassTypes = [],
  otherPlans = [],
}: {
  classTypes?: ClassAccessOpt[];
  bonusClassTypes?: { id: string; name: string }[];
  otherPlans?: { id: string; name: string }[];
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState("PACK");
  const [category, setCategory] = useState("CLASS");
  const sauna = category === "SAUNA";
  const [state, action] = useFormState(
    async (prev: unknown, fd: FormData) => {
      const res = await createPlan(prev, fd);
      if (res?.ok) {
        ref.current?.reset();
        setKind("PACK");
        setCategory("CLASS");
      }
      return res;
    },
    {} as { error?: string; ok?: boolean }
  );
  const unlimited = kind === "UNLIMITED";

  return (
    <form ref={ref} action={action} className="card p-5">
      <h3 className="mb-4 font-semibold">New plan</h3>
      <Err msg={state?.error} />
      <div className="space-y-3">
        <PlanCategoryPicker
          value={category}
          onChange={(v) => {
            setCategory(v);
            if (v === "SAUNA" && kind === "PACK") setKind("DROP_IN");
          }}
        />
        <div>
          <label className="label">Name</label>
          <input
            name="name"
            className="input"
            placeholder={sauna ? "e.g. Sauna 5-Session Pack" : "e.g. 10-Class Pack"}
            required
          />
        </div>
        <div>
          <label className="label">Description</label>
          <input name="description" className="input" placeholder="Optional" />
        </div>
        <div>
          <label className="label">Badge (optional)</label>
          <input name="badge" className="input" maxLength={24} placeholder="e.g. Most popular" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Type</label>
            <select
              name="kind"
              className="input"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              {kindOptions(category).map((o) => (
                <option key={o.v} value={o.v}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Price ($)</label>
            <input name="price" type="number" step="0.01" className="input" defaultValue={0} />
          </div>
          {!unlimited && (
            <div>
              <label className="label">{sauna ? "Sessions" : "Credits"}</label>
              <input
                key={`${category}-${kind}`}
                name="credits"
                type="number"
                className="input"
                defaultValue={kind === "DROP_IN" ? 1 : sauna ? 5 : 10}
              />
            </div>
          )}
        </div>
        <p className="text-xs text-ink-400">
          {unlimited
            ? "Renews automatically each month on the day the member signs up."
            : `Never expire — they count down as ${sauna ? "sauna sessions" : "classes"} are booked.`}
        </p>
        {!sauna && (
        <>
        <div>
          <label className="label">Only for classes containing (optional)</label>
          <input name="restrictedClass" className="input" placeholder="e.g. Mommy" />
          <p className="mt-1 text-xs text-ink-400">
            Leave blank for all classes. Set (e.g. &quot;Mommy&quot;) to limit this
            plan to matching class types only.
          </p>
        </div>
        <div>
          <label className="label">
            {unlimited ? "Guest passes per month" : "Guest passes with this pass"}
          </label>
          <input
            name="guestPasses"
            type="number"
            min="0"
            className="input"
            defaultValue={0}
          />
          <p className="mt-1 text-xs text-ink-400">
            {unlimited
              ? "Free guest spots this plan gives each month (reset on renewal). 0 = none."
              : "Free guest spots that come with the pass and stay until used, like class credits. 0 = none."}
          </p>
        </div>
        </>
        )}
      </div>
      <div className="mt-4">
        <SaleFields idPrefix="new-plan" monthly={unlimited} />
      </div>
      {!sauna && (
        <div className="mt-4">
          <SaunaIncludedField />
        </div>
      )}
      {!sauna && bonusClassTypes.length > 0 && (
        <div className="mt-4">
          <BonusClassesField classTypes={bonusClassTypes} />
        </div>
      )}
      <div className="mt-4">
        <BulletEditor initial={[]} automatic={[]} custom={false} />
      </div>
      {otherPlans.length > 0 && (
        <div className="mt-4">
          <AddOnField plans={otherPlans} />
        </div>
      )}
      {!sauna && (
        <div className="mt-4">
          <ClassAccessChecklist classTypes={classTypes} />
        </div>
      )}
      <div className="mt-4">
        <Submit label="Add plan" />
      </div>
    </form>
  );
}
