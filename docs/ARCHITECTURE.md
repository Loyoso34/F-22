# Architecture

TypeScript, Vite and Three.js (`WebGPURenderer` with TSL node materials). The only runtime dependencies are three.js, the meshoptimizer decoder and three fonts.

## Modules

| Folder | Job |
|---|---|
| `src/app` | Start-up, game states, presets, settings, texts, the `Session` that ties everything together |
| `src/sim` | Flight model. No rendering, no browser APIs; runs in Node for the tests |
| `src/aircraft`, `src/hud`, `src/input/cockpit.ts` | F-22 model and its animation, displays, HUD, tappable switches |
| `src/world`, `src/city`, `src/airfield`, `src/nature` | Ground, sea, roads, buildings, airfields, vegetation |
| `src/weather`, `src/render`, `src/fx` | Clouds and weather, light and picture, exhaust, vapour, smoke, rain |
| `src/audio` | Synthesiser in an AudioWorklet and the director that drives it |
| `src/camera`, `src/input`, `src/ui` | Cameras and replay, touch, menus |
| `src/perf` | Quality governor, overlay, device test |
| `src/workers` | Entry point of the world worker |
| `tools` | Python and Node programs that generate every asset; not shipped |

## Frame

1. `Simulator.advance(dt)` runs as many 1/120 s steps as are due and interpolates the snapshot for display.
2. `Session.frame` updates environment, camera, followers (sound, cockpit, effects) and world streaming.
3. `RenderEngine.render`: sky tables, environment light, mirror for calm water and wet ramps, ocean FFT, clouds, shadows, opaque scene in HDR with 4x MSAA, transparents, exposure, bloom, tone curve, scaling to native resolution, HUD at native resolution.

The snapshot (`src/sim/snapshot.ts`) is a flat list of numbers. Everything outside `src/sim` reads only that, and the replay is a recording of it. Input goes the other way through one `PilotInput` object. Nothing moves the aircraft except forces and moments.

## Flight model

- `aero.ts` coefficients, `engine.ts` two engines, `gear.ts` struts and tyres, `systems.ts` electrics and hydraulics, `fcs.ts` control laws, `wind.ts` wind layers and turbulence, `isa.ts` atmosphere, `aircraft.ts` integration.
- State is kept in double precision; attitude is a quaternion. Steps of 1/120 s; position and attitude advance with the mean of the old and new velocity and rates. The result does not depend on the frame rate, which `src/sim/selfcheck.ts` proves on the device itself.

## World

- One deterministic function, `WorldShape.at(x, z)`, gives the height of the ground anywhere. Workers use it to build terrain tiles, physics uses it for contact, cameras for clearance. Ground that can be seen is ground that can be hit.
- Terrain and sea are a quadtree of patches (512 m to 524 km) with geomorphing. Tiles hold heights, normals and material data and are generated on demand; nothing is downloaded while flying.
- Buildings, trees and roads are generated per cell in workers at several levels of detail. Traffic and boats follow the same road and sea-lane geometry.
- **Culling**: view frustum, earth curvature and terrain occlusion. For the last one a worker sweeps 160 sight lines around the camera; what lies behind the skyline is not drawn (`src/world/horizon.ts`).
- **Floating origin**: the scene origin snaps to 1024 m near the camera; shaders get positions modulo 4096 m, so detail stays sharp anywhere on the map.
- There are no colour textures. Surfaces are computed from small data maps and noise, which is why nothing repeats visibly and why KTX2/Basis has nothing to compress.

## Light

Physical units with pre-exposure: sun, sky, moon, lamps and displays share one scale from noon to starlight. Every material ends with the same two calls: light with shadows from cascades, terrain, clouds and buildings, then aerial perspective including the clouds in front.

## Adaptation

`src/perf/governor.ts` watches frame time and moves through seven levels: internal resolution, cloud ray steps, how often the wide shadow maps and the water mirror are redrawn, and view distances of buildings, traffic, boats and trees. Aircraft geometry, cockpit, physics and nearby ground are never reduced.

## Life cycle

The simulation pauses and the sound stops when the page is hidden or the phone is turned upright. If the system discards the page or the GPU is lost, the flight is restored from `sessionStorage` where it was left.

## Assets

| Asset | Made by |
|---|---|
| `public/assets/aircraft` | `tools/aircraft/build.sh` (Python geometry, packed as meshopt GLB) |
| `public/assets/world` | `tools/world/*.py` and `*.ts` |
| `public/assets/ui` | `tools/ui`: HUD font, icon and title picture. The last two are path-traced in Blender from the simulator's own model and scene |

`.rdt` is a small container for raw data maps with gradient prediction and deflate, read by `src/core/rdt.ts`.
