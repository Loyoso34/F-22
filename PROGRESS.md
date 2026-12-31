# PROJECT RAPTOR - progress log

Living document: what works, what is left, decisions, measurements, known issues, next steps. The checklist per requirement is in docs/REQUIREMENTS.md, the structure of the code in docs/ARCHITECTURE.md.

## Status by phase
| # | Phase | State |
|---|---|---|
| 1-2 | Toolchain, rendering pipeline | done |
| 3, 10 | F-22A model and animation | done; four airframe levels, stitched mesh, rebuilt intakes and gear doors |
| 4-6 | Flight physics, control laws, engines, gear, playable from cold start to landing | done, tested |
| 7-9 | Terrain, ocean, streaming, city, air base, airport | done; see known issues for small visual flaws |
| 11-12 | Cockpit, displays, HUD, touch controls | done |
| 13-14 | Atmosphere, clouds, weather, effects | done |
| 15-16 | Sound, cameras, replay | done; sound has been measured, not judged by ear |
| 17 | Loading screen, menu, settings, 15 flights, two languages | done |
| 18 | Optimisation | script time, passes and memory traffic reduced and measured on a desktop CPU; GPU time on the phone unknown |
| 19 | QA | automated tests and scripted runs pass; phone test open |
| 20 | Documentation, final production check | done |

## Technical decisions
- Three.js `WebGPURenderer` + TSL; WebGL2 fallback compiled from the same node graphs. No runtime dependencies beyond three, the meshoptimizer decoder and fonts.
- World axes: X east, Y up, Z south, metres, double precision on the CPU. Floating origin snapped to 1024 m. Curvature is applied in vertex shaders.
- Aircraft model axes: X right, Y up, Z aft, origin at the nominal CG. Rigid-skinned: one part-matrix table, one material table, one draw per group.
- Simulation: fixed 120 Hz; everything outside `src/sim` reads a flat snapshot (`src/sim/snapshot.ts`), which is also the replay format.
- Flight control laws: original dynamic-inversion design; aerodynamic data are engineering estimates calibrated to public performance.
- All surfaces are evaluated by shaders from small data maps; there are no colour textures, so nothing repeats visibly and nothing needs transcoding. KTX2 was evaluated and dropped for that reason.
- All sound is synthesised in one AudioWorklet.
- Shading runs once per pixel with 4x MSAA on edges, resolved with brightness weights so that sunlit edges stay smooth. No temporal anti-aliasing of the whole picture, which would smear motion at flying speed. Clouds have their own temporal resolve.
- Terrain patches: level choice and vertex morphing use one common distance, which rules out gaps between levels by construction.
- Whatever exists both as painted ground and as an object (streets, lots, car parks, parked cars, vacant plots) follows one rule set that the ground shader and the TypeScript generators share, so that both always agree.
- Buildings, trees and villas are placed after the main roads and give way to them; building meshes in the mountains store heights relative to a base height.
- The height of clouds counts from the country around, not from the sea; the desert plateau lies as high as the base of ordinary cumulus.
- Sky light is worked out twice, for the camera and for the country below it. With one value for both, shadows on the ground turned black in a climb, because the sky above an aircraft at 12 km is four to nine times darker than the one above the beach.
- Light in clouds is a formula fitted to a reference that follows light from droplet to droplet (`tools/dev/cloudlight.ts`), after the first version, tuned by eye, had turned the shaded sides brown in the evening.
- What the ground throws back depends on the country within some ten kilometres. With one colour for the whole world, canyon walls were grey in the shade and clouds over the desert had blue undersides.
- Cloud shadows come from two maps, 64 m per point for the whole field and 8 m for the 16 km around the camera, with a half-shadow as wide as the disc of the sun makes it.
- Every pattern anchored to the world fits into the 4096 m after which shader positions start again, and everything that is not drawn anew in each frame follows the floating origin (see "World" in docs/ARCHITECTURE.md).
- The planar mirror follows the nearest water level (sea, river, lake, wet airfield).
- Rivers are part of the terrain mesh; the ocean has its own patches at sea level. The river network is traced from the terrain, so its levels fit together at every junction, lake and mouth. A second step (`tools/world/meander.ts`) lets the rivers wind over level ground.
- Rain leaves a wet film with shallow puddles in hollows of the paving instead of a uniformly glossy ground.
- The waterline is where the terrain mesh meets sea level, not where the height function does: the sea follows the mesh, so sand, foam and shallows sit on the same line at every level of detail.
- Whatever is visible from afar was compared with itself: twelve places photographed from 0.5 to 22 km with a matching telephoto lens, and the city at 40 and at 6 degrees. Airfields, bridge decks, street grids of towns and street lamps that ended somewhere on the way go on to the horizon since then.
- Swell, breakers and foam depend on how open a shore is to the ocean, and so does the width of its beach: a few metres of sand in a lagoon, over a hundred on the open coast.
- Skylight is corrected to measured colour temperatures, and streets between towers receive part of their light from the facades.
- Fabric, metal and paint in the cockpit are single-sided surfaces; their orientation is decided by a visibility vote in the generator and checked by ray tests.
- Three.js refreshes every object with a custom material on every draw. Own culling, shared parameter buffers and a "still object" mode avoid that; see "Keeping the CPU side cheap" in docs/ARCHITECTURE.md.
- Streamed pieces of city, roads and forest own all their buffers and are given back through `discard`; a hidden specimen of every kind keeps its shaders loaded. Shared buffers were destroyed with the first piece that went, which WebGPU answers by refusing the whole frame.
- WebGPU is on probation: when it refuses shaders or commands, draws nothing or does not answer, the page loads itself again with WebGL 2 and goes on where it was (`src/app/gpuwatch.ts`).
- Every flight starts with the free camera; the choice of the player only lasts for the flight.
- The picture of the clouds is built up over several frames from rays that pass through other places each time, at twice the resolution of the rays, and follows the clouds with the wind. The cloud within the first 30 m is looked at by itself, because the few distances kept for a ray cannot tell how much of it veils the aircraft.
- Details of buildings come and go piece by piece, in the order of their size, by drawing more or less of one sorted index list: no second mesh fades in, nothing has to be sent, and what is too small for a picture (shadow map, mirror, far city) stays out of it. The longer distances are paid for with that.
- Drawing from notes: what three.js works out before a draw (shader, buffers, parameters) hardly ever changes, so it is written down at the first draw and the same commands are given again from the notes (`src/render/notes.ts`).
- Graphics memory is a budget, not a cache: vertices of 16 bytes, one copy, pieces out of use go after ten seconds or earlier when room is short, and no picture is begun while two are unfinished ("Memory and the queue" in docs/ARCHITECTURE.md).
- Exhaust and condensation are volumes worked out from the state of engine and air, not sprites: shock cells follow the pressure at the flat nozzle, cloud stands where the suction is stronger than the moist air can bear.
- The title picture is path traced from the simulator's own aircraft, hangar and sky, so that it can dissolve into the live menu at the same viewpoint.

## Verified results (automated, in Node or a headless browser with a software GPU)
Flight
- Military power at 12,200 m: Mach 1.80. Afterburner: Mach 2.23 at 15,240 m. Sea level: Mach 1.05 dry, 1.26 with afterburner.
- Afterburner take-off at full fuel: about 300 m ground roll, lift-off near 150 KCAS. Peak 9.3 g with full command, roll rate 246 degrees per second at Mach 0.85.
- 24 random flights without NaN; sustained flight beyond 60 degrees angle of attack with recovery.
- A whole mission is flown by a scripted pilot in the real world data: cold start, taxi, take-off, circuit, landing, stop (`tests/mission.test.ts`).
- The landing gear survives a sink rate of 3.05 m/s at every fuel load and collapses between 4.2 and 4.7 m/s.
- One physics step: 0.05 ms in Node on the build machine.

World
- 280 tests in 43 files. Among them: no tree in a street, building or parked car, no building in a main road, no road under the ground, terrain and sea joints without gaps, traffic that never collides at signals, houses that keep their walls and roofs at every degree of detail, approach path lights on the correct side with the correct angles, harbours a boat can leave, golf holes that do not cross, courses and anchorages with enough water under every keel, towns, airfields and road lamps that are complete at every distance, colours that are valid in all 10,816 cells of the city.
- A detector looks at every generated building, vehicle, ship and road section from all sides for holes and flipped triangles (`tools/dev/holes.ts`).
- River network: 122 courses, 3,458 km, 22,986 points. No course ends in nothing, no level rises downstream, none crosses itself, no open edge around the three lakes (about 50,000 points each). When the rivers were given their bends, all 70 junctions stayed as they were, and roads cross water in 78 places instead of 77.
- Dry lake at Mirage Flats: level to 0.1 m at 1,500 random places, no plant on it, both runways and the compass rose on clay; from 128 kt the aircraft brakes to a stop on it without damage, with a longer roll than on concrete (`tests/drylake.test.ts`).

Application
- Production bundle served below `/F-22/`: the life-cycle test, the showcase flight and the reduced adapter all pass on the bundle itself, not only on the development server.
- A fresh clone goes through the steps of the workflow (`npm ci`, tests, build, check) and gives the same bundle.
- A copy with the data maps as text (`tools/text-host.mjs`) runs in the sandboxed viewer of claude.ai: loads, menu, flight. Tilt and the screen lock are not permitted there.
- A flight starts only when terrain, mountain shadows, city, roads and trees around the start point are there, after 25 s at the latest; the screen shown meanwhile names what it is waiting for.
- The showcase flight of the brief is flown in one piece by a scripted pilot that moves only the player's controls (`tools/dev/bench.mjs`): airborne after 536 m, shallows at 390 kt, past the suspension bridge at 68 m, islands, downtown, an 8.6 g pull into a vertical climb through cloud, Mach 1.37 at 10,480 m; no errors. It was repeated on the final bundle with the same result.
- Life cycle and input (`tools/dev/life.mjs`, real touch events): all 29 cockpit controls react to a finger; turning the phone pauses and asks to turn it back; going to the background pauses, releases the stick, silences the sound and saves the flight; the flight comes back after the page was closed by the system and after the GPU was lost, with WebGPU (its process killed) and with WebGL2, a few metres from where it was; a reload by the player opens the menu.
- The device test runs through its eight scenes and shows its report. On the build machine this was done without drawing, so its numbers there mean nothing.
- Impact, loss screen, replay, scrubbing, restart, saved state and restored flight run in sequence without errors.
- On an adapter without 32-bit float filtering, which many phones lack, every shader compiles (`tools/dev/strict.mjs`). Before the fix Three.js left out a sampler there and nothing would have been drawn.
- WebKit's own shader compiler (`wgslc`, built from the sources of WebKitGTK 2.52.6) takes all 151 WGSL modules of the running game and translates them for Metal. The largest needs 5,464 of the 8,192 bytes of variables that Safari allows and Chrome does not check (`tools/dev/wgsl.mjs`).
- The game runs in WebKitGTK 2.52.6, which shares its engine with Safari: it loads, real pointer input starts it and moves the stick, the sound engine plays, nothing throws, and menu, cockpit, islands, city and night look as in Chromium. The layout of 17 screens in both languages has the same elements in the same places, apart from a few pixels of text width. This version of WebKit has no WebGPU, so it drew with WebGL2 (`tools/dev/webkit.py`).
- Endurance: three rounds through all 13 flights and the menu with WebGL2, with changing cameras, picture quality and replays, flying at up to Mach 1.8. From round 2 to round 3 script memory changes by 0.2 of 46 MB, GPU memory by 0.1 of 362 MB; shader programs stay at 121, textures at 84, page elements at 345; no errors (`tools/dev/soak.mjs`). One more round through all 13 flights on the final bundle: no error, script memory between 40 and 69 MB, GPU memory between 357 and 435 MB, depending on the scenery. With WebGPU, two rounds of a night flight and a landing on the final bundle: the second landing holds 0.7 of 53 MB more script memory and 1.0 of 455 MB more GPU memory than the first; no error, no shader built in flight.
- Simulation, streaming, effects and cameras take 0.7 to 1.3 ms per frame in the script engine of Safari (WebKitGTK) and 0.6 to 0.9 ms in that of Chromium on the build machine.
- WebGPU broken in six ways, from a refused shader to drawing that throws in flight: each time the game loads itself again with WebGL2, and a flight goes on within 160 m of where it was (`tools/dev/fallback.mjs`), which also puts the phone away for five minutes while the game is loading: WebGPU stays in use.
- Every shader is built behind the loading screen, whose bar moves on after each of them (96 programs with WebGL2, 113 pipelines with WebGPU). None followed in flight, in any of the 13 flights.
- WebGPU and WebGL2 draw the same pictures in six compared scenes.
- Nothing jumps while flying: eighteen views (desert, canyon, street, houses, suburbs from afar, woods, open sea, shallows, wet flight line, street in the rain, city and distant traffic at night, air base at dusk, airport, port, suspension bridge, marina, cumulus) stay the same picture, to 0.01 % of the pixels, when patterns start again after 4096 m, with the origin at another grid point, and in each of the first three frames after it has moved in mid-flight (`tools/dev/wrap.mjs`). The map of cloud shadows, renewed bit by bit in flight, does not differ in a single point from one drawn at once, as far out as it is used. Before this was looked for, the shadows of a suburb flickered on 15 % of the picture for a frame about once a kilometre. And reflections showed the clouds and their shadows a kilometre away for two or three frames each time: wet pavement and parked aircraft became up to 28 of 255 steps darker or brighter for a moment.

Drawing cost on the build machine up to the first release (desktop CPU, software GPU, 480 x 220, quality level 4; not a phone). For what came later see "Exhaust, cloud around the aircraft, stability and speed".
| | before | now |
|---|---|---|
| Script time per frame, downtown | 41 ms | 12-13 ms (median) |
| Queue submissions per frame | 54 | 3.2 |
| Render passes per frame | 110 | 84, of these 44 mipmap steps |
| Memory allocated per frame, downtown | 593 KB | 367 KB |
| Ground pass, suburb from 260 m (WebGPU, all 4 cores) | 2.8 s | 1.8 s |
| Ground pass, hills from 3,000 m | 2.0 s | 1.4 s |
| Sea pass, islands from 300 m | 1.00 s | 0.64 s |

The seconds in the last three rows only compare versions of the same shader with each other: a software renderer needs about a thousand times longer than a phone GPU.

GPU memory at the resolution of the phone (2868 x 1320), downtown, every texture and buffer the game asks WebGPU for (`tools/dev/memory.mjs`); of the version before the new skyline, for today see "Skyline and Meridian International"
| Quality level | internal picture | textures | buffers | total | multisampled picture and depth |
|---|---|---|---|---|---|
| 0, lowest | 0.40 | 235 MB | 116 MB | 351 MB | 29 MB |
| 3, start | 0.58 | 273 MB | 116 MB | 389 MB | 61 MB |
| 6, finest | 0.77 (2208 x 1016) | 317 MB | 116 MB | 433 MB | 108 MB |

The multisampled picture and its depth are never stored: a browser that supports attachments in tile memory alone needs nothing for them, any other the amount in the last column on top.

No measurement here comes from a physical device. Frame rates, heat and memory on the phone are unknown until the device test (Settings, Graphics) is run there.

## Changes after the first flights
Asked for by the player: the free camera as default, clouds that are sharp from afar and whole from close by, details of buildings from farther away if that costs no frame rate, and every bug met on the way.

| Build machine, software GPU | before | now |
|---|---|---|
| Clouds, mean error against a reference with 700 steps per ray, 12 views | 0.8 to 12.1 | 0.6 to 8.4, lower in all twelve |
| Clouds, contrast from point to point as a share of the reference | 32 to 48 % | 51 to 62 % |
| Clouds, time of all their passes over six views | 2.38 to 2.45 s | 2.26 to 2.34 s |
| Details of buildings, modelled houses | from 720 m, 2.0 km | from 1,040 m, 2.35 km |
| Triangles per frame over the city, eight places | | 5.8 to 12.6 % fewer |
| Frame time over the city, four places | | -3.5 to +0.1 % |
| Script time over the city, slowest of 100 frames | 22.0 ms | 19.3 ms |
| Buildings sent to the GPU in one frame of a quick turn, at most | 7.7 MB | 0.8 MB |
| GPU memory downtown, quality level 0, 3, 6 (less today, see above) | 411, 435, 472 MB | 421, 457, 506 MB |

Faults found on the way and mended: the far side of every cloud was missing, because three.js drops what a shader assigns to a second output inside a loop (`tests/outputs.test.ts`); holes in clouds near by; an aircraft as clear as in open air at the edge of a cloud; canopy, exhaust plume and car lights shining through cloud; the free camera turning round by 180 degrees in vertical dives and keeping its spin after a change of camera; a replay ending in another camera than the one in use before; a ring around the aircraft without any houses; blocks of houses arriving all in one frame on a quick turn.

## Exhaust, cloud around the aircraft, stability and speed
Asked for by the player: an exhaust and condensation as on photographs of the real aircraft, a cure for the crash over the suburbs, more frames without a visible loss, and the aircraft itself left as it is.

**References.** 31 photographs of the F-22 with burning afterburners and with condensation, all from Wikimedia Commons (list with authors and licences in docs/SOURCES.md). No footage could be reached from the build machine. So shapes, colours and brightness follow photographs, while everything about movement (flicker, how cloud forms and goes) follows the physics alone.

**The aircraft is unchanged.** No file of the model, its textures, the flight model or the controls differs. In 15 views before and after, telemetry is identical and the pictures of cockpit, front and canopy are the same to the last bit; the others differ in heat haze, cloud and trails only. What did change on it: the hot metal of the nozzles is lit by the new fire.

**The crash over the suburbs.** Reported twice by the player: past the city everything became very slow, then the game started again. Without the phone it can only be narrowed down by measurement. The most probable cause is a sum of three things that all peak where the city ends:
1. Graphics memory. Detailed blocks, houses and all their coarser versions were loaded together there: 594 MB at 60 pictures a second and up to 698 MB when the pictures came slowly. According to other developers, iOS ends the graphics process of a page near 300 MB on an iPhone 13 or 14; the notes of one of them name 600 MB for this phone. Neither figure is confirmed by Apple.
2. No back pressure. The game went on handing in pictures while the graphics processor was behind, so the work and the memory it holds piled up.
3. Ranges of indices that had not been drawn before, 41 of them per picture when pictures came slowly. Safari checks each of them on the graphics processor in the middle of the picture.

The graphics processor was then taken away by the system; the page answered by loading itself again, which is the restart that was seen. That answer is still there as a net, but it should not be needed any more.

| City to suburbs and back, 2868 x 1320, start quality, WebGPU, counted on the build machine | before | now |
|---|---|---|
| Graphics memory at 60 pictures a second | 594 MB | 446 MB |
| Graphics memory at 20 pictures a second | 698 MB | 443 MB |
| Of these, vertex and index buffers | 282 and 391 MB | 168 and 166 MB |
| Arrays held by scripts | 465 and 611 MB | 203 and 198 MB |
| Index ranges not met before, per picture at 20 pictures a second | 41 | 9 |

Ten minutes on that route: the 446 MB are reached after 220 seconds and stay; no error, no pipeline built in flight, nothing left to the garbage collector that has to be destroyed. Five minutes of the same round over the suburbs: 9.3, 10.7 and 8.9 ms of script per picture in the three laps, the same number of draws and triangles. All thirteen flights twice over with WebGL 2, cameras, quality and replays changing all the time: script memory 43.3 and 43.9 MB, graphics memory 341 and 340 MB on average, 127 shader programs both times, no error. Landing and air show three times over with WebGPU: 39.9 and 40.1 MB, 307 and 308 MB in the last two rounds, no error. No shader was built in flight in either.

**Speed.** Processor time of the page's own thread per picture, six flights, 300 pictures each, both versions taking turns on the same machine, 2868 x 1320, start quality, nothing drawn:

| | mean before | now | slowest 1 % before | now |
|---|---|---|---|---|
| Downtown | 8.6 ms | 5.7 ms | 21.1 ms | 9.1 ms |
| Suburbs | 12.4 ms | 8.0 ms | 21.1 ms | 13.9 ms |
| Coast | 8.9 ms | 6.2 ms | 14.2 ms | 10.0 ms |
| Air base | 9.5 ms | 6.3 ms | 28.0 ms | 9.1 ms |
| High above clouds | 6.1 ms | 4.8 ms | 8.5 ms | 7.4 ms |
| Night over the city | 11.5 ms | 8.1 ms | 26.1 ms | 13.7 ms |
| All six | 9.5 ms | 6.5 ms | 22.9 ms | 12.6 ms |

The slowest 0.1 % went from 31.6 to 15.5 ms. Repeated with the finished version while the machine was slower: 11.3 and 7.9 ms on average, 29.6 and 17.4 ms for the slowest 1 %. One picture of the new version took 58 ms there; it is the full garbage collection of the browser after the page had waited for its turn, and takes 11 ms when the flight is not interrupted. This is the share of the processor. How long the graphics processor of a phone or a PC takes was not measured, because the build machine has none; what it is given to do can be counted:

| Per picture, before and now | render passes | uploads of parameters and vertices | triangles, million | vertex and index buffers held |
|---|---|---|---|---|
| Downtown | 81, 61 | 452, 88 | 1.10, 1.12 | 156, 108 MB |
| Suburbs | 81, 61 | 536, 105 | 1.61, 1.37 | 199, 128 MB |
| Coast | 81, 61 | 436, 87 | 0.86, 0.87 | 185, 87 MB |
| Air base | 81, 61 | 550, 111 | 1.70, 1.54 | 174, 104 MB |
| High above clouds | 80, 45 | 381, 82 | 0.44, 0.45 | 147, 75 MB |
| Night over the city | 81, 61 | 471, 95 | 1.76, 1.69 | 166, 117 MB |

In the suburbs the ground shader also runs for 26 % fewer points, because terrain is drawn from near to far. The number of draws hardly changed (500 and 509 in the suburbs); a draw costs less now.

**Pictures before and after** differ by more than 2 of 255 steps in 0.02 to 1.4 % of the points in fifteen views of city, streets, suburbs, fields, port and marina, by day and by night, eight of them compared with both interfaces. Looked at one by one, these are cars and boats that have moved on and single points on edges. Resolution, view distances, density of buildings and trees, clouds, sea and shadows were not reduced.

## Skyline and Meridian International
Asked for by the player: the high-rise districts rebuilt as luxury architecture, a new international airport beside the city, and neither speed nor stability given up for it. The work lies on a branch of its own; the public game stays as it was until the owner releases it.

**References.** What could be read about towers in Brickell, Sunny Isles Beach and Dubai Marina, One World Trade Center and Miami International Airport is listed in docs/SOURCES.md, together with what could not be reached from the build machine (footage, most photographs, pictures of GTA VI). The designs are original.

**Skyline.** Thirty-three kinds of towers and eight single landmarks replace the old generator (`src/city/towers`, see "Skyscrapers" in docs/ARCHITECTURE.md). Counted on the finished map: 1,235 buildings on the lots for towers, 334 of them over 100 m, 36 over 200 m, the tallest 347 m. Facades have depth, rooms and glass that mirrors sky, sea, streets and the towers around it; every roof is composed from the space it has. A few dozen towers are still going up, with a facade that climbs after the bare storeys, cranes and a yard behind the fence.

**Airport.** Meridian International (KMDI) lies four kilometres west of midtown, where the approaches are free: runways of 3,900, 3,300 and 2,700 m, fourteen fast exits, a terminal with five piers and two remote concourses, 196 stands, and everything that belongs to an airport up to fire stations and fuel farm. Two flights in the menu begin there.

**Faults found on the way and mended**, most of them older than this work:
- The amber edge lights that announce the end of a runway stood at the wrong end, on all fields.
- Long yellow taxiway lines sank into the curved ground between their two ends and were missing.
- PAPI could not be seen by day.
- Wheels took paved shoulders and rounded corners for grass. Picture and physics now go by the same outline (`src/world/pavement.ts`).
- The landing guidance could choose the wrong one of two parallel runways.
- The picture mirrored in water held the whole country, even far from any water.
- Boards and letters of the taxiway signs lay millimetres apart and flickered, and at night all of them were equally bright.
- The light on the ground at the edge lamps of the runways lay half a gap beside most of them, on nearly every runway, and was white at red and amber lamps.
- Two of the three shadow maps were drawn in the same frame, every fourth one. Now they take turns with the water mirror.

**Checked by machine, then by eye.** Three tools went over every mesh of city and airport: one for holes and surfaces seen from behind, one for surfaces that lie in each other or closer together than the grid of the vertices can tell apart, one for vehicles, bridges and aircraft that stand in each other. The second found 29,900 m² in the first version of the new towers (upstands of terraces in the wall above, roofs laid twice), of which some 70 m² in scattered corners are left; the third found 311 cases on the aprons, of which none is left. What the pictures showed was mended as well: yards without paving, a road through the feet of the bridges, grey streaks in glass that mirrored its own tower.

**Work per picture**, counted over 600 pictures of each flight at 2868 x 1320, start quality, WebGPU. In every pair the public version of 30 December comes first; mean, and in brackets the most in one picture.

| | draws | triangles, million | vertex and index buffers held | uploads, KB |
|---|---|---|---|---|
| Between the towers, 160 m | 507 (648), 411 (510) | 1.57 (2.28), 1.99 (2.60) | 135, 143 MB | 276, 373 |
| Round downtown, 330 m | 444 (588), 369 (481) | 1.23 (1.65), 1.59 (2.23) | 120, 114 MB | 198, 263 |
| Round the city, 2,200 m | 145 (176), 122 (145) | 0.61 (0.71), 0.53 (0.66) | 91, 69 MB | 104, 106 |
| Approach across the city | 466 (604), 355 (428) | 1.42 (1.87), 1.57 (1.84) | 103, 83 MB | 173, 160 |
| Round the site of the airport | 548 (650), 514 (672) | 1.72 (2.25), 1.52 (2.15) | 140, 111 MB | 272, 216 |
| Past the terminal, 110 m | 551 (656), 518 (681) | 1.69 (2.18), 1.75 (2.28) | 145, 120 MB | 239, 183 |
| Night over the city | 565 (724), 437 (526) | 1.50 (1.98), 1.58 (1.82) | 117, 86 MB | 220, 202 |
| Suburbs, 90 m | 489 (594), 368 (461) | 1.44 (1.97), 1.27 (1.62) | 135, 102 MB | 282, 276 |

So there are 6 to 25 % fewer draws on average, though the heaviest pictures at the airport have 3 to 4 % more, and up to 29 % more triangles near the towers; the heaviest picture of all has 2.60 instead of 2.28 million. Operations of the shaders per pixel, counted by running the translated shaders of seven views, went down by 10 to 16 % in four (streets, bay, suburbs, site of the airport) and up by 6 % close to a facade and from above and by 11 % downtown at night: rooms, lamps and mirrored neighbours are not free. How long the graphics processor of a phone takes for that is not known.

**Graphics memory** with every texture and buffer counted, at quality levels 0, 3 and 6: downtown 351, 389, 433 MB before and 308, 346, 392 MB now, at the new airport 314, 352, 407 MB. The most held at any moment in the flights above: 411 to 426 MB before, 390 to 421 MB now. Two low laps of 12,000 pictures each, between the towers and past the terminal of the new airport: at most 453 and 455 MB, at the end of each lap 121 and 120 MB of buffers, 278 MB of textures and 42 MB of script heap, no pipeline built on the way.

**Script time.** Processor time of the page's own thread per picture, 300 pictures of each flight, both versions by turns on the otherwise idle build machine, nothing drawn, in milliseconds before and now:

| | mean | slowest hundredth |
|---|---|---|
| Between the towers, 160 m | 7.75, 7.52 | 19.1, 14.8 |
| Round downtown, 330 m, two runs | 5.57, 5.65 and 5.85, 5.77 | 9.1, 10.2 and 13.8, 10.8 |
| Round the city, 2,200 m | 4.05, 3.79 | 15.0, 6.4 |
| Approach across the city | 5.56, 5.23 | 14.9, 9.0 |
| Past the terminal, 110 m | 6.71, 6.51 | 16.4, 10.8 |
| Night over the city | 6.73, 6.22 | 17.1, 11.2 |
| Suburbs, 90 m | 6.77, 6.37 | 19.2, 10.4 |
| Coast, 75 m | 5.23, 4.83 | 21.0, 8.4 |
| Air base, 90 m | 6.02, 5.74 | 20.7, 10.0 |
| 9,800 m | 3.86, 3.64 | 11.7, 7.1 |

With the camera whirled round at 240 degrees a second every other half second there are 418 (662) draws before and 351 (557) now between the towers, 530 (698) and 443 (686) at the airport, with 586 and 595, 608 and 552 KB of uploads per picture.

**Tried as a whole.** All 15 flights of the menu start one after the other, with WebGPU and with WebGL 2. Three rounds of three flights with real drawing hold 297 MB of graphics memory after the second and after the third (WebGL 2: 346 and 345), and no shader is built in flight. Adapters cut down to what phones offer report no error, Safari's own compiler takes all 155 shader modules, and the production build runs in Safari's engine (WebKitGTK, WebGL 2). When the origin moves in flight, at most 0.01 % of the points change in views of the towers and the airport by day and by night. Nothing of this was tried on a phone.

**Loading.** One more airport and the map of what the glass mirrors have to be worked out at the start: on the build machine, with two workers and nothing drawn, 21 instead of 19 seconds.

## Remaining
- Phone: device test, 20-minute session, listening test, tilt control, legibility of the displays at arm's length.

## Known issues
- Pictures from the software renderer show a faint dotted line where terrain patches meet below airport concrete; it snaps vertices to 1/16 pixel, phone GPUs use 1/256.
- Painted desert bushes are flat when seen from standing height.
- Building the road network takes about 0.3 s per thread while loading.

## How to continue
- The owner asked (2026-12-30) that every finished and checked update go into the public game: pull request into `main`, merge, and the Pages workflow publishes it.
- Exception, by the owner's word of the same evening: the skyline and Meridian International stay on their branch, without merge or deployment, until the owner has tried them and agrees.
- `npm run dev`, then `node tools/dev/shoot.mjs <outDir> <list.json>` for pictures (`fly.html`), `node tools/dev/app.mjs <outDir> <script.mjs>` to drive the real application with touch events, `node tools/dev/cpu.mjs <preset>` for script time; `bench.mjs`, `life.mjs`, `strict.mjs`, `wgsl.mjs`, `fallback.mjs` and `soak.mjs` in the same folder are ready-made scripts for `app.mjs`, `wrap.mjs` compares pictures before and after the floating origin moves. All of them work on a machine without a GPU.
- `npm test` covers simulation, world data, terrain joints, visibility and audio; `node tools/dev/run.mjs tools/dev/holes.ts` looks for holes and flipped triangles in generated buildings.
