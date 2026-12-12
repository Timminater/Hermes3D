# Office rendering benchmark

Start Studio on loopback, then run the benchmark against the running server. For comparisons, use the same build mode, browser, preset and machine on each run.

```bash
npm run --silent benchmark:office -- --url http://127.0.0.1:3000 --preset low > office-benchmark.json
```

The runner uses a fresh Chromium context and an in-browser gateway fixture with three idle agents. It opens the ordinary 3D office at 1280 × 720 with device pixel ratio 1. The runner serves its Latin fallback font from a local fixture, along with local page assets and in-browser office data. The runner defaults to a 10-second settle and 20-second sample. Choose `low`, `balanced` or `ultra` with `--preset`. Set `--settle-ms` and `--sample-ms` to whole numbers from 1,000 through 120,000 for custom durations. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to select an installed Chromium, or install Playwright's browser with `npx playwright install chromium`. Use `--software` to select SwiftShader.

The JSON includes browser and WebGL renderer identity, preset, canvas buffer dimensions before and after the sample, render count, actual sample duration, measured FPS and median frame interval. The probe counts one frame per completed renderer loop that drew to the office canvas. Frame interval measures time between finished canvas submissions in the browser. The canvas retains its usual adaptive resolution, so compare the reported drawing-buffer dimensions and renderer before interpreting FPS. An interrupted or empty sample exits with an error.

Instrumentation is enabled on `/office?benchmark=1` for the interactive 3D view. Stream output retains its own render clock. The repeatable measurement workflow takes inspiration from [onursi/Hermes3D](https://github.com/onursi/Hermes3D/commit/b73c09b8b737c1ccfa5ea6656210f0eaf7641210).
