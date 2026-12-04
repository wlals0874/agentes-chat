/**
 * Text selected across the conversation is let go by a click outside it or by Escape.
 *
 * WebKit (Safari, the Mac app) keeps a selection when the press lands on a part that cannot be selected, and the
 * conversation is full of them (faces, heads, times, dividers: `user-select: none`). A selection dragged over the
 * whole list then had nowhere left to be let go: every click landed on such a part, and Escape never clears a
 * selection in any browser. Only the page's own selection is touched, never a field's, and a press on a control
 * (a message's Copy, a menu) or on the selected text itself (to drag it) keeps it.
 */

/** What a press keeps the selection for: controls that may act on it, and fields, which take it over themselves. */
const KEEPS =
  "button, a[href], [role='button'], [role='menu'], [role='menuitem'], input, textarea, select, [contenteditable]:not([contenteditable='false'])";

function pageSelection(doc: Document): Selection | null {
  const selection = doc.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  // A field's own selection (Firefox reports it here too) is the field's.
  const active = doc.activeElement;
  if (active instanceof Element && active.closest("input, textarea, [contenteditable]:not([contenteditable='false'])"))
    return null;
  return selection;
}

function onSelection(selection: Selection, x: number, y: number): boolean {
  for (let i = 0; i < selection.rangeCount; i++)
    for (const r of Array.from(selection.getRangeAt(i).getClientRects()))
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
  return false;
}

/** Whether a press at `target` (`x`, `y`) lets the page's selection go. */
export function pressReleases(doc: Document, target: EventTarget | null, x: number, y: number): boolean {
  const selection = pageSelection(doc);
  if (!selection) return false;
  if (target instanceof Element && target.closest(KEEPS)) return false;
  return !onSelection(selection, x, y);
}

/** Installs the release on the page; returns how to remove it. */
export function releaseSelectionOnPress(doc: Document = document): () => void {
  const press = (e: PointerEvent) => {
    if (e.button !== 0 || e.pointerType !== "mouse" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
    if (pressReleases(doc, e.target, e.clientX, e.clientY)) doc.getSelection()?.removeAllRanges();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    if (pageSelection(doc)) doc.getSelection()?.removeAllRanges();
  };
  doc.addEventListener("pointerdown", press, true);
  doc.addEventListener("keydown", key);
  return () => {
    doc.removeEventListener("pointerdown", press, true);
    doc.removeEventListener("keydown", key);
  };
}
