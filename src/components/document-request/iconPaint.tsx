import { useId } from "react";

/*
 * Gradient paint for the document-request icons (method choice, member
 * list and document list). Flat shapes, each filled with a simple
 * two-stop diagonal gradient in the dashboard's style: blue, green and
 * yellow, plus a pale tint of each for the shape behind. Each icon gets
 * its own ids so several on one page never clash.
 */
const TONES = {
  blue: ["#3a7fc2", "#7fc0ea"],
  blueSoft: ["#b4daf3", "#e3f2fc"],
  green: ["#2f9c7c", "#86d4b3"],
  greenSoft: ["#b2e3cf", "#e2f6ee"],
  yellow: ["#e6a43c", "#fbd889"],
  yellowSoft: ["#f8e2a8", "#fff6dc"],
} as const;

type Tone = keyof typeof TONES;

export function useIconPaint() {
  const id = useId().replace(/:/g, "");
  const ref = (tone: Tone) => `rwx-ic-${tone}-${id}`;

  const defs = (
    <defs>
      {(Object.keys(TONES) as Tone[]).map((tone) => (
        <linearGradient key={tone} id={ref(tone)} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={TONES[tone][0]} />
          <stop offset="1" stopColor={TONES[tone][1]} />
        </linearGradient>
      ))}
    </defs>
  );

  const url = (tone: Tone) => `url(#${ref(tone)})`;

  return {
    uid: id,
    defs,
    blue: url("blue"),
    blueSoft: url("blueSoft"),
    green: url("green"),
    greenSoft: url("greenSoft"),
    yellow: url("yellow"),
    yellowSoft: url("yellowSoft"),
  };
}
