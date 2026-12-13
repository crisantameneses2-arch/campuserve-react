import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "../../firebase";

export type RegistrarActor = {
  id: string;
  name: string;
};

export type ClaimingPeriod = "AM" | "PM";
const DEFAULT_DAILY_CLAIMING_CAPACITY = 30;
let defaultScheduleEnsure: Promise<void> | null = null;

const scheduleWindowEnd = (from: Date) => new Date(from.getFullYear(), from.getMonth() + 1, 7);

const validateFutureWeekday = (claimDate: string) => {
  const date = new Date(`${claimDate}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (!claimDate || Number.isNaN(date.getTime()) || date < today) throw new Error("Choose today or a future weekday.");
  const windowEnd = new Date(today.getFullYear(), today.getMonth() + 1, 7);
  if (date > windowEnd) throw new Error("Claiming schedules are available through this month's end and the following week.");
  if (date.getDay() === 0 || date.getDay() === 6) throw new Error("Claiming schedules are available on weekdays only.");
};

/** Maintains the automatic weekday base through this month's end and the following week. */
export async function ensureDefaultClaimingSchedules() {
  if (!defaultScheduleEnsure) {
    defaultScheduleEnsure = (async () => {
      const snapshot = await getDocs(collection(db, "claimingSchedules"));
      const byDatePeriod = new Map<string, (typeof snapshot.docs)[number]>();
      snapshot.docs.forEach((item) => {
        const data = item.data();
        const date = String(data.claimDate || "");
        const period = String(data.period || data.timeSlot || "").toUpperCase();
        const key = `${date}_${period}`;
        const current = byDatePeriod.get(key);
        if (date && (period === "AM" || period === "PM") && (!current || (!current.data().isHeadDefault && data.isHeadDefault))) {
          byDatePeriod.set(key, item);
        }
      });

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const windowEnd = scheduleWindowEnd(today);
      // Only existing default schedules in the maintained window need their
      // assigned requests recounted. Other requests cannot affect these slots.
      const defaultScheduleIds: string[] = [];
      for (const schedule of byDatePeriod.values()) {
        const data = schedule.data();
        if (!data.isHeadDefault || !/^\d{4}-\d{2}-\d{2}$/.test(data.claimDate)) continue;
        const date = new Date(`${data.claimDate}T00:00:00`);
        if (date >= today && date <= windowEnd && date.getDay() !== 0 && date.getDay() !== 6) {
          defaultScheduleIds.push(schedule.id);
        }
      }

      const assignedCounts = new Map<string, number>();
      for (let start = 0; start < defaultScheduleIds.length; start += 30) {
        const scheduleIds = defaultScheduleIds.slice(start, start + 30);
        const assignedRequests = await getDocs(query(
          collection(db, "document_requests"),
          where("claiming_schedule_id", "in", scheduleIds),
        ));
        assignedRequests.forEach((item) => {
          const data = item.data();
          if (["COMPLETED", "EXPIRED", "DECLINED", "CANCELLED"].includes(String(data.status || ""))) return;
          const scheduleId = String(data.claiming_schedule_id || "");
          assignedCounts.set(scheduleId, (assignedCounts.get(scheduleId) || 0) + 1);
        });
      }

      let batch = writeBatch(db);
      let writes = 0;
      const flush = async () => {
        if (!writes) return;
        const committingBatch = batch;
        batch = writeBatch(db);
        writes = 0;
        await committingBatch.commit();
      };
      const retentionCutoff = new Date(today);
      retentionCutoff.setDate(retentionCutoff.getDate() - 30);
      const retentionCutoffKey = `${retentionCutoff.getFullYear()}-${String(retentionCutoff.getMonth() + 1).padStart(2, "0")}-${String(retentionCutoff.getDate()).padStart(2, "0")}`;
      snapshot.docs.forEach((item) => {
        const claimDate = String(item.data().claimDate || "");
        if (/^\d{4}-\d{2}-\d{2}$/.test(claimDate) && claimDate < retentionCutoffKey) {
          batch.delete(item.ref);
          writes += 1;
        }
      });
      if (writes >= 450) await flush();
      for (let offset = 0; ; offset += 1) {
        const date = new Date(today);
        date.setDate(date.getDate() + offset);
        if (date > windowEnd) break;
        if (date.getDay() === 0 || date.getDay() === 6) continue;
        const claimDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
        for (const period of ["AM", "PM"] as const) {
          const key = `${claimDate}_${period}`;
          const existing = byDatePeriod.get(key);
          if (existing) {
            const data = existing.data();
            if (data.isHeadDefault) {
              const baseCapacity = Math.ceil(DEFAULT_DAILY_CLAIMING_CAPACITY / 2);
              const accountAdditions = { ...(data.accountAdditions || {}) } as Record<string, number>;
              const capacity = baseCapacity + Object.values(accountAdditions).reduce((sum, value) => sum + Number(value || 0), 0);
              const available = Math.max(0, capacity - (assignedCounts.get(existing.id) || 0));
              batch.set(existing.ref, {
                isHeadDefault: true,
                isAutoDefault: true,
                baseCapacity,
                accountAdditions,
                slotCapacity: capacity,
                availableSlot: available,
                availableSlots: available,
                updatedAt: serverTimestamp(),
              }, { merge: true });
              continue;
            }
            const oldCapacity = Number(data.slotCapacity || 0);
            const oldAvailable = Number(data.availableSlot ?? data.availableSlots ?? oldCapacity);
            const baseCapacity = Math.ceil(DEFAULT_DAILY_CLAIMING_CAPACITY / 2);
            const legacyAdded = Math.max(0, oldCapacity - baseCapacity);
            const accountAdditions = { ...(data.accountAdditions || {}) } as Record<string, number>;
            if (legacyAdded && !Object.values(accountAdditions).some((value) => Number(value) === legacyAdded)) {
              accountAdditions[`legacy:${existing.id}`] = legacyAdded;
            }
            const capacity = baseCapacity + Object.values(accountAdditions).reduce((sum, value) => sum + Number(value || 0), 0);
            const available = Math.max(0, oldCapacity ? oldAvailable + (capacity - oldCapacity) : baseCapacity);
            batch.set(existing.ref, {
              isHeadDefault: true,
              isAutoDefault: true,
              baseCapacity,
              accountAdditions,
              slotCapacity: capacity,
              availableSlot: available,
              availableSlots: available,
              updatedAt: serverTimestamp(),
            }, { merge: true });
          } else {
            const scheduleRef = doc(db, "claimingSchedules", key);
            const periodCapacity = DEFAULT_DAILY_CLAIMING_CAPACITY / 2;
            batch.set(scheduleRef, {
              scheduleId: scheduleRef.id,
              claimDate,
              timeSlot: period,
              period,
              isHeadDefault: true,
              isAutoDefault: true,
              baseCapacity: periodCapacity,
              accountAdditions: {},
              slotCapacity: periodCapacity,
              availableSlot: periodCapacity,
              availableSlots: periodCapacity,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              createdBy: "system:daily-default",
              createdByName: "System daily default",
            });
          }
          writes += 1;
          if (writes >= 450) await flush();
        }
      }
      await flush();
    })().catch((error) => {
      defaultScheduleEnsure = null;
      throw error;
    });
  }
  return defaultScheduleEnsure;
}

const makePaymentStubCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "PAY-";
  for (let i = 0; i < 8; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
};

const makeClaimStubCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "CLM-";
  for (let i = 0; i < 8; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
};

const writeActivityLog = (
  transaction: any,
  actor: RegistrarActor,
  action: string,
  description: string,
  requestId?: string,
  details: Record<string, unknown> = {},
) => {
  const activityRef = doc(collection(db, "activityLogs"));

  transaction.set(activityRef, {
    actor_id: actor.id,
    actor_name: actor.name,
    actor_role: "registrar",
    action,
    description,
    request_id: requestId || null,
    timestamp: serverTimestamp(),
    details,
  });
};

/**
 * Approves a pending request and creates its payment queue stub.
 * The student must pay the Cashier before processing can begin.
 */
export async function approveDocumentRequest(
  requestDocumentId: string,
  requestId: string,
  actor: RegistrarActor,
  priceUpdates: { id: string; unit_price: number; quantity: number }[] = [],
) {
  const requestRef = doc(db, "document_requests", requestDocumentId);

  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(requestRef);
    const detailRefs = priceUpdates.map((item) => doc(db, "document_request_details", item.id));
    const detailSnapshots = await Promise.all(detailRefs.map((ref) => transaction.get(ref)));

    if (!snapshot.exists()) {
      throw new Error("This request no longer exists.");
    }

    const request = snapshot.data();

    if (request.status !== "PENDING") {
      throw new Error("This request has already been handled. Refresh the request list.");
    }

    if (request.payment_stub_code) {
      throw new Error("A payment stub already exists for this request.");
    }

    let totalAmount = Number(request.total_amount || 0);
    if (priceUpdates.length) {
      detailSnapshots.forEach((detail, index) => {
        if (!detail.exists() || String(detail.data().request_id || "") !== requestId) {
          throw new Error("A requested document could not be verified. Refresh and try again.");
        }
        const update = priceUpdates[index];
        const quantity = Math.max(1, Number(update.quantity || 1));
        const unitPrice = Number(update.unit_price);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error("Enter a valid price for each Other document.");
        const subtotal = unitPrice * quantity;
        totalAmount += subtotal - Number(detail.data().subtotal || 0);
        transaction.update(detailRefs[index], { unit_price: unitPrice, subtotal, updated_at: serverTimestamp() });
      });
    }

    const paymentStubCode = makePaymentStubCode();

    transaction.update(requestRef, {
      status: "APPROVED",
      payment_stub_code: paymentStubCode,
      payment_status: "UNPAID",
      ...(priceUpdates.length ? { total_amount: totalAmount } : {}),
      approved_at: serverTimestamp(),
      approved_by: actor.id,
      approved_by_name: actor.name,
      updated_at: serverTimestamp(),
    });

    writeActivityLog(
      transaction,
      actor,
      "REQUEST_APPROVED",
      `Approved request ${requestId} and generated a payment stub.`,
      requestId,
      {
        previous_status: "PENDING",
        new_status: "APPROVED",
        payment_status: "UNPAID",
        payment_stub_code: paymentStubCode,
        ...(priceUpdates.length ? { total_amount: totalAmount } : {}),
      },
    );

    return paymentStubCode;
  });
}

/**
 * Starts processing only after the Cashier confirms payment.
 */
export async function startPaidDocumentProcessing(
  requestDocumentId: string,
  requestId: string,
  actor: RegistrarActor,
) {
  const requestRef = doc(db, "document_requests", requestDocumentId);

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(requestRef);

    if (!snapshot.exists()) {
      throw new Error("This request no longer exists.");
    }

    const request = snapshot.data();

    if (request.status !== "APPROVED") {
      throw new Error("Only approved requests can enter processing.");
    }

    if (request.payment_status !== "PAID") {
      throw new Error("Payment has not yet been confirmed by the Cashier.");
    }

    transaction.update(requestRef, {
      status: "PROCESSING",
      processing_started_at: serverTimestamp(),
      processing_started_by: actor.id,
      processing_started_by_name: actor.name,
      updated_at: serverTimestamp(),
    });

    writeActivityLog(
      transaction,
      actor,
      "PROCESSING_STARTED",
      `Started processing request ${requestId}.`,
      requestId,
      {
        previous_status: "APPROVED",
        new_status: "PROCESSING",
        payment_status: "PAID",
      },
    );
  });
}

/**
 * Marks a request ready for pickup and generates its separate claim stub.
 * This is NOT the payment queue stub.
 */
export async function markDocumentReadyForPickup(
  requestDocumentId: string,
  requestId: string,
  actor: RegistrarActor,
) {
  const requestRef = doc(db, "document_requests", requestDocumentId);

  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(requestRef);

    if (!snapshot.exists()) {
      throw new Error("This request no longer exists.");
    }

    const request = snapshot.data();

    if (request.status !== "PROCESSING") {
      throw new Error("Only requests currently being processed can be marked ready.");
    }

    const claimCode = request.claim_code || makeClaimStubCode();

    transaction.update(requestRef, {
      status: "READY_FOR_PICKUP",
      claim_code: claimCode,
      ready_for_pickup_at: serverTimestamp(),
      ready_for_pickup_by: actor.id,
      ready_for_pickup_by_name: actor.name,
      updated_at: serverTimestamp(),
    });

    writeActivityLog(
      transaction,
      actor,
      "DOCUMENT_READY_FOR_PICKUP",
      `Marked request ${requestId} ready for pickup.`,
      requestId,
      {
        previous_status: "PROCESSING",
        new_status: "READY_FOR_PICKUP",
        claim_code: claimCode,
      },
    );

    return claimCode;
  });
}

/** Assigns a Registrar-created claiming slot and reserves one place in it. */
export async function assignRequestClaimingSchedule(
  requestDocumentId: string,
  requestId: string,
  scheduleId: string,
  actor: RegistrarActor,
) {
  if (!scheduleId) throw new Error("Choose an available claiming schedule.");

  const requestRef = doc(db, "document_requests", requestDocumentId);
  const scheduleRef = doc(db, "claimingSchedules", scheduleId);

  await runTransaction(db, async (transaction) => {
    const requestSnapshot = await transaction.get(requestRef);
    const scheduleSnapshot = await transaction.get(scheduleRef);
    if (!requestSnapshot.exists()) throw new Error("This request no longer exists.");
    if (!scheduleSnapshot.exists()) throw new Error("That claiming schedule no longer exists.");

    const request = requestSnapshot.data();
    const schedule = scheduleSnapshot.data();
    validateFutureWeekday(String(schedule.claimDate || ""));
    if (!["PROCESSING", "READY_FOR_PICKUP"].includes(request.status)) {
      throw new Error("A pickup schedule can be assigned only while the request is processing or ready for pickup.");
    }
    if (!schedule.claimDate || !(schedule.period || schedule.timeSlot)) {
      throw new Error("The selected claiming schedule is missing its date or period.");
    }

    const previousScheduleId = request.claiming_schedule_id as string | undefined;
    if (previousScheduleId !== scheduleId) {
      const available = Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0);
      if (available < 1) throw new Error("That claiming schedule is full. Choose another slot.");

      let previousScheduleSnapshot: any = null;
      let previousScheduleRef: any = null;
      if (previousScheduleId) {
        previousScheduleRef = doc(db, "claimingSchedules", previousScheduleId);
        previousScheduleSnapshot = await transaction.get(previousScheduleRef);
      }

      // All reads are completed before transaction writes.
      transaction.update(scheduleRef, {
        availableSlot: available - 1,
        availableSlots: available - 1,
        updatedAt: serverTimestamp(),
      });
      if (previousScheduleId && previousScheduleSnapshot?.exists()) {
        const previous = previousScheduleSnapshot.data();
        const capacity = Number(previous.slotCapacity ?? 0);
        const previousAvailable = Number(previous.availableSlot ?? previous.availableSlots ?? capacity);
        const restored = Math.min(capacity || previousAvailable + 1, previousAvailable + 1);
        transaction.update(previousScheduleRef, {
          availableSlot: restored,
          availableSlots: restored,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const period = schedule.period || schedule.timeSlot;
    const isReschedule = Boolean(previousScheduleId && previousScheduleId !== scheduleId);
    transaction.update(requestRef, {
      ...(isReschedule ? {
        previous_requested_date: request.requested_date || null,
        previous_requested_time: request.requested_time || null,
        rescheduled_at: serverTimestamp(),
        reschedule_count: Number(request.reschedule_count || 0) + 1,
      } : {}),
      requested_date: schedule.claimDate,
      requested_time: period,
      claiming_schedule_id: scheduleId,
      ...(previousScheduleId ? {} : {
        claiming_schedule_assigned_at: serverTimestamp(),
        claiming_schedule_assigned_by: actor.id,
        claiming_schedule_assigned_by_name: actor.name,
      }),
      updated_at: serverTimestamp(),
    });
    writeActivityLog(
      transaction,
      actor,
      isReschedule ? "CLAIMING_SCHEDULE_REASSIGNED" : "CLAIMING_SCHEDULE_ASSIGNED",
      `${isReschedule ? "Changed" : "Assigned"} the claiming schedule for request ${requestId}.`,
      requestId,
      { schedule_id: scheduleId, claim_date: schedule.claimDate, period },
    );
  });
}

/**
 * Sorts pending requests by actual submission time, oldest first.
 * Older records without submitted_at fall back to created_at.
 */
export function sortRequestsFIFO<T extends {
  submitted_at?: any;
  created_at?: any;
}>(requests: T[]): T[] {
  const getTime = (value: any) => {
    if (!value) return 0;
    if (typeof value.toMillis === "function") return value.toMillis();
    if (typeof value.toDate === "function") return value.toDate().getTime();

    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  };

  return [...requests].sort((a, b) => {
    const aTime = getTime(a.submitted_at || a.created_at);
    const bTime = getTime(b.submitted_at || b.created_at);
    return aTime - bTime;
  });
}

/**
 * Sorts paid requests by Cashier confirmation time, oldest first.
 * Requests without a valid payment timestamp remain at the end.
 */
export function sortPaidProcessingQueue<T extends {
  payment_confirmed_at?: any;
}>(requests: T[]): T[] {
  const getTime = (value: any) => {
    if (!value) return Number.MAX_SAFE_INTEGER;
    if (typeof value.toMillis === "function") return value.toMillis();
    if (typeof value.toDate === "function") return value.toDate().getTime();
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? Number.MAX_SAFE_INTEGER : parsed;
  };

  return [...requests].sort(
    (a, b) => getTime(a.payment_confirmed_at) - getTime(b.payment_confirmed_at),
  );
}

/**
 * Creates a claiming schedule using AM or PM instead of exact-hour slots.
 * Existing claiming capacity is retained.
 */
export async function createClaimingSchedule(
  claimDate: string,
  period: ClaimingPeriod,
  capacity: number,
  actor: RegistrarActor,
) {
  validateFutureWeekday(claimDate);

  if (!Number.isInteger(capacity) || capacity < 1) {
    throw new Error("Capacity must be a whole number greater than zero.");
  }

  const scheduleRef = doc(collection(db, "claimingSchedules"));

  await runTransaction(db, async (transaction) => {
    transaction.set(scheduleRef, {
      scheduleId: scheduleRef.id,
      claimDate,
      timeSlot: period,
      period,
      slotCapacity: capacity,
      availableSlot: capacity,
      availableSlots: capacity,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actor.id,
      createdByName: actor.name,
    });

    writeActivityLog(
      transaction,
      actor,
      "CLAIMING_SCHEDULE_CREATED",
      `Created ${period} claiming schedule for ${claimDate}.`,
      undefined,
      {
        claim_date: claimDate,
        period,
        capacity,
        schedule_id: scheduleRef.id,
      },
    );
  });

  return scheduleRef.id;
}

/** Sets the immutable-by-staff daily base; 100 daily slots are split between AM and PM. */
export async function setDailyClaimingCapacity(
  claimDate: string,
  capacity: number,
  actor: RegistrarActor,
) {
  validateFutureWeekday(claimDate);
  if (!Number.isInteger(capacity) || capacity < 1) throw new Error("Daily capacity must be a whole number greater than zero.");
  const periods: ClaimingPeriod[] = ["AM", "PM"];
  const refs = periods.map((period) => doc(db, "claimingSchedules", `${claimDate}_${period}`));
  await runTransaction(db, async (transaction) => {
    const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
    const allocations = [Math.ceil(capacity / 2), Math.floor(capacity / 2)];
    snapshots.forEach((snapshot, index) => {
      const previous = snapshot.exists() ? snapshot.data() : {};
      const additions = (previous.accountAdditions || {}) as Record<string, number>;
      const added = Object.values(additions).reduce((sum, value) => sum + Number(value || 0), 0);
      const oldCapacity = Number(previous.slotCapacity || 0);
        const oldAvailable = Number(previous.availableSlot ?? previous.availableSlots ?? oldCapacity);
      const used = Math.max(0, oldCapacity - oldAvailable);
      const slotCapacity = allocations[index] + added;
      const period = periods[index];
      transaction.set(refs[index], {
        scheduleId: refs[index].id,
        claimDate,
        timeSlot: period,
        period,
        isHeadDefault: true,
        isAutoDefault: false,
        baseCapacity: allocations[index],
        accountAdditions: additions,
        slotCapacity,
        availableSlot: Math.max(0, slotCapacity - used),
        availableSlots: Math.max(0, slotCapacity - used),
        createdAt: previous.createdAt || serverTimestamp(),
        createdBy: previous.createdBy || actor.id,
        createdByName: previous.createdByName || actor.name,
        updatedAt: serverTimestamp(),
      }, { merge: true });
    });
    writeActivityLog(transaction, actor, "CLAIMING_DAILY_CAPACITY_SET", `Set ${capacity} default claiming slots for ${claimDate}.`, undefined, { claim_date: claimDate, daily_capacity: capacity });
  });
}

/** Adds an account-owned number of slots without changing the head registrar's base. */
export async function addClaimingSlots(scheduleId: string, count: number, actor: RegistrarActor) {
  if (!Number.isInteger(count) || count < 1) throw new Error("Add at least one slot.");
  const scheduleRef = doc(db, "claimingSchedules", scheduleId);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(scheduleRef);
    if (!snapshot.exists()) throw new Error("The head registrar has not set the base schedule for this date and period.");
    const schedule = snapshot.data();
    validateFutureWeekday(String(schedule.claimDate || ""));
    if (!schedule.isHeadDefault) throw new Error("Slots can only be added to a head-set daily schedule.");
    const additions = { ...(schedule.accountAdditions || {}) } as Record<string, number>;
    additions[actor.id] = Number(additions[actor.id] || 0) + count;
    const capacity = Number(schedule.slotCapacity || 0) + count;
    const available = Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0) + count;
    transaction.update(scheduleRef, { accountAdditions: additions, slotCapacity: capacity, availableSlot: available, availableSlots: available, updatedAt: serverTimestamp() });
    writeActivityLog(transaction, actor, "CLAIMING_SLOTS_ADDED", `Added ${count} ${schedule.period || schedule.timeSlot} claiming slots for ${schedule.claimDate}.`, undefined, { schedule_id: scheduleId, claim_date: schedule.claimDate, period: schedule.period || schedule.timeSlot, added_slots: count, capacity });
  });
}

/**
 * Records a Registrar activity without changing a request.
 * Use for important actions that are not already logged transactionally.
 */
export async function logRegistrarActivity(
  actor: RegistrarActor,
  action: string,
  description: string,
  requestId?: string,
  details: Record<string, unknown> = {},
) {
  const activityRef = doc(collection(db, "activityLogs"));

  await runTransaction(db, async (transaction) => {
    transaction.set(activityRef, {
      actor_id: actor.id,
      actor_name: actor.name,
      actor_role: "registrar",
      action,
      description,
      request_id: requestId || null,
      timestamp: serverTimestamp(),
      details,
    });
  });
}
