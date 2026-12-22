# Requirements checklist

One line per requirement of the project brief. `[x]` built and checked in this repository (tests, probes or inspected renders on a software GPU), `[~]` built, but part of the check is still open, `[ ]` open. Nothing here has been run on a physical iPhone; see "Device test" in the README.

## Additional requirements
- [~] Bespoke loading screen: path-traced original picture of the simulator's own F-22, branding, real byte and stage progress, status text, dissolve into the live menu at the same viewpoint
- [x] Runways to scale with concrete or asphalt, grooves, joints, cracks, rubber, drainage, complete ICAO/FAA style markings and numbers, edge/centre/threshold/touchdown lighting
- [x] Thrust vectoring produces pitching moments from redirected thrust, rate and angle limited, nozzle flaps show the same angle

## 01-03 Vision, target, architecture
- [x] Only the F-22A, no combat, no arcade rules
- [~] iPhone Safari, landscape, touch only; WebGPU first, WebGL 2 from the same shader graphs; not yet run on the phone
- [x] TypeScript, Vite, Three.js WebGPU, TSL compiled to WGSL and GLSL, Web Audio worklet, meshopt-compressed GLB, separate modules
- [x] Fixed 120 Hz simulation, interpolated rendering, workers for terrain, city and trees, streaming by distance, floating origin, spatial cells, instancing, LODs, frustum culling, pooling, disposal, warm-up of shaders, adaptive resolution, lifecycle and context-loss handling
- [x] Occlusion culling by terrain: skyline sweep in a worker, tested never to hide visible ground; behind hills about a third of the patches are skipped
- [x] KTX2/Basis was evaluated and not used: all surface detail is generated from small data maps and shaders, so there are no colour textures to transcode

## 04-06 Aircraft
- [x] Dimensions from the manufacturer's data at 1:1; sources and estimates listed in docs/SOURCES.md
- [x] Original mesh: airframe, intakes, ducts, fans, nozzles, bays, doors, gear, cockpit, seat, pilot; three LODs; skin maps for seams, fasteners, markings, wear
- [x] Every listed animation driven by simulation state with rate limits
- [~] Inspection from all sides and at extreme close range

## 07-09 Flight
- [x] 6DOF rigid body, mass, fuel, CG, inertia, ISA, nonlinear aerodynamics, compressibility, ground effect, wind, gusts, turbulence, stall and recovery
- [x] Tyres, struts, brakes, steering, crosswind, hard landings, gear collapse
- [x] Rate-command control laws, protection, trim, allocation, vectoring, differential braking surfaces
- [x] Two independent engines from cold start to staged afterburner, fuel flow, nozzle schedule, supercruise

## 10, 17, 18 Picture, weather, effects
- [x] HDR pipeline, Rayleigh/Mie scattering, aerial perspective, cascaded shadows, AO, environment light, bloom, ACES curve, auto-exposure, motion blur, white balance
- [x] Ray-marched clouds with shadows, haze, fog, rain, wind layers, day and night, stars, moon
- [x] Plumes with shock diamonds, heat refraction, vapour by humidity, vortices, contrails by the Schmidt-Appleman criterion, tyre smoke, spray, dust
- [~] Look development across weather and time of day

## 11-16 World
- [x] One continuous continent with city, islands, canyon, mountains, desert, forests, rivers, lakes; collision from the same height function
- [x] Downtown, suburbs, canals, villas, resorts, marinas, port, bridges, tunnels, interchanges, moving traffic, signals, ships and boats with wakes
- [x] FFT ocean with depth colour, foam, shore waves, reflections and glitter
- [x] Air base, international airport and dry-lake runway, all usable
- [~] Close inspection of quay walls, signs, fences and portals

## 19-22 Cockpit, controls, cameras, sound
- [x] 3D cockpit, live displays, working switches, collimated HUD from simulation data
- [x] Touch controls with independent fingers, tilt option, settings
- [x] Nine cameras and replay
- [x] Synthesised sound: engines, wind, cockpit, gear, warnings, surroundings, propagation delay, sonic boom
- [~] Listening test by ear on a phone

## 23 Presentation
- [x] Live menu, settings, 13 flights with time, weather and fuel, English and Turkish, stored preferences
- [ ] Preview pictures of the 13 flights

## 24-28 Performance, QA, delivery
- [~] Quality governor, overlay, on-device test; no device numbers yet
- [~] Automated tests and scripted runs; remaining sequences listed in PROGRESS.md
- [x] GitHub Actions workflow for Pages, relative paths, production build
- [x] README, architecture notes, sources, licence texts
