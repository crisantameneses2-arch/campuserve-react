export const ONE_DOT_DURATION_SECONDS: number;

export function createOneDotReel(
  svg: SVGSVGElement,
  idPrefix: string,
): Promise<(seconds: number) => void>;

export function renderOneDotAudio(): Promise<AudioBuffer>;
