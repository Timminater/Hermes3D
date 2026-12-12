import { expect, it, vi } from "vitest";
import { finishSharedFurnitureSwitch, scheduleSharedFurnitureAutosave } from "@/features/retro-office/core/sharedFurnitureSave";
import type { FurnitureItem } from "@/features/retro-office/core/types";

const layout = (x: number): FurnitureItem[] => [{ _uid: "desk", type: "desk_cubicle", x, y: 0 }];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

it("waits for repeated edits during delayed saves before switching renderers", async () => {
  let saved = layout(0);
  let draft = layout(1);
  const firstDraft = draft;
  const first = deferred<boolean>();
  const second = deferred<boolean>();
  const third = deferred<boolean>();
  const save = vi.fn<(items: FurnitureItem[]) => Promise<boolean>>()
    .mockImplementationOnce(async (items) => {
      await first.promise;
      saved = items;
      return true;
    })
    .mockImplementationOnce(async (items) => {
      await second.promise;
      saved = items;
      return true;
    })
    .mockImplementationOnce(async (items) => {
      await third.promise;
      saved = items;
      return true;
    });
  const switchRenderer = vi.fn(() => expect(saved).toBe(draft));
  const transition = finishSharedFurnitureSwitch({
    readDraft: () => draft,
    readSaved: () => saved,
    readPending: () => null,
    save,
    switchRenderer,
  });
  expect(save).toHaveBeenNthCalledWith(1, firstDraft);
  draft = layout(2);
  draft = layout(3);
  const latestAfterFirst = draft;
  first.resolve(true);
  await vi.waitFor(() => expect(save).toHaveBeenNthCalledWith(2, latestAfterFirst));
  expect(switchRenderer).not.toHaveBeenCalled();
  draft = layout(4);
  second.resolve(true);
  await vi.waitFor(() => expect(save).toHaveBeenNthCalledWith(3, draft));
  expect(switchRenderer).not.toHaveBeenCalled();
  third.resolve(true);
  await transition;
  expect(switchRenderer).toHaveBeenCalledOnce();
});

it("stays in the current renderer when the pending layout save conflicts", async () => {
  const pending = deferred<boolean>();
  const saved = layout(0);
  const draft = layout(1);
  const save = vi.fn();
  const switchRenderer = vi.fn();
  const transition = finishSharedFurnitureSwitch({
    readDraft: () => draft,
    readSaved: () => saved,
    readPending: () => pending.promise,
    save,
    switchRenderer,
  });
  pending.resolve(false);
  await transition;
  expect(save).not.toHaveBeenCalled();
  expect(switchRenderer).not.toHaveBeenCalled();
});


it("does not write an older layout against a newer revision after the clean editor hydrates", async () => {
  vi.useFakeTimers();
  try {
    const staleRenderA = layout(100);
    const acceptedB = layout(125);
    let persisted = { revision: 1, furniture: staleRenderA };
    let hydratedRevision = 1;
    let saved = staleRenderA;
    let draft = layout(110);
    const save = vi.fn(async (items: FurnitureItem[]) => {
      if (hydratedRevision !== persisted.revision) return false;
      persisted = { revision: persisted.revision + 1, furniture: items };
      return true;
    });
    const schedule = () => scheduleSharedFurnitureAutosave(() => draft === saved ? null : draft, save);

    // A previous effect could have set a timer before the edit was reverted.
    const cleanup = schedule();
    draft = staleRenderA;
    persisted = { revision: 2, furniture: acceptedB };
    // The conflict response to an unrelated write hydrates the clean editor.
    hydratedRevision = 2;
    draft = acceptedB;
    saved = acceptedB;
    expect(schedule()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(350);
    expect(save).not.toHaveBeenCalled();
    expect(persisted).toEqual({ revision: 2, furniture: acceptedB });
    cleanup?.();

    // A genuinely stale dirty draft still uses its own base and conflicts.
    hydratedRevision = 1;
    saved = staleRenderA;
    draft = layout(150);
    schedule();
    await vi.advanceTimersByTimeAsync(350);
    expect(save).toHaveBeenCalledWith(draft);
    expect(persisted).toEqual({ revision: 2, furniture: acceptedB });
  } finally {
    vi.useRealTimers();
  }
});
