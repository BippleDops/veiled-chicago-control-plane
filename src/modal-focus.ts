import type { Modal } from "obsidian";

const TAB_STOPS = "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable='true'], audio[controls], video[controls]";

function modalTabStops(modalEl: HTMLElement): HTMLElement[] {
  const view = modalEl.ownerDocument.defaultView;
  return [...modalEl.querySelectorAll<HTMLElement>(TAB_STOPS)]
    .filter((element) => {
      if (element.tabIndex < 0 || element.matches(":disabled")) return false;
      if (element.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')) return false;
      if (element.getClientRects().length === 0) return false;
      if (typeof element.checkVisibility === "function") {
        return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      }
      for (let current: HTMLElement | null = element; current; current = current.parentElement) {
        const style = view?.getComputedStyle(current);
        if (style?.visibility === "hidden" || style?.visibility === "collapse" || style?.opacity === "0") return false;
        if (current === modalEl) break;
      }
      return true;
    })
    .sort((left, right) => (left.tabIndex || Number.MAX_SAFE_INTEGER) - (right.tabIndex || Number.MAX_SAFE_INTEGER));
}

/** Obsidian's modal scope handles Escape but does not contain native Tab navigation. */
export function registerModalFocusTrap(modal: Pick<Modal, "modalEl" | "scope">): void {
  const moveFocus = (event: KeyboardEvent): boolean => {
    const { modalEl } = modal;
    if (!modalEl.isConnected) return true;
    event.preventDefault();
    const controls = modalTabStops(modalEl);
    if (controls.length === 0) {
      modalEl.tabIndex = -1;
      modalEl.focus({ preventScroll: true });
      return false;
    }
    const active = modalEl.ownerDocument.activeElement;
    const index = controls.findIndex((element) => element === active);
    const next = index < 0
      ? event.shiftKey ? controls.length - 1 : 0
      : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
    controls[next]?.focus({ preventScroll: true });
    return false;
  };
  modal.scope.register([], "Tab", moveFocus);
  modal.scope.register(["Shift"], "Tab", moveFocus);
}
