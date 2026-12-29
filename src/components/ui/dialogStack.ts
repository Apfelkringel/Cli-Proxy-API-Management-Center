/**
 * Central overlay stack shared by Modal, Sheet, and mobile navigation drawers.
 * Ensures Escape and Tab focus trapping only run for the topmost open overlay
 * and lets stacked overlays layer deterministically above one another.
 */

const openStack: string[] = [];

export const pushOverlay = (id: string): number => {
  const existing = openStack.indexOf(id);
  if (existing !== -1) {
    openStack.splice(existing, 1);
  }
  openStack.push(id);
  return openStack.length - 1;
};

export const removeOverlay = (id: string): void => {
  const index = openStack.indexOf(id);
  if (index !== -1) {
    openStack.splice(index, 1);
  }
};

export const isTopOverlay = (id: string): boolean =>
  openStack.length === 0 || openStack[openStack.length - 1] === id;

export const getOverlayStackIndex = (id: string): number => {
  const index = openStack.indexOf(id);
  return index >= 0 ? index : 0;
};
