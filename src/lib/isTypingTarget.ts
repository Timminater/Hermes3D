export function isCompositionKey(event: KeyboardEvent): boolean {
  // Some browser/IME pairs report 229 before compositionstart is dispatched.
  return event.isComposing || event.keyCode === 229;
}

export function shouldSendOnComposerEnter(event: KeyboardEvent, mobile: boolean): boolean {
  return !mobile && event.key === "Enter" && !event.shiftKey && !event.defaultPrevented && !isCompositionKey(event);
}

export function shouldIgnoreOfficeShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || isCompositionKey(event)) return true;
  const targets = event.composedPath().filter((target): target is HTMLElement => target instanceof HTMLElement);
  if (targets.some((target) => target.matches("input, textarea, select, [role='textbox']"))) return true;
  if (targets[0]?.isContentEditable) return true;
  // Retain the nearest explicit setting, including contenteditable="false".
  const editable = targets.find((target) => target.hasAttribute("contenteditable"))?.getAttribute("contenteditable");
  return editable === "" || editable === "true" || editable === "plaintext-only";
}
