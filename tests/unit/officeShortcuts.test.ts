import { describe, expect, it } from "vitest";
import { isCompositionKey, shouldIgnoreOfficeShortcut } from "@/lib/isTypingTarget";

function ignored(target: HTMLElement, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true, ...options });
  let result = false;
  target.addEventListener("keydown", (key) => { result = shouldIgnoreOfficeShortcut(key); }, { once: true });
  target.dispatchEvent(event);
  return result;
}

describe("office shortcuts", () => {
  it("leaves space and editing keys to form fields and a nested editable element", () => {
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const child = editor.appendChild(document.createElement("span"));
    expect(ignored(document.createElement("textarea"), { key: "Delete" })).toBe(true);
    expect(ignored(child)).toBe(true);
    child.setAttribute("contenteditable", "false");
    expect(ignored(child)).toBe(false);
  });

  it("recognizes composing key events and the legacy IME key code", () => {
    expect(ignored(document.createElement("div"), { isComposing: true })).toBe(true);
    const legacy = new KeyboardEvent("keydown", { key: "Escape" });
    Object.defineProperty(legacy, "keyCode", { value: 229 });
    expect(isCompositionKey(legacy)).toBe(true);
  });
});
