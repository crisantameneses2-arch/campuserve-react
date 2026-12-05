import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIRMED = process.argv.includes("--yes");

function fail(message) {
  console.error(`\nError: ${message}\n`);
  process.exit(1);
}

// Official barangays in Lingayen and Dagupan City, Pangasinan.
const ADDRESSES = [
  // Lingayen
  ...[
    "Aliwekwek", "Baay", "Balangobong", "Balococ", "Bantayan",
    "Basing", "Capandanan", "Domalandan Center", "Domalandan East",
    "Domalandan West", "Dorongan", "Dulag", "Estanza", "Lasip",
    "Libsong East", "Libsong West", "Malawa", "Malimpuec",
    "Maniboc", "Matalava", "Naguelguel", "Namolan",
    "Pangapisan North", "Pangapisan Sur", "Poblacion",
    "Quibaol", "Rosario", "Sabangan", "Talogtog", "Tonton",
    "Tumbar", "Wawa",
  ].map((barangay) => ({
    province: "Pangasinan",
    municipality: "Lingayen",
    barangay,
  })),

  // Dagupan City
  ...[
    "Bacayao Norte", "Bacayao Sur", "Barangay I", "Barangay II",
    "Barangay IV", "Bolosan", "Bonuan Binloc", "Bonuan Boquig",
    "Bonuan Gueset", "Calmay", "Carael", "Caranglaan", "Herrero",
    "Lasip Chico", "Lasip Grande", "Lomboy", "Lucao", "Malued",
    "Mamalingling", "Mangin", "Mayombo", "Pantal", "Poblacion Oeste",
    "Pogo Chico", "Pogo Grande", "Pugaro Suit", "Salapingao",
    "Salisay", "Tambac", "Tapuac", "Tebeng",
  ].map((barangay) => ({
    province: "Pangasinan",
    municipality: "Dagupan City",
    barangay,
  })),
];

// Stable assignment: the same student ID always receives the same address.
function hash(value) {
  let result = 0;

  for (const character of String(value)) {
    result = (result * 31 + character.charCodeAt(0)) >>> 0;
  }

  return result;
}

function loadEnvFiles() {
  for (const name of [".env.local", ".env"]) {
    const file = path.join(ROOT, name);
    if (!fs.existsSync(file)) continue;

    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const match = line.match(
        /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/
      );

      if (!match || process.env[match[1]] !== undefined) continue;

      process.env[match[1]] = match[2].replace(
        /^(['"])([\s\S]*)\1$/,
        "$2"
      );
    }
  }
}

async function connectFirebase() {
  loadEnvFiles();

  const {
    FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY,
  } = process.env;

  if (
    !FIREBASE_PROJECT_ID ||
    !FIREBASE_CLIENT_EMAIL ||
    !FIREBASE_PRIVATE_KEY
  ) {
    fail(
      "Missing Firebase credentials. Check FIREBASE_PROJECT_ID, " +
      "FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY in .env.local."
    );
  }

  const { cert, getApps, initializeApp } =
    await import("firebase-admin/app");

  const { getFirestore } =
    await import("firebase-admin/firestore");

  if (getApps().length === 0) {
    initializeApp({
      credential: cert({
        projectId: FIREBASE_PROJECT_ID,
        clientEmail: FIREBASE_CLIENT_EMAIL,
        privateKey: FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
      }),
    });
  }

  return {
    db: getFirestore(),
    projectId: FIREBASE_PROJECT_ID,
  };
}

async function main() {
  const { db, projectId } = await connectFirebase();

  console.log(`\nFirebase project: ${projectId}`);
  console.log("Looking for existing seeded student accounts...\n");

  const snapshot = await db
    .collection("accounts")
    .where("isSeed", "==", true)
    .get();

  const targets = snapshot.docs.filter((document) => {
    const data = document.data();
    return data.role === "student";
  });

  if (targets.length === 0) {
    fail(
      "No seeded student accounts were found. " +
      "Check that your existing accounts have isSeed: true and role: student."
    );
  }

  const updates = targets.map((document) => {
    const data = document.data();
    const identifier = data.student_id || document.id;
    const address = ADDRESSES[hash(identifier) % ADDRESSES.length];

    return {
      email: document.id,
      studentId: identifier,
      name: data.name || "",
      address,
    };
  });

  console.log(`Seeded student accounts found: ${updates.length}`);
  console.log(`Available verified barangays: ${ADDRESSES.length}`);
  console.log("\nPreview of the first 10 address assignments:\n");

  updates.slice(0, 10).forEach((item) => {
    console.log(
      `${item.name || item.email}\n` +
      `  ${item.address.barangay}, ${item.address.municipality}, ` +
      `${item.address.province}\n`
    );
  });

  if (!CONFIRMED) {
    console.log(
      "\nPREVIEW ONLY: No Firestore records were changed.\n" +
      "If the assignments look correct, run this script again with --yes.\n"
    );
    return;
  }

  const writer = db.bulkWriter();
  let updated = 0;
  let failed = 0;

  writer.onWriteError((error) => {
    if (error.failedAttempts < 3) return true;

    failed += 1;
    console.error(
      `Failed to update ${error.documentRef.path}: ${error.message}`
    );
    return false;
  });

  for (const item of updates) {
    writer.update(
      db.collection("accounts").doc(item.email),
      {
        province: item.address.province,
        municipality: item.address.municipality,
        barangay: item.address.barangay,
      }
    );

    updated += 1;
  }

  await writer.close();

  console.log("\nAddress update finished.");
  console.log(`Submitted updates: ${updated}`);
  console.log(`Failed updates: ${failed}`);
  console.log(
    "\nOnly accounts marked isSeed: true with role student were targeted."
  );
}

main().catch((error) => {
  console.error("\nUpdate failed:", error);
  process.exit(1);
});
