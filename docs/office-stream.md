# Office camera for OBS and wall displays

Open `/office?stream=1` at your normal Studio address. In OBS, add a Browser Source with that URL and set its width and height to match your output. Use the same FPS in OBS and in the URL. Enable **Shutdown source when not visible** to release browser and GPU resources when OBS hides the source.

| Setting | Default | Effect |
| --- | --- | --- |
| `fps` | `30` | Caps the render rate to 1–60 frames per second |
| `dpr` | `1` | Sets the render resolution multiplier to 0.5–2 |
| `shadows` | Studio graphics setting | Use `0` to disable shadows |
| `camera` | Office overview | Use `ORBIT` for a slow moving camera or [`SPEAKER`](phases/camera.md) to follow visible speakers |

For example, `/office?stream=1&fps=24&dpr=0.75&shadows=0&camera=ORBIT` lowers the render resolution and animates the camera.

Use the normal Studio sign-in form in OBS **Interact** or the wall display browser if access protection is enabled. After sign-in, reopen the camera URL in the same browser session. Keep credentials out of the source URL. Configure the runtime in the regular `/office` first. The camera uses the existing runtime connection, saved layout and avatars. Anyone who can see your capture can see the agents and office layout displayed there.

When interacting with the source, press **Space** to pause or resume and **R** to reset the camera and renderer. The camera also pauses while the document is hidden or WebGL is lost and resumes when the browser becomes visible or restores WebGL. It can render below the configured cap when the scene exceeds available resources. For troubleshooting in a browser console, `window.__hermes3dStream` shows the current state and counts completed renderer output to the canvas.
