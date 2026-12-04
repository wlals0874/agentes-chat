import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import { releaseSelectionOnPress } from "../src/chat/selection-release";

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.innerHTML = "";
  document.getSelection()?.removeAllRanges();
});

/** A conversation of two messages with a face that cannot be selected, its text all selected. */
function selected() {
  document.body.innerHTML = `
    <div class="list">
      <span class="face" style="user-select:none">P</span>
      <p id="a">첫 메시지</p><p id="b">둘째 메시지</p>
      <button id="copy">Copy</button>
      <textarea id="field"></textarea>
    </div>`;
  const range = document.createRange();
  range.setStartBefore(document.getElementById("a") as Node);
  range.setEndAfter(document.getElementById("b") as Node);
  const selection = document.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
  stops.push(releaseSelectionOnPress(document));
  return selection;
}

const press = (el: Element, init: PointerEventInit = {}) =>
  el.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      pointerType: "mouse",
      clientX: 9999,
      clientY: 9999,
      ...init,
    }),
  );

describe("a selection over the conversation is let go", () => {
  test("by a click on a part that cannot be selected, which WebKit leaves it under", () => {
    const selection = selected();
    press(document.querySelector(".face") as Element);
    expect(selection.isCollapsed).toBe(true);
  });

  test("by Escape", () => {
    const selection = selected();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(selection.isCollapsed).toBe(true);
  });

  test("but not by a click on a control that may act on it, nor a shift-click that extends it", () => {
    const selection = selected();
    press(document.getElementById("copy") as Element);
    expect(selection.isCollapsed).toBe(false);
    press(document.querySelector(".face") as Element, { shiftKey: true });
    expect(selection.isCollapsed).toBe(false);
  });

  test("nor by Escape that something else already took", () => {
    const selection = selected();
    const taken = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    taken.preventDefault();
    document.dispatchEvent(taken);
    expect(selection.isCollapsed).toBe(false);
  });
});
