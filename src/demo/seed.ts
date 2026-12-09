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

function item(name: string, size: string, price: number, stock: number) {
  const online = Math.ceil(stock / 2);
  const walkIn = stock - online;
  return {
    itemName: name,
    size,
    price,
    totalStock: stock,
    onlineStock: online,
    walkInStock: walkIn,
    availableOnline: online,
    availableWalkIn: walkIn,
    reservedQuantity: 0,
    soldOnline: 0,
    soldWalkIn: 0,
    status: "In Stock",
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
  add("ID Lace", ["N/A"], 60, 100);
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

  // A finished group request: host + two classmates from CTE.
  add("DR-DEMOG1", "22-LN-0102", "PENDING", 0.2, [["tor", "Official Transcript of Records", 3, 230]], {
    request_method: "WITH_OTHERS",
    purpose: "Board exam application",
    finalized_at: ts(0.2 * DAY),
  });
  ["22-LN-0103", "22-LN-0104"].forEach((memberId, index) => {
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

export function DEMO_SEED(): Seed {
  return {
    accounts: {
      ...student("22-LN-0101", "Maria", "Santos", CTE, "Bachelor of Secondary Education"),
      ...student("22-LN-0102", "Juan", "Dela Cruz", CTE, "Bachelor of Secondary Education"),
      ...student("22-LN-0103", "Angela", "Reyes", CTE, "Bachelor of Technology and Livelihood Education"),
      ...student("22-LN-0104", "Mark", "Villanueva", CTE, "Bachelor of Secondary Education", "4th Year", "B"),
      ...student("22-LN-0204", "Carlo", "Mendoza", CCS, "Bachelor of Science in Information Technology", "3rd Year"),
      ...student("22-LN-0305", "Bea", "Garcia", CBPA, "Bachelor of Public Administration"),

      // Two more students for every college.
      ...student("22-LN-0401", "Patricia", "Aquino", CASL, "Bachelor of Science in Biology", "3rd Year"),
      ...student("22-LN-0402", "Joshua", "Bautista", CASL, "Bachelor of Arts in English Language", "4th Year", "B"),
      ...student("22-LN-0403", "Kimberly", "Torres", CBPA, "Bachelor of Science in Business Administration - Major in Financial Management", "2nd Year"),
      ...student("22-LN-0404", "Paolo", "Navarro", CBPA, "Bachelor of Public Administration", "4th Year", "B"),
      ...student("22-LN-0405", "Nicole", "Ramirez", CCS, "Bachelor of Science in Computer Science", "4th Year"),
      ...student("22-LN-0406", "Kevin", "Flores", CCS, "Bachelor of Science in Information Technology", "2nd Year", "B"),
      ...student("22-LN-0407", "Camille", "Domingo", CTHM, "Bachelor of Science Hospitality Management", "3rd Year"),
      ...student("22-LN-0408", "Adrian", "Soriano", CTHM, "Bachelor of Science Hospitality Management", "4th Year", "B"),
      ...student("22-LN-0409", "Jasmine", "Cruz", CTE, "Bachelor of Technical- Vocational Teacher Education", "3rd Year"),
      ...student("22-LN-0410", "Miguel", "Pascual", CTE, "Bachelor of Secondary Education", "2nd Year", "B"),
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
  };
}
