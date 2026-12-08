/**
 * How many copies (or sets) of a document one student may request.
 * perRequest caps a single request; per7Days / per30Days cap the
 * total over the last 7 / 30 days, counting the new request too.
 * In a group request the limits apply to each member's own copies.
 * null means no rolling limit.
 */
export interface DocumentLimits {
  perRequest: number;
  per7Days: number | null;
  per30Days: number | null;
  unit: "copy" | "set";
}

export const DOCUMENTS = [
  {
    id: "tor",
    name: "Official Transcript of Records",
    price: 230,
    limits: { perRequest: 3, per7Days: 5, per30Days: 10, unit: "set" },
  },
  {
    id: "diploma",
    name: "Diploma - 2nd Copy",
    price: 280,
    limits: { perRequest: 1, per7Days: 1, per30Days: 1, unit: "copy" },
  },
  {
    id: "transfer",
    name: "Transfer of Credential",
    price: 80,
    limits: { perRequest: 1, per7Days: 1, per30Days: 1, unit: "copy" },
  },
  {
    id: "cav",
    name: "Certificate of Authentication & Verification",
    price: 60,
    limits: { perRequest: 3, per7Days: 5, per30Days: 10, unit: "set" },
  },
  {
    id: "authentication",
    name: "Authentication - per set",
    price: 30,
    limits: { perRequest: 3, per7Days: 5, per30Days: 10, unit: "set" },
  },
  {
    id: "certified_true_copy",
    name: "Certified True Copy",
    price: 30,
    limits: { perRequest: 5, per7Days: 10, per30Days: 20, unit: "copy" },
  },
  {
    // Report of Rating and Certificate of Grades share one entry and
    // the same limits (3 / 5 / 10 copies).
    id: "report_rating",
    name: "Report of Rating/Certificate of Grades",
    price: 60,
    limits: { perRequest: 3, per7Days: 5, per30Days: 10, unit: "copy" },
  },
  {
    id: "others",
    name: "Others",
    price: null,
    limits: { perRequest: 5, per7Days: null, per30Days: null, unit: "copy" },
  },
] as const satisfies readonly {
  id: string;
  name: string;
  price: number | null;
  limits: DocumentLimits;
}[];

/** Limits for a document; unknown types use the "Others" limits. */
export function getDocumentLimits(idOrName: string): DocumentLimits {
  return (getDocumentEntry(idOrName) ?? DOCUMENTS[DOCUMENTS.length - 1]).limits;
}

/** The catalog entry for an id or a stored document_type (id or name). */
export function getDocumentEntry(idOrName: string) {
  const key = idOrName.trim().toLowerCase().replace(/[–—]/g, "-");
  return DOCUMENTS.find(
    (item) => item.id === key || item.name.toLowerCase() === key
  );
}
