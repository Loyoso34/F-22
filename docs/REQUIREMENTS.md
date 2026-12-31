# Requirements checklist

One line per requirement of the project brief, in its order. `[x]` built and checked in this repository (automated tests, probes or inspected renders on a software GPU), `[~]` built, but part of the check needs the phone, `[ ]` open. Nothing here has been run on a physical iPhone; see "Device test" in the README.

## Additional requirements
- [x] Bespoke loading screen: path-traced original picture of the simulator's own F-22, PROJECT RAPTOR lettering, slow light and haze movement, real byte and stage progress, status text, dissolve into the live menu at the same viewpoint
- [x] Runways to scale: concrete and asphalt, grooves, slab joints, cracks, rubber, drainage, complete markings and numbers, touchdown zones, edge, centre, threshold and touchdown lights
- [x] Thrust vectoring makes pitching moments from the redirected thrust; rate and angle limits; the nozzle flaps show the same angle that the physics uses

## 01 Vision
- [x] Only the F-22A can be flown; no combat, no arcade rules, no unfinished menu entries
- [x] Original world and assets; other simulators served as yardsticks for quality only

## 02 Target
- [x] iPhone, landscape, touch only; safe areas, home indicator and rounded corners respected
- [x] Browser abilities are tested before use: WebGPU, WebGL 2, AudioWorklet, tilt sensor, wake lock, storage
- [~] Sustained 60 frames per second on the target phone: governor and device test are built, no device numbers yet

## 03 Architecture
- [x] TypeScript, Vite, Three.js WebGPU with TSL compiled to WGSL; WebGL 2 from the same shader graphs; Web Audio worklet; meshopt-compressed GLB
- [x] KTX2/Basis was evaluated and not used: surfaces come from small data maps and shaders, so there are no colour textures to transcode
- [x] Fixed 120 Hz simulation with interpolated rendering, independent of the frame rate
- [x] Asynchronous loading, workers for terrain, city, trees and visibility, streaming by distance
- [x] Floating origin, quadtree and cells, instancing, frustum, curvature and terrain occlusion culling
- [x] Levels of detail: morphing terrain, impostor trees, four airframe levels, four city levels
- [x] Object pools, shader warm-up behind the loading screen, adaptive internal resolution, disposal of distant cells
- [x] Life cycle: hidden page, orientation change, page discarded by the system, loss of the GPU, change to WebGL 2 when the WebGPU of the browser fails
- [x] Physics, rendering, input, sound, aircraft systems, environment and interface in separate modules

## 04 Specifications
- [x] Manufacturer's dimensions at 1:1 in metres, thrust class, wing area, tailplane span
- [x] docs/SOURCES.md lists sources and separates published values from estimates; nothing classified is claimed

## 05 Aircraft model
- [x] Original mesh made from public reference drawings, compared in top, bottom, front, rear, side and three-quarter views
- [x] Blended body, wing planform, edges, intakes with S-ducts and fan faces, canted fins, stabilators, rectangular nozzles with interiors
- [x] Gold-tinted canopy, complete cockpit, ejection seat, proportioned pilot
- [x] Bays, doors, struts, hydraulic lines, wheels, tyres
- [x] Seams, access panels, fasteners, stencils, unit markings, wear, varying roughness
- [x] Four airframe levels that keep the outline

## 06 Animation
- [x] Ailerons, flaperons, leading edge flaps, stabilators together and apart, rudders, vectoring nozzles, nozzle area
- [x] Gear doors in sequence, extension, retraction, struts under load, wheel spin, nose wheel steering
- [x] Canopy, pilot's head, throttle and stick, navigation, anti-collision, formation, landing and taxi lights
- [x] All driven by simulation state with rate limits

## 07 Flight physics
- [x] Rigid body with quaternion attitude, mass, fuel, centre of gravity, inertia tensor
- [x] Standard atmosphere, IAS, TAS, Mach, dynamic pressure, angle of attack, sideslip
- [x] Nonlinear lift, drag, moments, damping, compressibility, wave drag, ground effect
- [x] Wind layers, gusts, turbulence, crosswind, stall, departure and recovery
- [x] Tyres, struts, rolling resistance, brakes, slip and lock, steering, surface friction, hard landings, collapse of the gear
- [x] No speed caps, no scripted manoeuvres, no direct rotation from the stick

## 08 Flight control
- [x] Rate commands in pitch and roll, damping, automatic trim, coordinated rudder, load factor and angle of attack limits
- [x] Allocation over all surfaces, vectoring support, authority by airspeed, high angle of attack manoeuvres
- [x] Aerodynamic braking with differential surfaces instead of a speed brake panel

## 09 Engines
- [x] Two independent engines: start, shutdown, spool, idle, military power, staged afterburner, fuel flow, temperature, nozzle schedule
- [x] Thrust by altitude and Mach number, supercruise
- [x] Exhaust after photographs of the real aircraft: fire in the flat nozzle, nearly clear jet with shock cells worked out for its shape, turbulence, heat refraction, light on surroundings

## 10 Picture
- [x] Linear HDR, physical light units, ACES curve, automatic exposure, white balance, grading
- [x] Rayleigh and Mie scattering, aerial perspective, moving sun
- [x] Aircraft shadow map, three cascades, soft aircraft shadow on the ground, occlusion baked into models
- [x] Environment light from the sky including clouds, planar reflections on calm water and wet ground; screen-space reflections were not used, the planar mirror is cheaper and has no gaps
- [x] 4x MSAA with brightness-weighted resolve instead of whole-picture TAA, which would smear at flying speed; clouds have their own temporal filter
- [x] Bloom, glare, restrained motion blur in outside views

## 11 World
- [x] One continuous fictional continent of about 315 by 320 km (61,000 km² of land, highest summit 4,111 m) with open sea beyond; no loading between regions
- [x] Collision, wheels and pictures use the same height function
- [x] Metropolis, islands, bays, canyon, mountains, forests, desert, rivers, lakes

## 12 Metropolis
- [x] Glass towers, landmarks, hotels, offices, balconies, rooftop pools, helipads, roof equipment, cranes, car parks, parks
- [x] Individually lit rooms with depth, neon, signs, obstruction lights
- [x] Villas, contemporary houses, pools, gardens, palm streets, docks, canals, resorts, suburbs with lakes and golf courses
- [x] Spiral, star and natural islands, lagoons, sandbars, shallows, marinas, causeways, long bridges

## 13 Infrastructure
- [x] Motorways, interchanges, ramps, coastal roads, suspension and cable-stayed bridges, tunnels, markings, gantries
- [x] Moving traffic with signals, street lights
- [x] Container port with cranes, car terminal, cruise ships, freighters, yachts, sailing boats, speedboats, wakes, breakwaters, two lighthouses

## 14 Nature
- [x] Palms, broadleaf trees, conifers, shrubs, saguaro, mesquite; density by moisture and height
- [x] Wetlands, winding rivers, lakes, hills, mountains, canyon, desert, cracked dry lake bed to land on, erosion, remote settlements
- [x] Materials blend by slope, height and moisture

## 15 Ocean
- [x] FFT waves in three bands, swell and ripples, Fresnel, refraction, absorption by depth, whitecaps, shore waves, wet sand
- [x] Sun glitter from the wave statistics, reflections of sky, clouds and buildings
- [x] Continuous change from shallows to deep water, visible sea bed

## 16 Airfields
- [x] Cape Halcyon air base: two runways, taxiways, holding positions, PAPI, approach and taxi lights, hangars, shelters, aprons with transports, tower with turning beacon, windsocks, vehicles, main gate, fence, patrol road
- [x] Solana International: two runways, terminals, jet bridges, stands, remote stands, tower, garages, maintenance hangars
- [x] Mirage Flats: concrete runway on the dry lake, a second one drawn on the clay in oil, compass rose
- [x] Meridian International beside the city: see "Skyline and international airport" below
- [x] All eight runways usable in both directions for take-off and landing

## Skyline and international airport
The brief of December 2026 for the high-rise districts and the airport beside the city.
- [x] Terrain, coast, sea, clouds, sky, flight model, aircraft, controls, cameras, HUD and the airfields that were there before are left as they are; only the ground that the new airport stands on was levelled and its streets joined to the city
- [x] Thirty-three kinds of towers and eight single landmarks with outlines, structures, facades, feet and crowns of their own; one hardly ever beside another of its kind; no box with windows on it among them (`tests/towers.test.ts`)
- [x] A composed skyline: clusters along bay and ocean front, landmarks, gaps with parks, squares and low houses
- [x] Glass with Fresnel reflections of sky, sun, sea, streets and the towers around, small differences from pane to pane, rooms with depth, curtains and lamps behind it
- [x] Slab edges, mullions, exoskeletons, balconies with glass railings, lobbies, canopies, podiums, car parks; stone, travertine, concrete, brushed and dark metal
- [x] Every roof composed on its own: pools, terraces, gardens, restaurants, penthouses, helipads, plant behind screens, walkways, drains, masts, obstruction lights
- [x] Site of the airport chosen on the map of the game: 4 km west of midtown, where the approaches are free, with the skyline in view from runways and taxiways
- [x] Three parallel runways of 3,900, 3,300 and 2,700 m, 60 and 46 m wide, with numbers by the headings of the game, thresholds (one displaced), aiming points, touchdown zones, shoulders, blast pads and rubber
- [x] Taxiways with fourteen fast exits, holding positions, signs, and lights for edges, middle lines, guard bars, thresholds, touchdown zones and approaches; PAPI that show the true angle (`tests/placement.test.ts`)
- [x] Terminal under a row of white shells with five piers and two remote concourses, 196 stands with bridges or stairs, gate numbers, guidance lines and equipment
- [x] Departures above, arrivals below, garages, station, hotel, offices, rental cars, gardens, palms, a freeway to the city
- [x] Control tower, hangars, freight, fire stations, fuel farm, radar, fence, service roads, floodlights
- [x] Landing on all six runway ends, ways from every exit to every stand and back to every runway, flown and rolled by the real flight model (`tests/hubflight.test.ts`)
- [x] Details arrive one by one from farther away than before, are fetched where the camera is heading, and no wall or roof changes its outline on the way (`tests/detail.test.ts`)
- [x] No traffic in the air and no other aircraft to fly were added; stands, lanes and exits are kept as data for them
- [~] Speed on the phone: counted and compared on the build machine only, see PROGRESS.md

## 17 Weather
- [x] Ray-marched clouds with inner light, shadows on the ground, flight through them
- [x] Haze, fog, rain, wet surfaces, wind layers, turbulence, changing weather
- [x] Continuous day and night, golden hour, stars, moon, town glow, curvature and dark sky at altitude

## 18 Air effects
- [x] Cloud over the wings, behind their leading edges and in vortices, one volume that follows suction, humidity and temperature; tip vortices; a vapour cone only in moist air near Mach 1; contrails by the Schmidt-Appleman criterion
- [x] Heat refraction, tyre smoke, runway dust, spray, break-up and fire after an impact

## 19 Cockpit and HUD
- [x] Three-dimensional cockpit, four live displays, up-front panel, working switches, animated stick and throttle, night lighting
- [x] Collimated HUD: speed, altitude, heading, Mach, vertical speed, G, angle of attack, flight path marker, pitch ladder, bank, fuel, gear, engines, navigation, landing guidance, warnings

## 20 Touch
- [x] Throttle with detents and fine adjustment, stick with sensitivity, dead zone and curves
- [x] Rudder, brakes, aerodynamic brake, gear, engines, cameras, free look, pause, restart
- [x] Independent fingers; no scrolling, zooming, selection or stuck controls
- [~] Tilt control: built, tested with made-up sensor readings for both ways of holding the phone (`tests/tilt.test.ts`), needs a real sensor

## 21 Cameras
- [x] Cockpit, chase, close, far, wing, tail, orbit, runway, flyby; replay with time bar and cameras
- [x] Every new flight starts with the free camera (`tests/camera.test.ts`)
- [x] Springs, inertia, zoom, touch rotation, clearance to ground and buildings

## 22 Sound
- [x] Synthesised in layers: start, idle, spool, roar, burner, wind, airframe, cockpit, hydraulics, gear, warnings, tyres, touchdown, Doppler, propagation delay, air absorption, sonic boom
- [x] Different sound inside and outside, starts with the first tap
- [~] Levels were measured; nobody has listened to it on a phone yet

## 23 Presentation
- [x] Live menu at the coastal hangar in golden light, settings for graphics, controls and sound, stored preferences
- [x] English and Turkish throughout
- [x] 15 flights with time, weather and fuel; pause, resume, restart, return
- [x] Preview pictures of the 15 flights: taken in the simulator, one size for the cards, one for the screen shown while a flight loads

## 24 Performance
- [x] Quality governor that never reduces the aircraft, cockpit, physics or nearby ground
- [x] Optional overlay with frame rate, frame time, 1 % low, draws, triangles, physics time
- [x] Endurance on the build machine: memory held after every flight, with WebGPU and WebGL 2 (`tools/dev/soak.mjs`)
- [x] GPU memory counted at the resolution of the phone: 308 to 392 MB downtown and 314 to 407 MB at the new airport, depending on the quality level, 455 MB at most in two low laps of 12,000 pictures each between the towers and past the terminal at the start level, and up to 108 MB more in a browser that stores multisampled pictures (`tools/dev/memory.mjs`)
- [~] 20-minute session on the phone

## 25 Quality
- [x] Automated tests for physics, world, placement, terrain joints, visibility, sound; scripted runs of the real application with touch events
- [x] The game runs in the engine of Safari (WebKitGTK, `tools/dev/webkit.py`), and all its WebGPU shaders pass Safari's own compiler (`tools/dev/wgsl.mjs`)
- [x] No measurement in this repository claims to come from a phone

## 26 to 28 Delivery
- [x] Separate modules, sources, assets, licences, README, technical documents
- [x] Tests, production build, GitHub Actions workflow for Pages, relative paths
- [x] PROGRESS.md with decisions, results, limits and next steps

## 29 Benchmark flight
- [x] Runway at golden hour, afterburner take-off, gear up over turquoise water, islands, bridge, towers, vertical climb through cloud, supersonic at altitude, flown in one piece by a scripted pilot in the running application (`tools/dev/bench.mjs`, pictures inspected)
