/* eslint-disable @typescript-eslint/no-explicit-any -- demo stand-in for loosely typed Firestore data */
/*
 * DEMO MODE ONLY — the sample data demo mode starts with (and returns to
 * after resetCampuServeDemo() in the browser console).
 *
 * Timestamps are written as { __ts: milliseconds }.
 */

const DAY = 24 * 60 * 60 * 1000;
const ts = (msAgo: number) => ({ __ts: Date.now() - msAgo });

const CTE = "COLLEGE OF TEACHER EDUCATION";
const CCS = "COLLEGE OF COMPUTING SCIENCES";
const CBPA = "COLLEGE OF BUSINESS AND PUBLIC ADMINISTRATION";
const CASL = "COLLEGE OF ARTS, SCIENCES AND LETTERS";
const CIT = "COLLEGE OF INDUSTRIAL TECHNOLOGY";
const CTHM = "COLLEGE OF HOSPITALITY AND TOURISM MANAGEMENT";

type Seed = Record<string, Record<string, Record<string, unknown>>>;

function student(
  id: string,
  firstName: string,
  lastName: string,
  college: string,
  program: string,
  yearLevel = "4th Year",
  section = "A"
) {
  const email = `${firstName}.${lastName}@demo.psu.edu.ph`.toLowerCase().replace(/\s+/g, "");
  return {
    [email]: {
      role: "student",
      status: "active",
      email,
      firebaseUid: `demo-${id}`,
      firstName,
      lastName,
      middleName: "",
      suffix: "",
      name: `${firstName} ${lastName}`,
      student_id: id,
      college,
      program,
      yearLevel,
      section,
      semester: "1st Semester",
      campus: "Lingayen Campus",
      contactNumber: "09171234567",
    },
  };
}

function alumnus(id: string, firstName: string, lastName: string, college: string, program: string, yearGraduated: string) {
  const [key, data] = Object.entries(student(id, firstName, lastName, college, program, "", ""))[0];
  return {
    [key]: {
      ...data,
      role: "alumni",
      yearGraduated,
      semester: "",
      province: "Pangasinan",
      municipality: "Lingayen",
      barangay: "Poblacion",
    },
  };
}

function staff(key: string, role: string, firstName: string, lastName: string, extra: Record<string, unknown> = {}) {
  const email = `${key}@demo.psu.edu.ph`;
  return {
    [email]: {
      role,
      status: "active",
      email,
      firebaseUid: `demo-${key}`,
      firstName,
      lastName,
      name: `${firstName} ${lastName}`,
      employeeId: `EMP-${key.toUpperCase()}`,
      campus: "Lingayen Campus",
      ...extra,
    },
  };
}

function manilaDate(offsetDays: number) {
  const date = new Date(Date.now() + offsetDays * DAY + 8 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

/* Claiming slots: the next 20 weekdays, morning and afternoon. */
function schedules() {
  const result: Record<string, Record<string, unknown>> = {};
  for (let offset = 0, added = 0; added < 20 && offset < 40; offset += 1) {
    const claimDate = manilaDate(offset);
    const weekday = new Date(`${claimDate}T00:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    added += 1;
    for (const period of ["AM", "PM"]) {
      const id = `${claimDate}_${period}`;
      result[id] = {
        scheduleId: id,
        claimDate,
        timeSlot: period,
        period,
        isHeadDefault: true,
        isAutoDefault: true,
        baseCapacity: 50,
        accountAdditions: {},
        slotCapacity: 50,
        availableSlot: 50,
        availableSlots: 50,
        createdAt: ts(DAY),
        updatedAt: ts(DAY),
        createdBy: "system:demo",
        createdByName: "Demo data",
      };
    }
  }
  return result;
}

/* One shared stock pool: availableStock + reservedQuantity = totalStock. */
function item(name: string, size: string, price: number, stock: number) {
  return {
    itemName: name,
    size,
    price,
    totalStock: stock,
    availableStock: stock,
    reservedQuantity: 0,
    status: "Available",
  };
}

function inventory() {
  const result: Record<string, Record<string, unknown>> = {};
  const add = (name: string, sizes: string[], price: number, stock = 20) =>
    sizes.forEach((size) => {
      result[`${name}-${size}`.toLowerCase().replace(/[^a-z0-9]+/g, "-")] = item(name, size, price, stock);
    });
  add("Female - Top", ["S", "M", "L", "XL"], 350);
  add("Male - Top", ["S", "M", "L", "XL"], 380);
  add("PE Shirt", ["S", "M", "L", "XL"], 250);
  add("Female - Skirt", ["S", "M", "L"], 320);
  add("Male - Slacks", ["28", "30", "32", "34"], 420);
  add("PE Jogging Pants", ["S", "M", "L", "XL"], 300);
  add("Female - Ready to Wear Set", ["S", "M", "L", "XL"], 650);
  add("Male - Ready to Wear Set", ["S", "M", "L", "XL"], 720);
  add("PE Set", ["S", "M", "L", "XL"], 520);
  add("Female - Fabric Set", ["N/A"], 450, 30);
  add("Male - Fabric Set", ["N/A"], 480, 30);
  add("ID Lace", ["N/A"], 60, 100);

  // IR-DEMO01 (Pending) holds one PE Set (M).
  result["pe-set-m"].availableStock = 19;
  result["pe-set-m"].reservedQuantity = 1;
  return result;
}

/* A few requests so Registrar, Cashier and Admin have history to show. */
function requests() {
  const document_requests: Record<string, Record<string, unknown>> = {};
  const document_request_details: Record<string, Record<string, unknown>> = {};
  const group_request_members: Record<string, Record<string, unknown>> = {};

  const add = (
    id: string,
    studentId: string,
    status: string,
    daysAgo: number,
    lines: [string, string, number, number][],
    extra: Record<string, unknown> = {}
  ) => {
    let copies = 0;
    let total = 0;
    lines.forEach(([catalogId, type, quantity, price], index) => {
      copies += quantity;
      total += quantity * price;
      const detailId = `${id}-D${index + 1}`;
      document_request_details[detailId] = {
        detail_id: detailId,
        request_id: id,
        catalog_id: catalogId,
        document_type: type,
        custom_document_name: null,
        quantity,
        unit_price: price,
        subtotal: quantity * price,
        created_at: ts(daysAgo * DAY),
      };
    });
    document_requests[id] = {
      request_id: id,
      student_id: studentId,
      request_method: "OWN",
      purpose: "Employment requirement",
      number_of_copies: copies,
      total_amount: total,
      requested_date: "",
      requested_time: "",
      created_at: ts(daysAgo * DAY),
      submitted_at: ts(daysAgo * DAY),
      updated_at: ts(daysAgo * DAY),
      status,
      payment_status: "UNPAID",
      claim_code: null,
      ...extra,
    };
  };

  add("DR-DEMO01", "22-LN-0101", "PENDING", 1, [["tor", "Official Transcript of Records", 1, 230]]);
  add("DR-DEMO02", "22-LN-0204", "APPROVED", 3, [["certified_true_copy", "Certified True Copy", 2, 30]], {
    approved_at: ts(2 * DAY),
    payment_stub_code: "PS-DEMO02",
  });
  add("DR-DEMO03", "22-LN-0305", "COMPLETED", 20, [["report_rating", "Report of Rating", 1, 60]], {
    payment_status: "PAID",
    payment_confirmed_at: ts(18 * DAY),
    payment_stub_code: "PS-DEMO03",
    claim_code: "CLM-DEMO3",
    completed_at: ts(15 * DAY),
  });

  // Work for every registrar window: one request to review and one ready
  // for release, from two different students of that window's colleges.
  const today = manilaDate(0);
  const ready = (code: string) => ({
    status: "READY_FOR_PICKUP",
    payment_status: "PAID",
    payment_stub_code: `PS-${code}`,
    payment_confirmed_at: ts(2 * DAY),
    approved_at: ts(3 * DAY),
    claim_code: `CLM-${code}`,
    claiming_schedule_id: `${today}_AM`,
    requested_date: today,
    requested_time: "AM",
    ready_for_pickup_at: ts(DAY),
  });
  // CASL / CCS
  add("DR-CASL01", "22-LN-0401", "PENDING", 0.5, [["tor", "Official Transcript of Records", 1, 230]], { purpose: "Graduate school application" });
  add("DR-CCS01", "22-LN-0405", "READY_FOR_PICKUP", 4, [["certified_true_copy", "Certified True Copy", 3, 30]], ready("CCS1"));
  // CIT / CTHM
  add("DR-CTHM01", "22-LN-0407", "PENDING", 0.4, [["diploma", "Diploma - 2nd Copy", 1, 280]], { purpose: "Replacement for a damaged diploma" });
  add("DR-CIT01", "22-LN-0412", "READY_FOR_PICKUP", 4, [["tor", "Official Transcript of Records", 2, 230]], ready("CIT1"));
  // CBPA
  add("DR-CBPA01", "22-LN-0403", "PENDING", 0.3, [["certificate_grades", "Certificate of Grades", 1, 60]], { purpose: "Scholarship application" });
  add("DR-CBPA02", "22-LN-0305", "READY_FOR_PICKUP", 4, [["cav", "Certificate of Authentication & Verification", 1, 60]], ready("CBPA2"));
  // CTE (Maria's DR-DEMO01 and Juan's group request are waiting for review)
  add("DR-CTE01", "22-LN-0101", "READY_FOR_PICKUP", 4, [["report_rating", "Report of Rating", 1, 60]], ready("CTE1"));

  // A finished group request: Juan (host) + Maria, both from CTE.
  add("DR-DEMOG1", "22-LN-0102", "PENDING", 0.2, [["tor", "Official Transcript of Records", 2, 230]], {
    request_method: "WITH_OTHERS",
    purpose: "Board exam application",
    finalized_at: ts(0.2 * DAY),
  });
  ["22-LN-0101"].forEach((memberId, index) => {
    const memberDocId = `DR-DEMOG1-M${index + 1}`;
    group_request_members[memberDocId] = {
      member_id: memberDocId,
      request_id: "DR-DEMOG1",
      student_id: memberId,
      invitation_status: "ACCEPTED",
      invitation_sent: true,
      invited_at: ts(0.3 * DAY),
      responded_at: ts(0.25 * DAY),
    };
  });

  return { document_requests, document_request_details, group_request_members };
}

/* Notifications, so the bells, lists and "Read All" have something to show. */
function notifications() {
  const result: Record<string, Record<string, unknown>> = {};
  const add = (id: string, audience: string, type: string, title: string, message: string, kind: string | null, relatedId: string | null, hoursAgo: number, readBy: string[] = []) => {
    result[id] = { audience, type, title, message, kind, relatedId, readBy, createdAt: ts(hoursAgo * 60 * 60 * 1000) };
  };
  add("demo-n1", "student:22-LN-0101", "SUBMITTED", "Request submitted", "Your document request DR-DEMO01 was submitted and is waiting for the Registrar's review.", "DOCUMENT", "DR-DEMO01", 24);
  add("demo-n2", "student:22-LN-0101", "GROUP_REQUEST", "Group request", "Juan Dela Cruz added you to group request DR-DEMOG1.", "DOCUMENT", "DR-DEMOG1", 5, ["22-LN-0101"]);
  add("demo-n3", "student:22-LN-0101", "INFO", "Welcome to CampuServe", "You can request documents, reserve items and track everything from your dashboard.", null, null, 72);
  add("demo-n4", "student:22-LN-0204", "STATUS", "Request approved", "Your request DR-DEMO02 was approved. Pay at the Cashier using payment stub PS-DEMO02.", "DOCUMENT", "DR-DEMO02", 48);
  add("demo-n5", "student:22-LN-0305", "STATUS", "Documents released", "Your request DR-DEMO03 was released. Thank you!", "DOCUMENT", "DR-DEMO03", 15 * 24, ["22-LN-0305"]);
  add("demo-n6", "student:22-LN-0405", "SUBMITTED", "Reservation received", "Your reservation IR-DEMO01 is set aside for you. Pay at the Cashier within 24 hours, then claim it at the General Office.", "ITEM", "IR-DEMO01", 6);
  add("demo-n7", "role:general_office", "SUBMITTED", "New item reservation", "Nicole Ramirez reserved PE Set (M).", "ITEM", "IR-DEMO01", 6);
  add("demo-n8", "role:registrar", "REMINDER", "Claiming slots running low", "Fewer than 10 claiming slots are left for next week's morning schedule.", "SCHEDULE", null, 3);
  return result;
}

/* Item reservations in different stages, for General Office and Cashier. */
function itemReservations() {
  const line = (inventoryId: string, itemName: string, size: string, quantity: number, price: number) => ({
    inventoryId, itemName, size, quantity, price, subtotal: quantity * price,
  });
  return {
    "IR-DEMO01": {
      reservationId: "IR-DEMO01",
      studentId: "22-LN-0405",
      fullName: "Nicole Ramirez",
      mobileNumber: "09171234567",
      program: "Bachelor of Science in Computer Science",
      items: [line("pe-set-m", "PE Set", "M", 1, 520)],
      totalAmount: 520,
      status: "Pending",
      stockReserved: true,
      // Pending reservations expire after 24 hours unpaid.
      createdAt: ts(6 * 60 * 60 * 1000),
    },
    "IR-DEMO02": {
      reservationId: "IR-DEMO02",
      studentId: "22-LN-0407",
      fullName: "Camille Domingo",
      mobileNumber: "09171234567",
      program: "Bachelor of Science Hospitality Management",
      items: [line("female-top-m", "Female - Top", "M", 2, 350), line("female-skirt-m", "Female - Skirt", "M", 1, 320)],
      totalAmount: 1020,
      status: "Claimed",
      paymentStatus: "PAID",
      payment_confirmed_at: ts(9 * DAY),
      claimedAt: ts(8 * DAY),
      stockReserved: false,
      createdAt: ts(10 * DAY),
    },
  };
}

/* A few activity log entries for the Admin's Activity Logs. */
function activityLogs() {
  const result: Record<string, Record<string, unknown>> = {};
  const add = (id: string, actorId: string, actorName: string, role: string, action: string, description: string, requestId: string | null, msAgo: number) => {
    result[id] = { actor_id: actorId, actor_name: actorName, actor_role: role, action, description, request_id: requestId, details: {}, timestamp: ts(msAgo) };
  };
  add("demo-log1", "22-LN-0305", "22-LN-0305", "student", "REQUEST_SUBMITTED", "Submitted document request DR-DEMO03.", "DR-DEMO03", 20 * DAY);
  add("demo-log2", "demo-registrar", "Rosa Fernandez", "registrar", "REQUEST_APPROVED", "Approved document request DR-DEMO03.", "DR-DEMO03", 19 * DAY);
  add("demo-log3", "demo-cashier", "Liza Ramos", "cashier", "PAYMENT_CONFIRMED", "Confirmed payment for DR-DEMO03.", "DR-DEMO03", 18 * DAY);
  add("demo-log4", "demo-registrar", "Rosa Fernandez", "registrar", "REQUEST_COMPLETED", "Released documents for DR-DEMO03.", "DR-DEMO03", 15 * DAY);
  add("demo-log5", "22-LN-0204", "22-LN-0204", "student", "REQUEST_SUBMITTED", "Submitted document request DR-DEMO02.", "DR-DEMO02", 3 * DAY);
  add("demo-log6", "demo-registrar", "Rosa Fernandez", "registrar", "REQUEST_APPROVED", "Approved document request DR-DEMO02.", "DR-DEMO02", 2 * DAY);
  add("demo-log7", "22-LN-0101", "22-LN-0101", "student", "REQUEST_SUBMITTED", "Submitted document request DR-DEMO01.", "DR-DEMO01", DAY);
  add("demo-log8", "demo-office", "Ramon Castillo", "general_office", "RESERVATION_CLAIMED", "Marked reservation IR-DEMO02 as claimed.", null, 8 * DAY);
  return result;
}

export function DEMO_SEED(): Seed {
  return {
    accounts: {
      ...student("22-LN-0101", "Maria", "Santos", CTE, "Bachelor of Secondary Education"),
      ...student("22-LN-0102", "Juan", "Dela Cruz", CTE, "Bachelor of Secondary Education"),
      ...student("22-LN-0204", "Carlo", "Mendoza", CCS, "Bachelor of Science in Information Technology", "3rd Year"),
      ...student("22-LN-0305", "Bea", "Garcia", CBPA, "Bachelor of Public Administration"),

      // Two more students for every college.
      ...student("22-LN-0401", "Patricia", "Aquino", CASL, "Bachelor of Science in Biology", "3rd Year"),
      ...student("22-LN-0402", "Joshua", "Bautista", CASL, "Bachelor of Arts in English Language", "4th Year", "B"),
      ...student("22-LN-0403", "Kimberly", "Torres", CBPA, "Bachelor of Science in Business Administration - Major in Financial Management", "2nd Year"),
      ...student("22-LN-0405", "Nicole", "Ramirez", CCS, "Bachelor of Science in Computer Science", "4th Year"),
      ...student("22-LN-0407", "Camille", "Domingo", CTHM, "Bachelor of Science Hospitality Management", "3rd Year"),
      ...student("22-LN-0408", "Adrian", "Soriano", CTHM, "Bachelor of Science Hospitality Management", "4th Year", "B"),
      ...student("22-LN-0411", "Rachelle", "Manalo", CIT, "Bachelor Industrial Technology - Major in Food Service Management", "4th Year"),
      ...student("22-LN-0412", "Daniel", "Ocampo", CIT, "Bachelor Industrial Technology - Major in Electrical Technology", "3rd Year", "B"),

      // Alumni.
      ...alumnus("18-LN-0501", "Kristine", "Lopez", CTE, "Bachelor of Secondary Education", "2022"),
      ...alumnus("17-LN-0502", "Rafael", "Gonzales", CCS, "Bachelor of Science in Information Technology", "2021"),
      ...alumnus("19-LN-0503", "Andrea", "Salazar", CBPA, "Bachelor of Public Administration", "2023"),
      ...alumnus("16-LN-0504", "Victor", "Castro", CIT, "Bachelor Industrial Technology - Major in Automotive Technology", "2020"),
      ...staff("registrar", "registrar", "Rosa", "Fernandez", {
        department: "All Departments / Offices",
        position: "Head Registrar",
        isRegistrarHead: true,
      }),
      // One registrar for each department group, as in the real system.
      ...staff("registrar.caslccs", "registrar", "Teresa", "Lim", {
        department: "COLLEGE OF ARTS, SCIENCES AND LETTERS / COLLEGE OF COMPUTING SCIENCES",
        position: "Registrar",
      }),
      ...staff("registrar.citcthm", "registrar", "Eduardo", "Morales", {
        department: "COLLEGE OF INDUSTRIAL TECHNOLOGY / COLLEGE OF HOSPITALITY AND TOURISM MANAGEMENT",
        position: "Registrar",
      }),
      ...staff("registrar.cbpa", "registrar", "Gloria", "Dizon", {
        department: "COLLEGE OF BUSINESS AND PUBLIC ADMINISTRATION",
        position: "Registrar",
      }),
      ...staff("registrar.cte", "registrar", "Hernan", "Valdez", {
        department: "COLLEGE OF TEACHER EDUCATION",
        position: "Registrar",
      }),
      ...staff("cashier", "cashier", "Liza", "Ramos", { department: "Cashier's Office", position: "Cashier" }),
      ...staff("office", "general_office", "Ramon", "Castillo", { department: "General Office", position: "Staff" }),
      ...staff("admin", "admin", "System", "Administrator", { department: "Administration", position: "Administrator" }),
    },
    claimingSchedules: schedules(),
    inventory: inventory(),
    ...requests(),
    notifications: notifications(),
    itemReservations: itemReservations(),
    activityLogs: activityLogs(),
  };
}
