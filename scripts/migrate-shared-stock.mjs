#!/usr/bin/env node
/**
 * MIGRATE INVENTORY TO ONE SHARED STOCK POOL
 * ---------------------------------------------------------------------------
 * The app no longer splits stock into Online / Walk-in (no 70/30 allocation).
 * Every inventory document now uses:
 *
 *   totalStock        physical units not yet claimed
 *   availableStock    units a new reservation can still take
 *   reservedQuantity  units held by active reservations
 *
 *   availableStock + reservedQuantity = totalStock
 *
 * The app already works without this script: a document that has no
 * availableStock yet is read as totalStock - reservedQuantity, and the field
 * is written the first time a reservation, claim or stock edit touches it.
 * This script checks the data first and then writes availableStock (and a
 * matching status) to every document at once.
 *
 * It does NOT assume availableStock = availableOnline + availableWalkIn. It
 * compares, for every item:
 *   - reservedQuantity stored on the item
 *   - the units actually held by active reservations (stockReserved: true)
 *   - availableOnline + availableWalkIn (old fields), when present
 * and lists every item where these disagree, so you can look before writing.
 *
 * USAGE (run from the project root)
 *   node scripts/migrate-shared-stock.mjs
 *        report only, nothing is written (the default)
 *   node scripts/migrate-shared-stock.mjs --apply
 *        write availableStock = totalStock - reservedQuantity, and status
 *   node scripts/migrate-shared-stock.mjs --apply --reserved-from-reservations
 *        also set reservedQuantity to the units held by active reservations
 *        (use when the report shows the stored counter has drifted)
 *   node scripts/migrate-shared-stock.mjs --apply --drop-legacy
 *        also delete availableOnline, availableWalkIn, onlineStock,
 *        walkInStock, soldOnline and soldWalkIn. Do this only after testing
 *        reservations, expiry, cancellation and claiming on the new code.
 *
 * Each item is updated in its own transaction from freshly read values. Run
 * it when the office is quiet: a reservation made while it runs is safe,
 * but the report's "held by reservations" numbers are a snapshot.
 *
 * CREDENTIALS
 *   The same service account variables api/ uses on Vercel, in .env.local
 *   (git-ignored) or the environment:
 *     FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const argv = process.argv.slice(2);
const APPLY = argv.includes("--apply");
const FROM_RESERVATIONS = argv.includes("--reserved-from-reservations");
const DROP_LEGACY = argv.includes("--drop-legacy");

const LEGACY_FIELDS = [
  "availableOnline",
  "availableWalkIn",
  "onlineStock",
  "walkInStock",
  "soldOnline",
  "soldWalkIn",
];

// Statuses whose reservation no longer holds stock, whatever stockReserved says.
const FINISHED_STATUSES = ["claimed", "completed", "cancelled", "canceled", "expired"];

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

if ((FROM_RESERVATIONS || DROP_LEGACY) && !APPLY) {
  fail("--reserved-from-reservations and --drop-legacy only make sense with --apply.");
}

function loadEnvFiles() {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(ROOT, name);
    if (!fs.existsSync(file)) continue;

    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || process.env[match[1]] !== undefined) continue;
      process.env[match[1]] = match[2].replace(/^(['"])([\s\S]*)\1$/, "$2");
    }
  }
}

async function connectFirebase() {
  loadEnvFiles();

  const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY } = process.env;

  if (!FIREBASE_PROJECT_ID || !FIREBASE_CLIENT_EMAIL || !FIREBASE_PRIVATE_KEY) {
    fail(
      "Missing Firebase credentials. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and " +
        "FIREBASE_PRIVATE_KEY in .env.local (or your environment)."
    );
  }

  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  const { FieldValue, getFirestore } = await import("firebase-admin/firestore");

  if (getApps().length === 0) {
    initializeApp({
      credential: cert({
        projectId: FIREBASE_PROJECT_ID,
        clientEmail: FIREBASE_CLIENT_EMAIL,
        privateKey: FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
      }),
    });
  }

  return { db: getFirestore(), FieldValue, projectId: FIREBASE_PROJECT_ID };
}

const count = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
};

const hasField = (data, field) => data[field] !== undefined && data[field] !== null;

const stockStatus = (available) => (available > 0 ? "Available" : "Unavailable");

/** Units held by active reservations, per inventory id. */
async function heldByReservations(db) {
  const snapshot = await db
    .collection("itemReservations")
    .where("stockReserved", "==", true)
    .get();

  const held = new Map();
  const statuses = new Map();
  let walkInLines = 0;

  for (const reservation of snapshot.docs) {
    const data = reservation.data();
    const status = String(data.status || "").trim().toLowerCase();
    statuses.set(status || "(none)", (statuses.get(status || "(none)") || 0) + 1);

    if (FINISHED_STATUSES.includes(status)) continue;

    for (const item of Array.isArray(data.items) ? data.items : []) {
      if (item?.purchaseType === "Walk-in") walkInLines++;
      const id = String(item?.inventoryId || "");
      const quantity = count(item?.quantity);
      if (!id || quantity <= 0) continue;
      held.set(id, (held.get(id) || 0) + quantity);
    }
  }

  return { held, statuses, holding: snapshot.size, walkInLines };
}

async function main() {
  const { db, FieldValue, projectId } = await connectFirebase();

  console.log(`\nFirebase project: ${projectId}`);
  console.log(APPLY ? "Mode: APPLY (writing changes)" : "Mode: report only (nothing is written)");

  const inventory = await db.collection("inventory").get();
  const { held, statuses, holding, walkInLines } = await heldByReservations(db);

  console.log(`\nInventory items: ${inventory.size}`);
  console.log(`Reservations with stockReserved: true: ${holding}`);
  for (const [status, total] of [...statuses].sort()) {
    console.log(`  status "${status}": ${total}`);
  }
  if (walkInLines > 0) {
    console.log(
      `  ${walkInLines} active line(s) are marked Walk-in; they now count against the shared stock like any other.`
    );
  }

  const rows = [];
  const problems = [];

  for (const document of inventory.docs) {
    const data = document.data();
    const label = `${data.itemName || "?"} (${data.size || "—"}) [${document.id}]`;

    const totalStock = count(data.totalStock);
    const storedReserved = count(data.reservedQuantity);
    const heldNow = held.get(document.id) || 0;
    const reserved = FROM_RESERVATIONS ? heldNow : storedReserved;
    const availableStock = Math.max(0, totalStock - reserved);

    const legacyAvailable =
      hasField(data, "availableOnline") || hasField(data, "availableWalkIn")
        ? count(data.availableOnline) + count(data.availableWalkIn)
        : null;

    const notes = [];
    if (storedReserved !== heldNow) {
      notes.push(`reservedQuantity ${storedReserved} but active reservations hold ${heldNow}`);
    }
    if (totalStock < reserved) {
      notes.push(`totalStock ${totalStock} is less than reserved ${reserved}`);
    }
    if (legacyAvailable !== null && legacyAvailable !== Math.max(0, totalStock - storedReserved)) {
      notes.push(
        `availableOnline + availableWalkIn = ${legacyAvailable}, but totalStock - reservedQuantity = ${Math.max(0, totalStock - storedReserved)}`
      );
    }
    if (hasField(data, "availableStock") && count(data.availableStock) !== availableStock) {
      notes.push(`availableStock is already ${count(data.availableStock)} (will become ${availableStock})`);
    }

    rows.push({
      item: label,
      total: totalStock,
      reserved,
      held: heldNow,
      available: availableStock,
      oldOnlinePlusWalkIn: legacyAvailable ?? "—",
    });

    if (notes.length) problems.push({ label, notes });
  }

  console.log("\nProposed shared stock:");
  console.table(rows);

  if (problems.length) {
    console.log(`\n${problems.length} item(s) to look at:`);
    for (const problem of problems) {
      console.log(`  - ${problem.label}`);
      for (const note of problem.notes) console.log(`      ${note}`);
    }
  } else {
    console.log("\nEvery item is consistent.");
  }

  if (!APPLY) {
    console.log("\nNothing was written. Run again with --apply to save availableStock.\n");
    return;
  }

  let written = 0;
  let skipped = 0;

  for (const document of inventory.docs) {
    const heldNow = held.get(document.id) || 0;

    const result = await db.runTransaction(async (transaction) => {
      const fresh = await transaction.get(document.ref);
      if (!fresh.exists) return "missing";

      const data = fresh.data();
      const totalStock = count(data.totalStock);
      const reservedQuantity = FROM_RESERVATIONS ? heldNow : count(data.reservedQuantity);

      if (totalStock < reservedQuantity) return "skipped";

      const availableStock = totalStock - reservedQuantity;
      const update = {
        totalStock,
        availableStock,
        reservedQuantity,
        status: stockStatus(availableStock),
      };

      if (DROP_LEGACY) {
        for (const field of LEGACY_FIELDS) update[field] = FieldValue.delete();
      }

      transaction.update(document.ref, update);
      return "written";
    });

    if (result === "written") written++;
    else {
      skipped++;
      console.log(`  skipped ${document.id}: ${result === "missing" ? "deleted meanwhile" : "total stock below reserved; fix it in Edit Stock first"}`);
    }
  }

  console.log(`\nDone: ${written} item(s) written, ${skipped} skipped.\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
