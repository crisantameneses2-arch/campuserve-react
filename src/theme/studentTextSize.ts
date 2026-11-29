export const STUDENT_TEXT_SIZES = ["standard", "large", "extra-large"] as const;
export type StudentTextSize = (typeof STUDENT_TEXT_SIZES)[number];

const storageKey = "campuserve-student-text-size";

export function readStudentTextSize(): StudentTextSize {
  try {
    const size = localStorage.getItem(storageKey);
    if (size === "large" || size === "extra-large") return size;
  } catch {
    // Use the default if browser storage is unavailable.
  }
  return "standard";
}

export function saveStudentTextSize(size: StudentTextSize) {
  try {
    localStorage.setItem(storageKey, size);
  } catch {
    // The selected size still applies for the current session.
  }
}

export function scaledStudentFont(pixels: number): string {
  return `calc(${pixels}px * var(--student-text-scale, 1))`;
}
