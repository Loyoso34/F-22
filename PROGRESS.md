# PROJECT RAPTOR - progress log

Living document: what works, what is left, decisions, measurements, known issues. The checklist per requirement is in docs/REQUIREMENTS.md.

## Status by phase
| # | Phase | State |
|---|---|---|
| 1-2 | Toolchain, rendering pipeline | done; look development continues |
| 3, 10 | F-22A model and animation | done; last close-up inspection open |
| 4-6 | Flight physics, control laws, engines, gear, playable from cold start to landing | done, tested |
| 7-9 | Terrain, ocean, streaming, city, air base, airport | done; detail inspection open |
| 11-12 | Cockpit, displays, HUD, touch controls | done; legibility check at phone resolution open |
| 13-14 | Atmosphere, clouds, weather, effects | done |
| 15-16 | Sound, cameras, replay | done; replay and crash screens need a scripted check |
| 17 | Loading screen, menu, settings, 13 flights, two languages | in progress: title picture, preview pictures |
| 18 | Optimisation | open |
| 19 | QA | open |
| 20 | Documentation, final production check | open |

## Technical decisions
- Three.js `WebGPURenderer` + TSL; WebGL2 fallback compiled from the same node graphs. No runtime dependencies beyond three, the meshoptimizer decoder and fonts.
- World axes: X east, Y up, Z south, metres, double precision on the CPU. Floating origin snapped to 1024 m. Curvature is applied in vertex shaders.
- Aircraft model axes: X right, Y up, Z aft, origin at the nominal CG. Rigid-skinned: one part-matrix table, one material table, one draw per group.
- Simulation: fixed 120 Hz; everything outside `src/sim` reads a flat snapshot (`src/sim/snapshot.ts`), which is also the replay format.
- Flight control laws: original dynamic-inversion design; aerodynamic data are engineering estimates calibrated to public performance.
- All surfaces are evaluated by shaders from small data maps; there are no colour textures, so nothing repeats visibly and nothing needs transcoding.
- All sound is synthesised in one AudioWorklet.
- Shading runs once per pixel with 4x MSAA on edges; no temporal anti-aliasing of the whole picture, which would smear HUD-speed motion. Clouds have their own temporal resolve.

## Verified results (automated, in Node or a headless browser with a software GPU)
- Military power at 12,200 m: Mach 1.80. Afterburner: Mach 2.23 at 15,240 m. Sea level: Mach 1.05 dry, 1.26 with afterburner.
- Afterburner take-off at full fuel: about 300 m ground roll, lift-off near 150 KCAS. Peak 9.3 g with full command.
- 24 random flights without NaN; sustained flight beyond 60 degrees angle of attack with recovery.
- One physics step: 0.05 ms in Node on this machine.
- Production bundle served below `/F-22/` and driven with real touch events: starts, flies, pauses, no errors.
- No physical device has been used. Frame rates on the phone are unknown until the device test (Settings, Graphics) is run there.

## Known issues
- See the list at the end of docs/REQUIREMENTS.md sections marked `[~]`.
