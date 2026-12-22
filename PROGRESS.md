# PROJECT RAPTOR - progress log

Living document: what works, what is left, decisions, measurements, known issues. Update it with every milestone.

## Status by phase
| # | Phase | State |
|---|---|---|
| 1 | Repository, toolchain, architecture | done (CI/Pages workflow pending) |
| 3 | F-22A model | asset pipeline done, in-engine QA pending |
| 4-5 | 6DOF physics, FCS, engines, gear | done, 30 automated tests |
| 2 | Rendering pipeline | in progress |
| 7-9 | World, metropolis, airbase, airport | pending |
| 10-20 | Animations, cockpit/HUD, touch, weather, FX, audio, cameras, menus, optimisation, QA, delivery | pending |

## Technical decisions
- Three.js `WebGPURenderer` + TSL; WebGL2 fallback compiled from the same node graphs. No external runtime dependencies beyond three, meshoptimizer decoder and fonts.
- World axes: X east, Y up, Z south, metres, double precision on the CPU. Floating origin snapped to 1024 m. Curvature is applied in vertex shaders.
- Aircraft model axes: X right, Y up, Z aft, origin at the nominal CG. Rigid-skinned: one part-matrix table, one material table, one draw per group.
- Simulation: fixed 120 Hz, everything outside `src/sim` reads a flat snapshot (`src/sim/snapshot.ts`), which is also the replay format.
- Flight control laws: original dynamic-inversion design; aerodynamic data are engineering estimates calibrated to public performance (see docs/SOURCES.md).

## Verified results (automated, Node)
- Military-power top speed at 12,200 m: Mach 1.80. Afterburner: Mach 2.16 at 12,200 m, 2.23 at 15,240 m. Sea level: Mach 1.05 dry, 1.26 afterburner.
- Best climb rate from low level: 302 m/s. Load factor limited to 9.3 g peak with full command.
- Afterburner takeoff at full fuel: about 300 m ground roll, lift-off near 150 KCAS.

## Known issues
- None recorded yet for the simulation core.
