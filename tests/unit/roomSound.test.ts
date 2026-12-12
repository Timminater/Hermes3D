import { describe, expect, it, vi } from "vitest";
import { createOfficeRoomSound, spatialRoomSound } from "@/features/retro-office/systems/roomSound";

const audioParam = () => ({ value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
const audioNode = () => ({ connect: vi.fn(), disconnect: vi.fn() });
const mockAudio = () => {
  const context = {
    currentTime: 3,
    state: "running",
    destination: {},
    resume: vi.fn(async () => { context.state = "running"; }),
    close: vi.fn(async () => { context.state = "closed"; }),
    createGain: vi.fn(() => ({ ...audioNode(), gain: audioParam() })),
    createStereoPanner: vi.fn(() => ({ ...audioNode(), pan: audioParam() })),
    createOscillator: vi.fn(() => ({ ...audioNode(), frequency: audioParam(), onended: null, start: vi.fn(), stop: vi.fn(), type: "sine" })),
  };
  return { context, makeContext: vi.fn(() => context as unknown as AudioContext) };
};

const centered = { pan: 0, attenuation: 1 };

describe("spatial office cues", () => {
  it("keeps audio opt-in and pans using the station and camera positions", async () => {
    const { context, makeContext } = mockAudio();
    const player = createOfficeRoomSound(makeContext);
    player.unlock();
    await player.enter("qa", centered);
    expect(makeContext).not.toHaveBeenCalled();
    player.configure({ enabled: true, volume: 0.4 });
    await player.enter("qa", centered);
    expect(makeContext).not.toHaveBeenCalled();
    player.unlock();
    const spatial = spatialRoomSound({ x: 4, z: 0 }, { x: 0, z: 0 }, { x: 0, z: -1 });
    expect(spatial.pan).toBe(1);
    expect(spatial.attenuation).toBeLessThan(1);
    await player.enter("qa", spatial);
    expect(context.createOscillator).toHaveBeenCalledTimes(3);
    expect(context.createStereoPanner.mock.results[0].value.pan.value).toBe(1);
    expect(context.createGain.mock.results[0].value.gain.value).toBe(0.4);
  });

  it("cuts the previous cue on room change, zero volume and teardown", async () => {
    const { context, makeContext } = mockAudio();
    const player = createOfficeRoomSound(makeContext);
    player.configure({ enabled: true, volume: 0.4 });
    player.unlock();
    await player.enter("qa", centered);
    const qa = context.createOscillator.mock.results[0].value;
    await player.enter("github", centered);
    expect(qa.disconnect).toHaveBeenCalledOnce();
    const github = context.createOscillator.mock.results[3].value;
    player.configure({ enabled: true, volume: 0 });
    expect(github.disconnect).toHaveBeenCalledOnce();
    await player.enter("phone", centered);
    expect(context.createOscillator).toHaveBeenCalledTimes(6);
    player.close();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it("does not start a pending cue when the browser unlock resolves after mute", async () => {
    const { context, makeContext } = mockAudio();
    context.state = "suspended";
    let complete!: () => void;
    context.resume.mockImplementationOnce(() => new Promise((resolve) => {
      complete = () => { context.state = "running"; resolve(); };
    }));
    const player = createOfficeRoomSound(makeContext);
    player.configure({ enabled: true, volume: 0.4 });
    player.unlock();
    const pending = player.enter("phone", centered);
    player.configure({ enabled: false, volume: 0.4 });
    complete();
    await pending;
    expect(context.createOscillator).not.toHaveBeenCalled();
  });
});
