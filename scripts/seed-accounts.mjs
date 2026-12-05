#!/usr/bin/env node
/**
 * SEED TEST STUDENT ACCOUNTS
 * ---------------------------------------------------------------------------
 * Bulk-creates test student accounts the same way the admin "Create Account"
 * form does, so they can sign in with email + password right away.
 *
 * LOGIN EMAIL   <YY><campus code><4 digits>_ms@psu.edu.ph      e.g. 26bm3490_ms@psu.edu.ph
 *                 YY          = year enrolled (26 = 2026)
 *                 campus code = BM for Binmaley, LN for Lingayen, etc. (CAMPUS_CODES below)
 *                 4 digits    = enrollment number (random here)
 *               Seeds never use year 24 (see EXCLUDED_YEARS). The student ID is
 *               the part before "_ms" (e.g. 26bm3490).
 *
 * START PASSWORD  the SAME as the login email, e.g. 26bm3490_ms@psu.edu.ph.
 *               Passwords are case-sensitive, so it is always the lowercase form.
 *               The student must choose their own password the first time they
 *               sign in (mustChangePassword).
 *
 * For each account the script creates:
 *   1. a Firebase Authentication user (password = the email), tagged with a
 *      custom claim isSeed:true so cleanup can recognise it as one of ours
 *   2. the Firestore record at accounts/{email}, with isSeed: true and
 *      mustChangePassword: true
 *   3. notification_preferences/{studentId} with email = false, so nothing is
 *      ever emailed to these fake addresses.
 *
 * The logins are written ONCE to a local CSV (seed-credentials-<timestamp>.csv).
 * Hand them out, then delete the file. It is git-ignored.
 *
 * !! The fake addresses use a REAL domain (psu.edu.ph). A seeded address could
 * !! match a real student's. The script never overwrites or deletes an account
 * !! it did not create, but: do not use "Forgot password" on seeded accounts
 * !! (the email would go to that real address), and run --cleanup before the
 * !! real enrollment import so the fake records don't collide with real ones.
 *
 * USAGE (run from the project root)
 *   node scripts/seed-accounts.mjs --dry-run          preview only, no Firebase
 *   node scripts/seed-accounts.mjs --yes              create 300 accounts
 *   node scripts/seed-accounts.mjs --count 350 --yes  create a different number
 *   node scripts/seed-accounts.mjs --real scripts/seed-real-accounts.json --yes
 *        (the first accounts use the real names in that file; see
 *         scripts/seed-real-accounts.example.json)
 *   node scripts/seed-accounts.mjs --cleanup --yes    delete every seeded account
 *
 * CREDENTIALS
 *   Needs a Firebase service account, the same three variables api/ already
 *   uses on Vercel. Put them in .env.local (git-ignored) or export them:
 *     FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 *   Never commit the key. Without --yes the script only prints what it WOULD do.
 *
 * Running it twice is safe: accounts that already exist are skipped, and the
 * generated data is deterministic, so the same logins come out every time.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);

function flag(name) {
  return argv.includes(name);
}

function option(name, fallback) {
  const i = argv.indexOf(name);
  return i !== -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
}

const DRY_RUN = flag("--dry-run");
const CLEANUP = flag("--cleanup");
const CONFIRMED = flag("--yes");
const COUNT = Number(option("--count", "300"));
const REAL_FILE = option("--real", "");
const ROLE = option("--role", "student");

if (!["student", "alumni"].includes(ROLE)) {
  fail('--role must be either "student" or "alumni".');
}

if (!Number.isInteger(COUNT) || COUNT < 1 || COUNT > 1000) {
  fail("--count must be a whole number from 1 to 1000.");
}

function fail(message) {
  console.error(`\nError: ${message}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Reference data
// (colleges, programs and campuses are copied from
//  src/dashboards/AdminDashboard/UserAccounts.tsx - keep them in sync)
// ---------------------------------------------------------------------------

const COLLEGE_PROGRAMS = {
  "COLLEGE OF ARTS, SCIENCES AND LETTERS": [
    "Bachelor of Arts in English Language",
    "Bachelor of Arts in Economics",
    "Bachelor of Science in Biology",
    "Bachelor of Science in Nutrition and Dietetics",
    "Bachelor of Science in Social Work",
  ],
  "COLLEGE OF BUSINESS AND PUBLIC ADMINISTRATION": [
    "Bachelor of Public Administration",
    "Bachelor of Science in Business Administration - Major in Financial Management",
    "Bachelor of Science in Business Administration - Major in Operations Management",
  ],
  "COLLEGE OF COMPUTING SCIENCES": [
    "Bachelor of Science in Computer Science",
    "Bachelor of Science in Information Technology",
    "Bachelor of Science in Mathematics - Major in Pure Math",
    "Bachelor of Science in Mathematics - Major in Statistics",
    "Bachelor of Science in Mathematics - Major in CIT",
  ],
  "COLLEGE OF HOSPITALITY AND TOURISM MANAGEMENT": ["Bachelor of Science Hospitality Management"],
  "COLLEGE OF TEACHER EDUCATION": [
    "Bachelor of Secondary Education",
    "Bachelor of Technical- Vocational Teacher Education",
    "Bachelor of Technology and Livelihood Education",
  ],
  "COLLEGE OF INDUSTRIAL TECHNOLOGY": [
    "Bachelor Industrial Technology - Major in Automotive Technology",
    "Bachelor Industrial Technology - Major in Ceramics Technology",
    "Bachelor Industrial Technology - Major in Civil Technology",
    "Bachelor Industrial Technology - Major in Drafting Technology",
    "Bachelor Industrial Technology - Major in Electrical Technology",
    "Bachelor Industrial Technology - Major in Electronics Technology",
    "Bachelor Industrial Technology - Major in Food Service Management",
    "Bachelor Industrial Technology - Major in Garments, Fashion and Design",
    "Bachelor Industrial Technology - Major in Mechanical Technology",
  ],
};

// All seeded accounts are on the Lingayen campus.
const CAMPUSES = [
  "Lingayen Campus",
];

// Two-letter campus codes used in the student ID / login email.
// LN (Lingayen) is confirmed; the others are best guesses, so correct them here
// if PSU uses different letters.
const CAMPUS_CODES = {
  "Alaminos City Campus": "AL",
  "Asingan Campus": "AS",
  "Bayambang Campus": "BY",
  "Binmaley Campus": "BM",
  "Infanta Campus": "IN",
  "Lingayen Campus": "LN",
  "San Carlos City Campus": "SC",
  "Sta. Maria Campus": "SM",
  "Urdaneta City Campus": "UR",
};

const YEAR_LEVELS = ["1st Year", "2nd Year", "3rd Year", "4th Year"];
const SEMESTER = "1st Semester";
const SECTIONS = ["A", "B", "C", "D", "E"];
const PANGASINAN_ADDRESSES = [
  // Lingayen, Pangasinan
  { municipality: "Lingayen", barangay: "Aliwekwek" },
  { municipality: "Lingayen", barangay: "Baay" },
  { municipality: "Lingayen", barangay: "Balangobong" },
  { municipality: "Lingayen", barangay: "Balococ" },
  { municipality: "Lingayen", barangay: "Bantayan" },
  { municipality: "Lingayen", barangay: "Basing" },
  { municipality: "Lingayen", barangay: "Capandanan" },
  { municipality: "Lingayen", barangay: "Domalandan Center" },
  { municipality: "Lingayen", barangay: "Domalandan East" },
  { municipality: "Lingayen", barangay: "Domalandan West" },
  { municipality: "Lingayen", barangay: "Dorongan" },
  { municipality: "Lingayen", barangay: "Dulag" },
  { municipality: "Lingayen", barangay: "Estanza" },
  { municipality: "Lingayen", barangay: "Lasip" },
  { municipality: "Lingayen", barangay: "Libsong East" },
  { municipality: "Lingayen", barangay: "Libsong West" },
  { municipality: "Lingayen", barangay: "Malawa" },
  { municipality: "Lingayen", barangay: "Malimpuec" },
  { municipality: "Lingayen", barangay: "Maniboc" },
  { municipality: "Lingayen", barangay: "Matalava" },
  { municipality: "Lingayen", barangay: "Naguelguel" },
  { municipality: "Lingayen", barangay: "Namolan" },
  { municipality: "Lingayen", barangay: "Pangapisan North" },
  { municipality: "Lingayen", barangay: "Pangapisan Sur" },
  { municipality: "Lingayen", barangay: "Poblacion" },
  { municipality: "Lingayen", barangay: "Quibaol" },
  { municipality: "Lingayen", barangay: "Rosario" },
  { municipality: "Lingayen", barangay: "Sabangan" },
  { municipality: "Lingayen", barangay: "Talogtog" },
  { municipality: "Lingayen", barangay: "Tonton" },
  { municipality: "Lingayen", barangay: "Tumbar" },
  { municipality: "Lingayen", barangay: "Wawa" },

  // Dagupan City, Pangasinan
  { municipality: "Dagupan City", barangay: "Bacayao Norte" },
  { municipality: "Dagupan City", barangay: "Bacayao Sur" },
  { municipality: "Dagupan City", barangay: "Barangay II" },
  { municipality: "Dagupan City", barangay: "Barangay IV" },
  { municipality: "Dagupan City", barangay: "Bolosan" },
  { municipality: "Dagupan City", barangay: "Bonuan Binloc" },
  { municipality: "Dagupan City", barangay: "Bonuan Boquig" },
  { municipality: "Dagupan City", barangay: "Bonuan Gueset" },
  { municipality: "Dagupan City", barangay: "Calmay" },
  { municipality: "Dagupan City", barangay: "Carael" },
  { municipality: "Dagupan City", barangay: "Caranglaan" },
  { municipality: "Dagupan City", barangay: "Herrero" },
  { municipality: "Dagupan City", barangay: "Lasip Chico" },
  { municipality: "Dagupan City", barangay: "Lasip Grande" },
  { municipality: "Dagupan City", barangay: "Lomboy" },
  { municipality: "Dagupan City", barangay: "Lucao" },
  { municipality: "Dagupan City", barangay: "Malued" },
  { municipality: "Dagupan City", barangay: "Mamalingling" },
];

// Assumption: the current academic year starts in 2026, so a 1st-year student
// was admitted in 2026 (code "26"), a 2nd-year in 2025 ("25"), and so on.
const CURRENT_AY_START = 2026;

const EMAIL_DOMAIN = "psu.edu.ph";

// Two-digit enrollment years that must NEVER appear in a seeded login, so test
// accounts can't be mistaken for real students of that intake. A year level whose
// admission year is excluded is simply not generated (with the 2026 start above,
// excluding 24 means there are no 3rd-year seed students).
const EXCLUDED_YEARS = [24];

const ELIGIBLE_LEVELS = YEAR_LEVELS.map((yearLevel, levelIndex) => ({
  yearLevel,
  admissionYear: CURRENT_AY_START - levelIndex,
})).filter((level) => !EXCLUDED_YEARS.includes(level.admissionYear % 100));

if (ELIGIBLE_LEVELS.length === 0) fail("EXCLUDED_YEARS rules out every year level.");

const FIRST_NAMES = [
  "Juan", "Maria", "Jose", "Ana", "Mark", "Angel", "John", "Joy", "Paolo", "Kristine",
  "Miguel", "Sofia", "Carlo", "Bianca", "Rafael", "Camille", "Daniel", "Patricia",
  "Gabriel", "Nicole", "Joshua", "Andrea", "Christian", "Jasmine", "Emmanuel", "Trisha",
  "Vincent", "Hannah", "Francis", "Katrina", "Jerome", "Danica", "Ryan", "Michelle",
  "Kenneth", "Bea", "Lorenzo", "Erika", "Adrian", "Shiela", "Nathan", "Rhea", "Ian",
  "Mariel", "Jericho", "Aileen", "Dominic", "Carmela", "Benedict", "Lyka", "Noel",
  "Jocelyn", "Renz", "Faith", "Marvin", "Czarina", "Jayson", "Louise", "Allan", "Pia",
];

const LAST_NAMES = [
  "Dela Cruz", "Santos", "Reyes", "Ramos", "Mendoza", "Garcia", "Castillo", "Villanueva",
  "Bautista", "Aquino", "Soriano", "Pascual", "Manalo", "Navarro", "Domingo", "Gonzales",
  "Flores", "Torres", "Rivera", "Cruz", "Salazar", "Fernandez", "De Guzman", "Lopez",
  "Valdez", "Mercado", "Tolentino", "Agustin", "Magno", "Estrada", "Cabrera", "Ferrer",
  "Padilla", "Macaraeg", "Soliven", "Esquivel", "Caoili", "Ordoñez", "Quiambao", "Sison",
  "Abalos", "Bugayong", "Corpuz", "Dizon", "Fabian", "Gamboa", "Hipolito", "Layug",
];

// ---------------------------------------------------------------------------
// Deterministic random numbers (same seed -> same 300 accounts every run)
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = mulberry32(
  ROLE === "alumni" ? 20261206 : 20260501
);
const pick = (list) => list[Math.floor(rng() * list.length)];

function slug(text) {
  return String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

// ---------------------------------------------------------------------------
// Build the list of accounts to create
// ---------------------------------------------------------------------------

function loadRealAccounts() {
  if (!REAL_FILE) return [];

  const file = path.resolve(process.cwd(), REAL_FILE);
  let parsed;

  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`Could not read ${REAL_FILE}: ${error.message}`);
  }

  if (!Array.isArray(parsed)) fail(`${REAL_FILE} must contain a JSON array.`);

  return parsed.map((entry, index) => {
    const firstName = String(entry?.firstName || "").trim();
    const lastName = String(entry?.lastName || "").trim();
    const email = String(entry?.email || "").trim().toLowerCase();

    if (!firstName || !lastName) {
      fail(`${REAL_FILE} entry #${index + 1} needs a firstName and a lastName.`);
    }

    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      fail(`${REAL_FILE} entry #${index + 1} has an invalid "email".`);
    }

    return { ...entry, firstName, lastName, email };
  });
}

function buildAccounts(count, realAccounts) {
  const usedCodes = new Set();
  const accounts = [];

  for (let index = 0; index < count; index += 1) {
    const real = realAccounts[index];

    const yearGraduated =
  ROLE === "alumni"
    ? 2022 + Math.floor(rng() * 4)
    : null;

const { yearLevel, admissionYear } =
  ROLE === "alumni"
    ? {
        yearLevel: "",
        admissionYear: yearGraduated - 4,
      }
    : pick(ELIGIBLE_LEVELS);

const address =
  ROLE === "alumni"
    ? pick(PANGASINAN_ADDRESSES)
    : null;

    const campus = real?.campus && CAMPUS_CODES[real.campus] ? real.campus : pick(CAMPUSES);
    const campusCode = CAMPUS_CODES[campus];

    // e.g. 26bm3490 = year enrolled + campus + enrollment number. Unique per account.
    let code;
    do {
      code = `${String(admissionYear % 100).padStart(2, "0")}${campusCode}${String(Math.floor(rng() * 10000)).padStart(4, "0")}`.toLowerCase();
    } while (usedCodes.has(code));
    usedCodes.add(code);

    const college = real?.college && COLLEGE_PROGRAMS[real.college] ? real.college : pick(Object.keys(COLLEGE_PROGRAMS));
    const program = real?.program || pick(COLLEGE_PROGRAMS[college]);

    const firstName = real?.firstName || pick(FIRST_NAMES);
    const lastName = real?.lastName || pick(LAST_NAMES);
    const middleName = real ? String(real.middleName || "").trim() : rng() < 0.7 ? pick(LAST_NAMES) : "";
    const suffix = real ? String(real.suffix || "").trim() : rng() < 0.03 ? "Jr." : "";

    // The login, always lowercase (the app lowercases whatever is typed). The
    // starting password is this same string.
    const email = real?.email || `${code}_ms@${EMAIL_DOMAIN}`.toLowerCase();

    accounts.push({
      email,
      record: {
        role: ROLE,
        lastName,
        firstName,
        middleName,
        suffix,
        name: [firstName, middleName, lastName, suffix].filter(Boolean).join(" "),
        email,
        contactNumber: `09${String(100000000 + Math.floor(rng() * 899999999))}`,
        campus,
status: "active",
student_id: code,
college,
program,

yearLevel:
  ROLE === "alumni" ? "" : yearLevel,

section:
  ROLE === "alumni" ? "" : pick(SECTIONS),

semester: SEMESTER,

...(ROLE === "alumni"
  ? {
      yearGraduated: String(yearGraduated),
      province: "Pangasinan",
      municipality: address.municipality,
      barangay: address.barangay,
    }
  : {}),
      },
    });
  }

  return accounts;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function timestamp() {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;

  async function run() {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await worker(items[i], i);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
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

  // Loaded only now, so --dry-run works without Firebase installed or configured.
  const { cert, getApps, initializeApp } = await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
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

  return { auth: getAuth(), db: getFirestore(), FieldValue, projectId: FIREBASE_PROJECT_ID };
}

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

function summarise(accounts) {
  const tally = (key) =>
    Object.entries(
      accounts.reduce((acc, item) => {
        acc[item.record[key]] = (acc[item.record[key]] || 0) + 1;
        return acc;
      }, {})
    )
      .sort((a, b) => b[1] - a[1])
      .map(([name, n]) => `    ${String(n).padStart(4)}  ${name}`)
      .join("\n");

  console.log(`\n  By college:\n${tally("college")}`);
  console.log(`\n  By year level:\n${tally("yearLevel")}`);
  console.log(`\n  By campus:\n${tally("campus")}`);
}

function previewRows(accounts) {
  console.log("\n  First 5 accounts:");
  for (const { record } of accounts.slice(0, 5)) {
    console.log(`    ${record.email.padEnd(30)} ${record.name}`);
  }
}

async function runDryRun(accounts) {
  console.log(`\nDRY RUN - nothing is created. ${accounts.length} accounts would be made.`);
  previewRows(accounts);
  summarise(accounts);

  const header = ["login_email", "student_id", "name", "college", "program", "yearLevel", "campus"];
  const rows = accounts.map(({ record }) =>
    [record.email, record.student_id, record.name, record.college, record.program, record.yearLevel, record.campus]
      .map(csvCell)
      .join(",")
  );
  const file = path.join(process.cwd(), "seed-preview.csv");
  fs.writeFileSync(file, [header.join(","), ...rows].join("\n") + "\n");
  console.log(`\n  Wrote ${path.relative(process.cwd(), file)} (each starting password is the same as the login email).`);
  console.log("  Run again with --yes to create them for real.\n");
}

async function runCreate(accounts) {
  const { auth, db, FieldValue, projectId } = await connectFirebase();

  console.log(`\nFirebase project: ${projectId}`);
  console.log(`Accounts to create: ${accounts.length}`);
  previewRows(accounts);

  if (!CONFIRMED) {
    console.log("\nNothing was written. Add --yes to create these accounts in the project above.\n");
    return;
  }

  const writer = db.bulkWriter();
  const created = [];
  const skipped = [];
  const failed = [];

  await mapLimit(accounts, 8, async ({ email, record }) => {
    try {
      const existingDoc = await db.collection("accounts").doc(email).get();
      if (existingDoc.exists && existingDoc.data()?.isSeed !== true) {
        skipped.push({ email, reason: "a real (non-seed) account already uses this email" });
        return;
      }

      try {
        await auth.getUserByEmail(email);
        skipped.push({ email, reason: "already exists" });
        return;
      } catch (error) {
        if (error?.code !== "auth/user-not-found") throw error;
      }

      // The starting password is the login email itself.
      const user = await auth.createUser({ email, password: email, displayName: record.name });

      // Marks this sign-in as one the script made, so cleanup never has to
      // guess whether an @psu.edu.ph address belongs to a real student.
      await auth.setCustomUserClaims(user.uid, { isSeed: true });

      writer.set(db.collection("accounts").doc(email), {
        firebaseUid: user.uid,
        ...record,
        mustChangePassword: true,
        passwordChangedAt: null,
        isSeed: true,
      });

      writer.set(db.collection("notification_preferences").doc(record.student_id), {
        email: false,
        updated_at: FieldValue.serverTimestamp(),
        isSeed: true,
      });

      created.push({ record });
    } catch (error) {
      failed.push({ email, reason: error?.code || error?.message || String(error) });
    }
  });

  await writer.close();

  if (created.length > 0) {
    const header = ["login_email", "starting_password", "student_id", "name", "college", "program"];
    const rows = created.map(({ record }) =>
      [record.email, record.email, record.student_id, record.name, record.college, record.program].map(csvCell).join(",")
    );
    const file = path.join(process.cwd(), `seed-credentials-${timestamp()}.csv`);
    fs.writeFileSync(file, [header.join(","), ...rows].join("\n") + "\n", { mode: 0o600 });
    console.log(`\nLogin emails and starting passwords saved to ${path.relative(process.cwd(), file)}`);
    console.log("Hand them out, then DELETE that file.");
  }

  console.log(`\nDone. Created ${created.length}, skipped ${skipped.length}, failed ${failed.length}.`);
  for (const item of skipped.slice(0, 10)) console.log(`  skipped ${item.email}: ${item.reason}`);
  for (const item of failed.slice(0, 10)) console.log(`  FAILED  ${item.email}: ${item.reason}`);
  if (failed.length > 0) console.log("  Re-run the same command to retry only the failed ones.\n");
}

async function runCleanup(accounts) {
  const { auth, db } = await connectFirebase();

  const generatedEmails = new Set(accounts.map((item) => item.email));
  const snapshot = await db.collection("accounts").where("isSeed", "==", true).get();

  // email -> what we know about it
  const targets = new Map();
  snapshot.forEach((document) => {
  if (!generatedEmails.has(document.id)) return;

  const data = document.data();

  targets.set(document.id, {
    studentId: data.student_id,
    firebaseUid: data.firebaseUid,
    hasSeedDoc: true,
  });
});

  // A run that stopped halfway can leave a sign-in with no record. Those are
  // recognised only by the isSeed claim the script put on them. An address that
  // merely matches the pattern is NEVER touched: it may be a real student's.
  await mapLimit([...generatedEmails].filter((email) => !targets.has(email)), 8, async (email) => {
    try {
      const user = await auth.getUserByEmail(email);
      if (user.customClaims?.isSeed === true) {
        targets.set(email, { studentId: null, firebaseUid: user.uid, hasSeedDoc: false });
      }
    } catch (error) {
      if (error?.code !== "auth/user-not-found") console.log(`  could not check ${email}: ${error?.code || error}`);
    }
  });

  console.log(`\nFirebase project: ${process.env.FIREBASE_PROJECT_ID}`);
  console.log(`Seeded accounts found: ${targets.size}`);

  if (!CONFIRMED) {
    console.log("\nNothing was deleted. Add --yes to delete them (sign-ins, records and notification preferences).\n");
    return;
  }

  const writer = db.bulkWriter();
  let authDeleted = 0;
  let recordsDeleted = 0;
  let leftAlone = 0;

  await mapLimit([...targets.entries()], 8, async ([email, info]) => {
    try {
      const user = await auth.getUserByEmail(email);

      // Delete only a sign-in that is provably ours.
      if (user.customClaims?.isSeed === true || (info.firebaseUid && user.uid === info.firebaseUid)) {
        await auth.deleteUser(user.uid);
        authDeleted += 1;
      } else {
        leftAlone += 1;
        console.log(`  left ${email} alone: its sign-in was not created by this script`);
      }
    } catch (error) {
      if (error?.code !== "auth/user-not-found") console.log(`  could not delete sign-in for ${email}: ${error?.code || error}`);
    }

    if (info.hasSeedDoc) {
      writer.delete(db.collection("accounts").doc(email));
      recordsDeleted += 1;
      if (info.studentId) writer.delete(db.collection("notification_preferences").doc(String(info.studentId)));
    }
  });

  await writer.close();
  console.log(`\nDone. Removed ${authDeleted} sign-ins and ${recordsDeleted} records${leftAlone ? `, left ${leftAlone} alone` : ""}.\n`);
}

// ---------------------------------------------------------------------------

const realAccounts = loadRealAccounts();

if (realAccounts.length > COUNT) fail(`--count (${COUNT}) is smaller than the ${realAccounts.length} real accounts in ${REAL_FILE}.`);

const accounts = buildAccounts(COUNT, realAccounts);

if (CLEANUP) await runCleanup(accounts);
else if (DRY_RUN) await runDryRun(accounts);
else await runCreate(accounts);