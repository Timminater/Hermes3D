export type NameplateBounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

const LABEL_GAP_PX = 3;

/** Move a colliding label up while keeping it near the agent and on screen. */
export function placeNameplate(
  bounds: NameplateBounds,
  placed: readonly NameplateBounds[],
  maxLift: number,
): number | null {
  const originalTop = bounds.top;
  const height = bounds.bottom - bounds.top;
  for (let index = 0; index < placed.length;) {
    const other = placed[index];
    if (
      bounds.right + LABEL_GAP_PX <= other.left ||
      bounds.left >= other.right + LABEL_GAP_PX ||
      bounds.bottom <= other.top - LABEL_GAP_PX ||
      bounds.top >= other.bottom + LABEL_GAP_PX
    ) {
      index += 1;
      continue;
    }

    const bottom = other.top - LABEL_GAP_PX;
    const top = bottom - height;
    if (top < 0 || originalTop - top > maxLift) return null;
    bounds.top = top;
    bounds.bottom = bottom;
    // The new position may overlap a label we passed at the old position.
    index = 0;
  }
  return originalTop - bounds.top;
}
