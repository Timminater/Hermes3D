import type Phaser from "phaser";

import type { OfficeSceneBridge } from "./OfficeSceneBridge";

export type OfficeEditorCallbacks = {
  onObjectMoved?: (id: string, x: number, y: number) => void;
  onSelectionChange?: (ids: string[]) => void;
};

export function attachOfficeEditor(
  scene: Phaser.Scene,
  bridge: OfficeSceneBridge,
  sprites: Map<string, Phaser.GameObjects.Image>,
  redraw: () => void,
  callbacks: OfficeEditorCallbacks,
) {
  const selected = new Set<string>();
  let drag: { id: string; offsetX: number; offsetY: number; startX: number; startY: number } | null = null;

  const position = (pointer: Phaser.Input.Pointer) => scene.cameras.main.getWorldPoint(pointer.x, pointer.y);
  const targetPosition = (pointer: Phaser.Input.Pointer, target: NonNullable<typeof drag>) => {
    const point = position(pointer);
    const { width, height } = bridge.getState().map.canvas;
    return {
      x: Math.max(0, Math.min(width, Math.round((point.x - target.offsetX) / 16) * 16)),
      y: Math.max(0, Math.min(height, Math.round((point.y - target.offsetY) / 16) * 16)),
    };
  };

  scene.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
    const point = position(pointer);
    const map = bridge.getState().map;
    const target = [...map.objects].reverse().sort((a, b) => b.zIndex - a.zIndex).find((object) => {
      const layer = map.layers.find((item) => item.id === object.layerId);
      return object.assetId !== "office_bg" && !layer?.locked &&
        sprites.get(object.id)?.getBounds().contains(point.x, point.y);
    });
    const shift = (pointer.event as MouseEvent | undefined)?.shiftKey;
    if (!shift || !target) selected.clear();
    if (target) {
      if (shift && selected.has(target.id)) selected.delete(target.id);
      else selected.add(target.id);
    }
    drag = target && selected.has(target.id)
      ? { id: target.id, offsetX: point.x - target.x, offsetY: point.y - target.y, startX: pointer.x, startY: pointer.y }
      : null;
    callbacks.onSelectionChange?.([...selected]);
    redraw();
  });

  scene.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
    if (!drag || !pointer.isDown) return;
    const point = targetPosition(pointer, drag);
    sprites.get(drag.id)?.setPosition(point.x, point.y);
  });

  scene.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
    if (!drag) return;
    const target = drag;
    drag = null;
    if (Math.hypot(pointer.x - target.startX, pointer.y - target.startY) >= 3) {
      const point = targetPosition(pointer, target);
      callbacks.onObjectMoved?.(target.id, point.x, point.y);
    }
    redraw();
  });

  scene.input.on("pointerupoutside", () => {
    drag = null;
    redraw();
  });

  return selected;
}
