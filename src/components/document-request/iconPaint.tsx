import { useId } from "react";

/*
 * Gradient paint for the document-request icons (method choice, member
 * list and document list). Front shapes run from a light sky blue at the
 * top-left to a deep navy at the bottom-right; the shape behind uses a
 * pale version of the same blue. Each icon gets its own ids so several
 * on one page never clash.
 */
export function useIconPaint() {
  const id = useId().replace(/:/g, "");
  const frontId = `rwx-ic-front-${id}`;
  const backId = `rwx-ic-back-${id}`;
  const midId = `rwx-ic-mid-${id}`;
  const shineId = `rwx-ic-shine-${id}`;

  const defs = (
    <defs>
      <linearGradient id={frontId} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#5cc4f4" />
        <stop offset="0.55" stopColor="#2a7fbd" />
        <stop offset="1" stopColor="#173f6b" />
      </linearGradient>
      <linearGradient id={backId} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#b9e3fa" />
        <stop offset="1" stopColor="#5aa4d6" />
      </linearGradient>
      {/* a second, lighter front tone (the avatar behind in a stack) */}
      <linearGradient id={midId} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#9adaf8" />
        <stop offset="1" stopColor="#3f8fc8" />
      </linearGradient>
      {/* glossy highlight laid over the top of a shape */}
      <linearGradient id={shineId} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity="0.6" />
        <stop offset="1" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
    </defs>
  );

  return {
    uid: id,
    defs,
    front: `url(#${frontId})`,
    back: `url(#${backId})`,
    mid: `url(#${midId})`,
    shine: `url(#${shineId})`,
  };
}
