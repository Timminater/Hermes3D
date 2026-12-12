# Speaker camera and 3D agent selection

In the 3D office, enable **Studio Settings → Follow speaking agents**. The camera follows the agent speaking in the scene and returns to the previous pan, zoom, and angle after four seconds without speech. Orbiting, choosing a preset, selecting an agent, using a station, or entering manual follow takes precedence. With **Reduce motion in the 3D office**, the camera takes a stationary shot and switches back without easing.

For a camera-only feed, open `/office?stream=1&camera=SPEAKER`. This mode reacts to live assistant streaming, confirmed replies, and the `office.speech` bridge. It draws the scene without speech bubbles, transcript text, or Studio controls. The default overview and `camera=ORBIT` modes stay available.

Each interactive avatar carries a simple pointer cylinder for hover, click, and context menus. Avatar geometry and accessories stay outside the pointer event tree. Dragging across an avatar continues to orbit the camera.

The speaking shot adapts [kpimchanoknaboon-prog's camera change](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/f1e4e97437476699534a20bf57d00aef3da27912). The avatar pointer volume adapts [kpimchanoknaboon-prog's hit cylinder](https://github.com/kpimchanoknaboon-prog/Hermes3D/commit/b35b66ecb31ee93964989ecdb347642caada8045).

```bash
npm run test -- --run tests/unit/speakerCamera.test.ts tests/unit/streamOutput.test.ts tests/unit/officeSpeechTurns.test.ts tests/unit/useFinalizedAssistantReplyListener.test.ts
```
