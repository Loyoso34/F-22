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

### Keeping the CPU side cheap

A phone at 60 frames per second has 16.7 ms for everything, so the drawing code avoids work that three.js repeats per draw or per pass:

- **One walk, many views** (`src/render/graph.ts`). The scene is walked once per frame into a flat list with world matrices and bounding spheres. The main view, the mirror and the four shadow maps only test that list. Solid things are drawn front to back.
- **Shared parameters** (`uniform` in `src/render/tsl.ts`). Shader parameters belong to the render pass, not to the object, and are uploaded once per pass.
- **Still objects** (`rawMaterial(..., { still: true })`). Buildings, roads, runways, tree cards and lamps are not examined again until their matrix or a texture changes. Never set it on anything whose vertex data changes.
- **One submission** (`Submission` in `src/render/gpu.ts`). The command buffers of a frame are collected and sent together. *Rule:* code that draws again in the same frame with the same buffers but other contents, or that resizes or disposes a texture used by waiting passes, has to call `engine.send()` first.
- **Streaming in and out.** What the camera leaves behind goes through `discard` in `src/render/gpu.ts`. three.js keeps a record for every mesh in every view and lets go of it when the mesh says so, not when its geometry is disposed of. *Rules:* (1) Streamed geometries never share a buffer. three.js destroys the buffers with the first geometry that goes, and WebGPU then refuses every frame that still draws with them. WebGL does not mind, so endurance tests have to run with both. (2) Whatever streams registers a specimen with `engine.keep(...)`. The shaders go with the last record of their kind and would have to be built again in flight.
- **Every shader before the first picture.** `Session.warmup` has the pipelines of all objects built for every view, and those of all full-screen passes, while the loading screen is up; its bar moves on after each one. A `Pass` that is given its target takes part by itself. What is built ahead has to be exactly what is drawn: `Pass` brings its own vertex shader because `QuadMesh.render` slips one in that the compiler does not see.
- **Memoryless multisampling.** The 4x MSAA picture is cleared, drawn and resolved in a single pass, so it never leaves tile memory. Targets are cleared with `draw(...)`, never with a separate `renderer.clear()`.

### Keeping the shaders cheap

Ground and sea fill most of the screen, so their shaders decide the frame time. Two things made up a third of their cost and are easy to bring back by accident:

- **Texture reads without effect.** Close-range detail, foam, caustics, strata, road markings, parked cars and street lamps are only read where they can be seen (`If` with explicit gradients in `src/world/terrain.ts`, `src/world/ocean.ts`, `src/city/ground.ts`). Take derivatives before the branch and pass them with `.grad`.
- **Anisotropic filtering.** Noise and wave slopes use 4 samples. 8 are reserved for paving and paint (`noises.sharp`), where they show.

`tools/dev/passes.mjs` gives the cost of every pass in the software renderer, which is good enough to compare two versions of a shader.

The multisampled picture is resolved with weights by brightness: every opaque material returns `toned(colour)`, which stores colour and weight, and the post pass divides by the weight again. Without this, edges against the sun or a lamp would alias however many samples there are.

The snapshot (`src/sim/snapshot.ts`) is a flat list of numbers. Everything outside `src/sim` reads only that, and the replay is a recording of it. Input goes the other way through one `PilotInput` object. Nothing moves the aircraft except forces and moments.

## Flight model

- `aero.ts` coefficients, `engine.ts` two engines, `gear.ts` struts and tyres, `systems.ts` electrics and hydraulics, `fcs.ts` control laws, `wind.ts` wind layers and turbulence, `isa.ts` atmosphere, `aircraft.ts` integration.
- With the landing gear out the control laws hold the angle of attack below 21 degrees (`F22.alphaGear`, an estimate), so that a hard pull on final approach does not end in the high-alpha region close to the ground.
- State is kept in double precision; attitude is a quaternion. Steps of 1/120 s; position and attitude advance with the mean of the old and new velocity and rates. The result does not depend on the frame rate, which `src/sim/selfcheck.ts` proves on the device itself.

## World

- One deterministic function, `WorldShape.at(x, z)`, gives the height of the ground anywhere. Workers use it to build terrain tiles, physics uses it for contact, cameras for clearance. Ground that can be seen is ground that can be hit.
- Terrain and sea are a quadtree of patches (512 m to 524 km) with geomorphing. Tiles hold heights, normals and material data and are generated on demand; nothing is downloaded while flying.
- **Joints between levels.** Which level a patch gets and how far its vertices have moved towards the next one follow from the same distance measure, so both sides of a joint always agree. `tests/patches.test.ts` looks for gaps along every joint in the steepest parts of the world; skirts cover what is left between smooth and rugged neighbours. The sea needs more than that: on land the extra vertices of a finer patch lie on straight lines, but waves bend in between. A quarter patch that already belongs to the next level therefore collapses onto the grid of that level, and both sides of a joint sample equally smooth waves (`patchVertex(..., true)`, second test).
- Buildings, trees and roads are generated per cell in workers at several levels of detail. Traffic and boats follow the same road and sea-lane geometry.
- **Rules shared by processor and shader.** Streets, lots, houses and parked cars are not stored but follow from a block map (`public/assets/world/blocks.rdt`) and a few rules. The ground shader paints them (`src/city/ground.ts`), the generators build them (`src/city/chunk.ts`, `parking.ts`), so a painted car turns into a modelled one where it stands. Both sides use the same integer hash, because floating-point hashes differ between processors. Change such a rule in both places; `tests/parking.test.ts` compares them.
- **Keeping things apart.** A lot whose building would reach over a main road is given up (`Out.onRoad` in `src/city/chunk.ts`), trees know the footprints of the buildings on their block, and woods leave the roadsides free. `tests/placement.test.ts` checks all of it.
- **Free approaches.** `obstacleLimit` in `src/world/design.ts` gives the highest altitude allowed in front of a runway: nothing in the clear zone, then a surface rising 1 in 50. The generator of the block map (`tools/world/blocks.ts`) and the planting of trees obey it.
- **Where the city may be.** `METRO` and `mayBeBuilt` in `src/city/lattice.ts` are the only place that says how far the street grids reach. Painting, streaming and lookup all use it; a second copy of these numbers once kept a whole suburb from being drawn.
- **Houses far away.** Modelled houses end at 2.3 km. Beyond that the ground shader draws them as they project onto the ground from the current viewpoint: the roof moved away from the viewer by the height of the eaves, the two visible walls in the gap, each with its own share of sunlight, crowns in front. Without the walls the suburbs would end in a visible ring when the sun is low.
- **Vehicles** close to the camera are modelled with open wheel arches, glass and lamps (`src/city/cars.ts`); further away they turn into lighter shapes and finally into paint on the ground.
- **Start of a flight.** `Session.ready` is complete when the terrain around the start point, the shadows of the mountains, buildings, roads and trees have arrived. The loading screen names the part it is waiting for (`Session.stage`) and gives way after 25 seconds in any case, so that a failed job can never block a flight.
- **Airfields** (`src/airfield`): `build.ts` puts a field together from `lighting.ts`, `markings.ts` and one file per place (`airbase.ts` with `support.ts` for quarters, fuel farm and car parks, `airport.ts`, `drylake.ts`); `hangars.ts` and `kit.ts` hold the shared buildings and pieces. Paved ground needs no mesh, it follows from the outlines in `src/world/design.ts`. The fields are built in three versions, near, middle and far; the middle and far ones drop every part too small to see from there (`coarse` in `src/city/mesh.ts`), and parked airliners change to a shape of about 80 triangles. The terrain below pavement is drawn 0.25 m lower so that the two never compete for a pixel; physics keeps the exact height.
- **Heights in meshes.** Vertex positions are 16-bit numbers in steps of 1/64 m, which reach 512 m. Cells on higher ground store heights relative to `MeshBuf.base`; whoever places such a mesh has to add it again.
- **Pavement up close** (`src/airfield/surface.ts`): grooves across the runway, grain, worn paint, joints, repaired cracks, rubber. The grain is a noise tile whose size grows with the distance in steps of two and is blended between steps, so it is sharp under the wheels and never shows a repeat.
- **Signs** take their lettering from one distance-field map with 64 names (`tools/city/signs.py`).
- **Culling**: view frustum, earth curvature and terrain occlusion. For the last one a worker sweeps 160 sight lines around the camera; what lies behind the skyline is not drawn (`src/world/horizon.ts`).
- **Rivers and lakes.** `tools/world/rivers.py` traces the rivers through the drainage network of the terrain: every course has a source, joins its main river at that river's level and ends in the sea, in a lake or over the rim of the canyon. `tools/world/meander.ts` then lets them wind wherever the ground is level: first the whole valley in bends of several kilometres, then the river in loops about eleven times as long as it is wide. Bridges, towns, airfields, lakes and junctions keep their places. A point stores position, width and level; `riverLevel` in `src/world/shape.ts` runs a monotone curve through the levels, so that no surface has a kink, and banks and levees hold the water wherever the terrain would let it out. Inland water is part of the terrain mesh, only the sea has its own patches. Foam on rapids and falls follows the slope of the water surface.
- **Woods** have three forms: modelled trees up to 135 m, pictures of the same trees up to 2600 m, and beyond that the ground itself, shaded with single crowns, groups and stands. The pattern changes its scale with the ground one pixel covers, so it never shrinks to a visible repeat.
- **Dry lake.** `WorldShape.clay` gives the distance from the shore of the lake bed at Mirage Flats, from the outline `PLAYA` and noise. Height, colour, plants, the ground under the wheels and the shader all ask it, directly or through the material value `CLAY` in the tiles. The clay cracks into plates (`mosaic` in `src/world/terrain.ts`, a cell pattern whose lots come from the noise texture) and into long fissures forty metres apart.
- **Floating origin**: the scene origin snaps to 1024 m near the camera; shaders get positions modulo 4096 m, so detail stays sharp anywhere on the map. Two rules follow, and `tools/dev/wrap.mjs` checks both by comparing pictures. A pattern anchored to the world has to fit into 4096 m a whole number of times (`repeats` for noise, `lattice` for grids that draw lots, in `src/render/space.ts`), or it jumps when positions start again. And the origin moves in mid-flight about every kilometre, without a cut: whatever is not drawn anew in every frame, such as the far shadow maps, has to move with it in that very frame (`onOrigin`, `ShadowMap.shift`).
- There are no colour textures. Surfaces are computed from small data maps and noise, which is why nothing repeats visibly and why KTX2/Basis has nothing to compress.

## Light

Physical units with pre-exposure: sun, sky, moon, lamps and displays share one scale from noon to starlight. Every material ends with the same two calls: light with shadows from cascades, terrain, clouds and buildings, then aerial perspective including the clouds in front.

- **Shadows.** One map for the aircraft and three cascades (55, 330 and 2400 m). A lookup steps off the surface by the size of a shadow pixel and the slant of the light, which avoids both self-shadow stripes and detached shadows. The boxes of the cascades stand on the ground below the camera, wherever that is; the outer two are drawn every second and fourth frame only and follow the origin in between. Roads that lie on the ground cast none.
- **Clouds** are described by the distance to their surface in metres. The same function runs in the shader and on the processor (`cpu` in `src/weather/clouds.ts`), where it drives turbulence, humidity and the light on the aircraft. At the start of a flight the field is shifted so that the view shows as much cloud as the weather promises. Rays cross clear air in strides and walk into cloud with short steps. A small map tells how far around every place there is certainly no cloud at the present cover (`reachMap`), so strides never jump over small clouds; the mean error of the transmittance is about 1 % against a reference with 8 m steps, also from inside the layer.
- **Light in clouds.** Droplets scatter light and absorb next to none of it. So the shares of light from above and from below add up to one at every point, and the sun reaches the far side of a cloud only after dozens of turns. `march` adds light that keeps its direction, light turned a few times, and diffuse light, which depends on the slope of the surface over 22 to 280 m, on the size of the cloud and on the depth towards the sun. Its figures are fitted to a reference that follows light from droplet to droplet through a cloud of the same shape. `tools/dev/cloudlight.ts` prints both side by side; seen from its six sides, a cloud differs by a factor of 1.2 on average. The formula stands in both files and has to be changed in both.
- **Cloud heights count from the country, not from the sea.** `Country` in `src/world/country.ts` knows the mean height of the land ten kilometres around, `Environment.sky` is the weather of this hour lifted by it, with drier air over the desert. Whoever asks how high a cloud is, or how humid or rainy it is somewhere, uses `sky`; `now` holds the plain figures of the weather type. The desert plateau lies as high as the base of ordinary cumulus.
- **Cloud shadows** come from two maps in the two channels of one texture. Red holds the whole cloud field, which repeats every 131 km, at 64 m per point; green holds the 16 km around the camera at 8 m. The fine one is laid out so that a place always falls on the same point: when the camera moves on, only the strip that comes into view is new. One of 64 tiles is drawn per frame, and the oldest tile decides how far out the fine map may be used (`nearR`). Every point follows its ray towards the sun with the same distance function as the picture of the clouds. How deep the ray dives gives a half-shadow as wide as the sun's disc makes it, 9 m for every kilometre of the way.
- **Closed decks.** The shadow maps only cover the clouds within 60 to 160 km. Under an overcast sky a low sun would still shine in from the side, so `under` in `src/render/atmosphere/sky.ts` takes direct light away below the deck, from haze, clouds and ground alike, and the light that filters through replaces it.
- **Clouds against mountains.** The distance stored for a cloud pixel is weighted by opacity and carries a depth range, so ground sinks into cloud softly instead of being cut off along an edge.
- **Two surroundings of light.** Sky light is worked out for the camera and for the country below it (`src/render/skylight.ts`). From 12 km up the sky is four to nine times darker than from the beach; with one value for both, every shadow on the ground would turn black in a climb. Materials of the country use `skyOn`, `envOn` and `floor` with their own height above the sea, which also covers mountains; the aircraft, its effects and the clouds use `skyDiffuse`, `env` and `ground`. Haze between camera and ground lights the aircraft from below. What the ground throws back depends on where one is: `Country` averages its colour over some ten kilometres along with its height. So canyon walls glow in each other's light, clouds over the dry lake have pale undersides and those over the open sea dark ones. `src/app/bounce.ts` adds what lies directly under the aircraft.
- **Shade.** Skylight is integrated over the hemisphere and corrected to the colour measured for a clear sky (about 12 000 K; three wavelengths alone come out far too blue). Streets between towers see only part of that sky; the rest is light from the facades (`light.wall`). The share per district is estimated in `src/city/paint.ts` and travels in the ambient channel of the terrain tiles.
- **Cuts.** After a change of camera, at the start of a flight and after a jump within the recording, `cut()` of the engine marks the next frames as `fresh`: exposure, sky light, shadows, the water level of the mirror and the sunlight on the aircraft take their new values at once instead of fading over from the scene before. The game cuts once more when everything around the start has arrived, because only then the shadows of the mountains are known.
- **Motion blur** follows from the movement of the camera during 1/120 s and the distance of every pixel: runway and sea streak past, clouds and horizon stay sharp. The aircraft and its flame are excluded with a mask drawn into the small distortion picture (`Plumes.distort`). It is off in the cockpit.
- **What the pilot sees.** `src/sim/strain.ts` follows how long and how hard the pilot is pressed into the seat. In the cockpit the picture first loses its colour, then its edges, and the HUD fades with it because it is seen through the same eyes (`src/camera/vision.ts`).
- **Condensation.** Contrails follow the Schmidt-Appleman criterion, take a moment to form behind the nozzles and exist from the first second of a flight that begins at altitude. Looking along one, its billows overlap and cancel out, so the shader fades them there. The vapour above the wing is a stack of layers that thins out towards the tail fins, where each layer would otherwise end in a visible line.
- **Leaves** scatter light towards the sun more than away from it. Seen down-sun, crowns lose their inner shadows and glow; the trees and the painted woods share this behaviour.
- **Shade between crowns.** At low sun a wood is mostly in its own shade, and only the finer shadow maps can show that. Everywhere else each tree works it out from its surroundings: when a cell is planted, every tree stores how much of its neighbours' crowns stands above its own middle (`crowding` in `src/nature/place.ts`), and the shader turns that and the height of the sun into the share of the crown that is lit (`between` in `src/nature/forest.ts`). The formula is fitted to rays cast through planted cells at six heights of the sun. Every crown gets its own shadow line, so a wood keeps its texture of lit and dark crowns up to the painted distance.
- **Reflections on water** come from a planar mirror at a third of the resolution. Waves smear it: a second small picture holds, for every place, the average over the stretch the waves spread it, so the shader needs few samples. Rays that would point below the horizon are folded upwards, as the next wave would send them, and the mirrored picture is softened as far as the samples lie apart. Without both, a low coast on the horizon would turn into dark bars.
- **Whitecaps** (`src/world/waves.ts`). Crests break where waves of all lengths together squeeze the water most, so short breakers ride on the back of long ones and come in groups. A point remembers its last squeeze for a second or two, which leaves foam behind the crest. The limit follows from the wind: a formula fitted to a simulation of the same spectrum turns the share of white water measured at sea into a squeeze. Whitecaps too small to see still brighten the distant water.

## Adaptation

`src/perf/governor.ts` watches frame time and moves through seven levels: internal resolution, cloud ray steps, how often the wide shadow maps and the water mirror are redrawn, and view distances of buildings, traffic, boats and trees. Aircraft geometry, cockpit, physics and nearby ground are never reduced.

Where the browser shows 30 pictures a second however little there is to do (low-power mode), or where even the lowest level needs two refreshes, 1/30 s becomes the target and the levels are chosen for that. `tests/governor.test.ts` runs the governor against a simple model of a phone.

## Life cycle

The simulation pauses and the sound stops when the page is hidden or the phone is turned upright. If the system discards the page or the GPU is lost, the flight is restored from `sessionStorage` where it was left.

**WebGPU on probation** (`src/app/gpuwatch.ts`). WebGPU is asked first and WebGL 2 draws the same picture from the same shader graphs. That a browser offers WebGPU does not mean that everything works, so the game loads itself again with WebGL 2 when a shader is refused, when the first pictures are empty (`engine.lit()` reads one back), when loading gets no answer for a minute, when commands are refused again and again or drawing throws in flight, or when the GPU is lost twice in the foreground within 90 seconds. A flight goes on where it was. The verdict holds for this version of the browser and this build of the game, then WebGPU gets another chance. The player can choose the interface in the settings, and the device test reports which one is in use and why. `tools/dev/fallback.mjs` breaks WebGPU in each of these ways.

**Safari's shader compiler.** Chrome and Safari translate WGSL with different compilers, and only Safari's enforces the limits of the specification, for example 8192 bytes of variables per shader. `tools/dev/wgsl.mjs` collects every module the running game builds, measures it against those limits and hands it to `wgslc`, the command line version of WebKit's compiler, which also translates it for Metal. To build it, take the sources of WebKit (Ubuntu has them as the source package `webkit2gtk`), set `ENABLE_WEBGPU` to `ON` in `Source/cmake/OptionsJSCOnly.cmake`, configure with `cmake -G Ninja -DPORT=JSCOnly -DCMAKE_BUILD_TYPE=Release` and run `ninja wgslc`. That needs clang, Ruby and the ICU headers and takes a few minutes.

## Aircraft model

`tools/aircraft` builds everything from measured outlines: airframe, gear, cockpit, pilot. Surfaces are single-sided, so a face that points the wrong way is a hole. `orient.py` lets every patch vote from many viewpoints which side can be seen and turns it if necessary; `tests/airframe.test.ts` then shoots rays from the pilot's eye and from outside and fails when one of them meets the back of a face or gets out through the skin.

Openings (cockpit, gear bays) are cut out of finished skin. The pieces and the doors take their normals from the skin before the cut, otherwise every cut would show as a step in the reflections. Where a skin ends in a rounded hinge, wide faces decide the normals (`by_area`), or light would seem to creep around the edge. Ambient occlusion leaves out the canopy, which can be open; skin that runs on inside another body takes the value of its visible neighbours (`unbury`).

**Hinge gaps.** The control surfaces are separate bodies with rounded noses in coves, 7 mm away from the fixed skin. Geometry thinner than a pixel breaks up into crawling dots, so `AircraftVisual.seal` closes the gaps between 300 and 150 pixels per metre: the edges of the fixed skin are small parts of their own (`gap_*`) that slide 5 mm over the control surface, and a painted line, which can be filtered, takes over. The noses and coves are then left out and flat walls (`webs`) stand in for them; the coarser models only have the walls. Inside a gap no direct light is computed, because it is narrower than the shadow map can tell.

Panel lines come from a map of distances to the nearest line; the band of filler in the mask tells whether it is a seam, a gap or a hinge, and so how wide it is. Close up the shader rebuilds the line from the four texels around a pixel (`trace` in `visual.ts`), because filtered unsigned distances turn hairlines into dashes. The exhaust shimmer is a small picture of offsets; the same picture marks where the airframe stands in front of the jet, so its edges stay straight.

Lamps in the cockpit are parts of their own (`ac.setLamp`). The status panel on the right is driven by `src/hud/status.ts` from the same system states that the displays show.

## Assets

| Asset | Made by |
|---|---|
| `public/assets/aircraft` | `tools/aircraft/build.sh` (Python geometry, packed as meshopt GLB) |
| `public/assets/world` | `tools/world/*.py` and `*.ts` |
| `public/assets/ui` | `tools/ui`: HUD font, icon and title picture. The last two are path-traced in Blender from the simulator's own model and scene. The preview pictures of the flights are taken in the simulator: scenes in `previews.json`, sizes in `previews.py`. `tools/city/signs.py`: lettering of the signs |

`.rdt` is a small container for raw data maps with gradient prediction and deflate, read by `src/core/rdt.ts`.
