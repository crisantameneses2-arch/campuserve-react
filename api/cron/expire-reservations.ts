import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import {
  RESERVATION_EXPIRY_MS,
  quantitiesByInventory,
  readStockLevels,
  releaseStock,
  shouldExpireReservation,
  stockFields,
} from "../../src/services/inventoryStock.js";

/*
 * Daily job (see "crons" in vercel.json): expires item reservations that
 * were not paid within 24 hours.
 *
 * Workflow: Pending → (Cashier) Paid → (General Office) Claimed.
 * A reservation still Pending (or "Unpaid", the older name) 24 hours after
 * it was made, and still holding stock, is expired:
 *   - its stock goes back to the shared pool
 *     (inventory.availableStock += qty, inventory.reservedQuantity -= qty)
 *   - it is marked Expired, with expiredAt, and stockReserved: false
 * then the student is notified (in the app, plus email when they allow it).
 *
 * Paid, Claimed, Cancelled and Expired reservations are never touched.
 * stockReserved is checked and cleared inside the same transaction, so the
 * stock comes back once, even when the General Office dashboard (which
 * runs the same check while it is open) gets there first.
 *
 * Only Vercel's scheduler may run it (Authorization: Bearer CRON_SECRET).
 * Add ?dryRun=1 to list what would expire without changing anything.
 */

const EXPIRY_HOURS = RESERVATION_EXPIRY_MS / (60 * 60 * 1000);

function getDb() {
  if (getApps().length > 0) return getFirestore();

  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!privateKey) throw new Error("Missing FIREBASE_PRIVATE_KEY");

  const app = initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: privateKey.replace(/\\n/g, "\n"),
    }),
  });

  return getFirestore(app);
}

function toMillis(value: unknown): number {
  if (!value) return 0;
  const timestamp = value as { toMillis?: () => number };
  if (typeof timestamp.toMillis === "function") return timestamp.toMillis();
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  const secret = process.env.CRON_SECRET;

  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const dryRun = req.query.dryRun === "1";

  try {
    const db = getDb();
    const now = Date.now();

    const awaitingPayment = await db
      .collection("itemReservations")
      .where("status", "in", [
        "Pending",
        "PENDING",
        "pending",
        "Unpaid",
        "UNPAID",
        "unpaid",
      ])
      .get();

    const expired: string[] = [];
    const waiting: { id: string; hoursLeft: number }[] = [];
    const failed: { id: string; error: string }[] = [];

    for (const snapshot of awaitingPayment.docs) {
      const data = snapshot.data();
      const reservationId = String(data.reservationId || snapshot.id);
      const createdAt = toMillis(data.createdAt);

      if (!shouldExpireReservation(data, createdAt, now)) {
        if (data.stockReserved === true && createdAt > 0) {
          waiting.push({
            id: reservationId,
            hoursLeft: Math.max(
              0,
              Math.ceil((RESERVATION_EXPIRY_MS - (now - createdAt)) / 3_600_000)
            ),
          });
        }
        continue;
      }

      if (dryRun) {
        expired.push(reservationId);
        continue;
      }

      // Give the stock back and expire, all or nothing.
      let didExpire = false;

      try {
        didExpire = await db.runTransaction(async (transaction) => {
          const fresh = await transaction.get(snapshot.ref);
          const current = fresh.data();

          // Paid, expired or released since the list was read.
          if (
            !current ||
            !shouldExpireReservation(current, toMillis(current.createdAt), Date.now())
          ) {
            return false;
          }

          const quantities = quantitiesByInventory(current.items);

          const inventoryRefs = [...quantities.keys()].map((id) =>
            db.collection("inventory").doc(id)
          );
          const inventorySnaps = await Promise.all(
            inventoryRefs.map((ref) => transaction.get(ref))
          );

          inventorySnaps.forEach((inventory, index) => {
            // A deleted item has no stock to give back.
            if (!inventory.exists) return;

            const quantity = quantities.get(inventoryRefs[index].id) || 0;

            transaction.update(
              inventoryRefs[index],
              stockFields(releaseStock(readStockLevels(inventory.data()), quantity))
            );
          });

          transaction.update(snapshot.ref, {
            status: "Expired",
            stockReserved: false,
            expiredAt: FieldValue.serverTimestamp(),
            cancellationReason: `Not paid within ${EXPIRY_HOURS} hours.`,
            autoExpired: true,
          });

          return true;
        });
      } catch (error) {
        // One bad record must not stop the others.
        failed.push({
          id: reservationId,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      if (!didExpire) continue;

      expired.push(reservationId);

      // Tell the student (in the app; the email follows their setting).
      const studentId = String(data.studentId || "");
      if (!studentId) continue;

      // Same id the General Office dashboard uses, so it is written once.
      const notification = db.collection("notifications").doc(`expired-${snapshot.id}`);

      try {
        await notification.create({
          audience: `student:${studentId}`,
          type: "CANCELLED",
          title: "Reservation Expired",
          message: `Your reservation ${reservationId} expired because it wasn't paid within ${EXPIRY_HOURS} hours. The items went back to stock.`,
          kind: "ITEM",
          relatedId: reservationId,
          readBy: [],
          createdAt: Timestamp.now(),
        });
      } catch {
        // Already sent.
        continue;
      }

      const baseUrl = (
        process.env.APP_BASE_URL ||
        (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "")
      ).replace(/\/$/, "");

      if (baseUrl) {
        await fetch(`${baseUrl}/api/send-notification-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notificationId: notification.id }),
        }).catch((error) => console.warn("Email request failed:", error));
      }
    }

    console.log(
      `${dryRun ? "[dry run] " : ""}expire-reservations: ` +
        `${expired.length} expired, ${waiting.length} still within ${EXPIRY_HOURS} hours` +
        (failed.length ? `, ${failed.length} failed` : "")
    );

    return res.status(200).json({ dryRun, expired, waiting, failed });
  } catch (error) {
    console.error("expire-reservations error:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed.",
    });
  }
}
