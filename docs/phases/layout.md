# Courtyard office layout

Choose **Courtyard** under **Studio Settings → 3D office layout**. The layout has a workstation wing with twelve desks and a meeting table, a lounge with the task board and ping-pong table, a gym with equipment, and an outdoor garden with a pool deck. Agents use the walkways and gates to move between rooms. The pool, walls, and planters affect navigation and furniture placement.

Choose **Standard** to reopen the shared office configuration. The layout choice, Courtyard furniture edits, and Courtyard desk assignments are saved in the current browser. Pending Standard furniture edits are saved through the workspace revision checks before Studio switches layouts. Resolve any shared furniture save error in the office editor before switching.

**Classic** and **Forest lodge** are available under the separate **3D office theme** setting. The theme controls materials and atmosphere. Pixel mode and the read-only camera output retain their existing layouts. The remote office continues to use the remote source or the Standard office fallback.

The Courtyard adapts the independent building, activity zones, and pool from [Dellanio's optional house layout](https://github.com/dellanio/Hermes3D/commit/47729da01463f0855909b9d412d05d51bfdfe611). Its geometry is built from local meshes and its stations use the existing Hermes3D interactive furniture and agent routing.

```bash
npm run test -- --run tests/unit/courtyardLayout.test.ts tests/unit/officeTheme.test.ts tests/unit/sharedFurnitureSwitch.test.ts tests/unit/navigation.navBlockers.test.ts
```
