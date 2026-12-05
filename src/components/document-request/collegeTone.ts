/*
 * Departmental colour for a student's college, used to tint their
 * profile badge and department label:
 *   CTE blue · CCS gray · CTHM pink · CASL green · CIT yellow · CBPA red
 * Returns "" when the college is unknown (the default blue badge is kept).
 */
export type CollegeTone = "cte" | "ccs" | "cthm" | "casl" | "cit" | "cbpa" | "";

export function getCollegeTone(college: string | undefined | null): CollegeTone {
  const value = String(college ?? "").toUpperCase();

  if (!value) return "";
  if (/\bCTE\b|TEACHER EDUCATION/.test(value)) return "cte";
  if (/\bCCS\b|COMPUTING SCIENCES?/.test(value)) return "ccs";
  if (/\bCTHM\b|\bCHTM\b|HOSPITALITY|TOURISM/.test(value)) return "cthm";
  if (/\bCASL?\b|ARTS,? SCIENCES?/.test(value)) return "casl";
  if (/\bCIT\b|INDUSTRIAL TECHNOLOGY/.test(value)) return "cit";
  if (/\bCBPA\b|BUSINESS/.test(value)) return "cbpa";
  return "";
}
