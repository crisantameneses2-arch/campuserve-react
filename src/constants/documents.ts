export type DocumentDefinition = {
  id: string;
  name: string;
  price: number | null;
  maxPerTransaction: number;
  maxPer7Days: number | null;
  maxPer30Days: number | null;
};

export const DOCUMENTS: DocumentDefinition[] = [
  { id: "tor", name: "Official Transcript of Records", price: 230, maxPerTransaction: 3, maxPer7Days: 5, maxPer30Days: 10 },
  { id: "diploma", name: "Diploma - 2nd Copy", price: 280, maxPerTransaction: 1, maxPer7Days: 1, maxPer30Days: 1 },
  { id: "transfer", name: "Transfer of Credential", price: 80, maxPerTransaction: 1, maxPer7Days: 1, maxPer30Days: 1 },
  { id: "cav", name: "Certificate of Authentication & Verification", price: 60, maxPerTransaction: 3, maxPer7Days: 5, maxPer30Days: 10 },
  { id: "authentication", name: "Authentication - per set", price: 30, maxPerTransaction: 3, maxPer7Days: 5, maxPer30Days: 10 },
  { id: "certified_true_copy", name: "Certified True Copy", price: 30, maxPerTransaction: 5, maxPer7Days: 10, maxPer30Days: 20 },
  { id: "report_rating", name: "Report of Rating", price: 60, maxPerTransaction: 3, maxPer7Days: 5, maxPer30Days: 10 },
  { id: "certificate_grades", name: "Certificate of Grades", price: 60, maxPerTransaction: 3, maxPer7Days: 5, maxPer30Days: 10 },
  { id: "others", name: "Others", price: null, maxPerTransaction: 5, maxPer7Days: null, maxPer30Days: null },
];
