import type { CSSProperties } from "react";

export const MIN_STUDENT_TEXT_SIZE = 100;
export const MAX_STUDENT_TEXT_SIZE = 150;

const storageKey = "campuserve-student-text-size";

export function readStudentTextSize(): number {
  try {
    const savedSize = localStorage.getItem(storageKey);
    if (savedSize === "large") return 125;
    if (savedSize === "extra-large") return MAX_STUDENT_TEXT_SIZE;

    const size = Number(savedSize);
    if (Number.isInteger(size) && size >= MIN_STUDENT_TEXT_SIZE && size <= MAX_STUDENT_TEXT_SIZE) {
      return size;
    }
  } catch {
    // Use the default if browser storage is unavailable.
  }
  return MIN_STUDENT_TEXT_SIZE;
}

export function saveStudentTextSize(size: number) {
  try {
    localStorage.setItem(storageKey, String(size));
  } catch {
    // The selected size still applies for the current session.
  }
}

export function studentTextSizeStyle(size: number): CSSProperties & { "--student-text-scale": number } {
  return { "--student-text-scale": size / 100 };
}

export function scaledStudentFont(pixels: number): string {
  return `calc(${pixels}px * var(--student-text-scale, 1))`;
}
