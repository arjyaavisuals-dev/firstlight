// What the device can afford.

/** Phones, tablets and low-memory devices. */
export const constrained = (): boolean =>
  window.matchMedia('(pointer: coarse)').matches ||
  ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4;

/** Pixels drawn for each CSS pixel of a full-screen 2D overlay. Capped where every pixel costs. */
export const overlayRatio = (): number => {
  const ratio = window.devicePixelRatio || 1;
  return constrained() ? Math.min(ratio, 1.5) : ratio;
};
