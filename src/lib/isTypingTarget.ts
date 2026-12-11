export function isCompositionKey(event: KeyboardEvent): boolean {
  // Some browser/IME pairs report 229 before compositionstart is dispatched.
  return event.isComposing || event.keyCode === 229;
}

export function shouldIgnoreOfficeShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || isCompositionKey(event)) return true;
  return event.composedPath().some((target) =>
    target instanceof HTMLElement && (
      target.isContentEditable ||
      target.matches("input, textarea, select, [role='textbox']")
    ),
  );
}
