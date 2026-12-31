# F-22

**PROJECT RAPTOR** is a flight simulator of the F-22A Raptor that runs in a phone browser. It is made for one device: an iPhone 18 Pro Max in landscape, in Safari, played with your thumbs. There is nothing to install and no server behind it.

- One aircraft, built from scratch at 1:1, with working gear, control surfaces, vectoring nozzles and a complete cockpit
- Six-degree-of-freedom flight model at a fixed 120 steps per second, with fly-by-wire laws and two independent engines
- One seamless fictional world: a coastal metropolis, islands, bridges, a port, an air base, two airports and a dry-lake runway, forests, mountains, canyons and desert
- A skyline with more than three hundred towers over 100 m, composed one by one, with rooms behind their glass, and Meridian International beside it: three long runways, 196 stands, a terminal to taxi along
- FFT ocean, ray-marched clouds, physically based sky, day and night, rain and haze
- All sound synthesised live, including the delay of distance and the sonic boom
- Fifteen flights, nine cameras, replay, English and Turkish

| | |
|---|---|
| ![Afterburner take-off](public/assets/ui/presets/takeoff-wide.webp) | ![Downtown](public/assets/ui/presets/skyline-wide.webp) |
| ![Canyon](public/assets/ui/presets/canyon-wide.webp) | ![Sunset over the ocean](public/assets/ui/presets/sunset-wide.webp) |

These are pictures of the running simulator at the resolution of the phone, drawn by a software GPU.

> **Status:** everything above has been tested automatically and inspected in a headless browser with a software GPU. Nothing has been **measured** on a physical iPhone yet, so no frame rate is claimed. See [Device test](#device-test).

## Fly

Open the published page in Safari, turn the phone sideways and tap once to start the sound. For a full-screen cockpit, use *Share → Add to Home Screen* and start it from there.

| Control | Where |
|---|---|
| Throttle | Left thumb, vertical slider with detents at idle, military power and full afterburner. Move the thumb to the right, away from the slider, for fine steps |
| Stick | Right thumb. Pull down to raise the nose. Stands in a fixed place, adjustable sensitivity, dead zone and curve, or tilt control |
| Rudder, wheel brakes, air brake, gear | Slider and buttons near the thumbs |
| Look around | Drag on the free part of the screen, pinch to zoom, double-tap to re-centre |
| Cameras | A flight starts with the free camera: drag to go around the aircraft. The camera button steps through all nine |
| Cockpit switches | Tap them in the cockpit view; the systems panel offers the same functions |

## Run it locally

Needs Node.js 22 or newer.

```bash
npm ci
npm run dev        # development server on port 5173
npm test           # flight model, world, atmosphere, audio and occlusion tests
npm run build      # type check and production bundle in dist/
npm run preview    # serve the production bundle
npm run format     # Prettier, 120 columns
```

The tests in `tools/dev` drive the running application in a headless Chromium, with touch events and the simulator's own controls. Start `npm run dev` first; `<out>` is a folder for pictures.

```bash
node tools/dev/app.mjs <out> tools/dev/bench.mjs    # showcase flight: coast, bridge, skyscrapers, vertical climb, supersonic
node tools/dev/app.mjs <out> tools/dev/life.mjs     # cockpit touch, tilt, background, rotation, restored flight, lost GPU
node tools/dev/app.mjs <out> tools/dev/strict.mjs   # a graphics adapter without optional features; add --gl to check every WebGL program against the limits of an iPhone
node tools/dev/app.mjs <out> tools/dev/wgsl.mjs --size 320x148        # every WebGPU shader against the limits Safari enforces, and through WebKit's own compiler if WGSLC names it
node tools/dev/app.mjs <out> tools/dev/fallback.mjs --size 320x148    # WebGPU fails in six ways: the game goes on with WebGL 2
node tools/dev/app.mjs <out> tools/dev/soak.mjs --gl --size 320x148   # all flights, three rounds: memory held after each one, shaders built too late; without --gl it takes longer and shows whether WebGPU refuses anything
node tools/dev/app.mjs <out> tools/dev/memory.mjs --size 320x148   # every texture and buffer the game asks WebGPU for at the resolution of the phone
node tools/dev/wrap.mjs <out>                      # does anything jump when the floating origin moves or patterns start again?
xvfb-run -s "-screen 0 1280x800x24" python3 tools/dev/webkit.py <out> http://localhost:5173/   # the same game in the engine of Safari (WebKitGTK, WebGL 2 only)
```

WebGPU needs a secure origin. `localhost` counts as one; for a phone on the same network use an HTTPS tunnel or the published page. Without WebGPU the simulator falls back to WebGL 2.

## Publish with GitHub Pages

`.github/workflows/pages.yml` installs, tests, builds and deploys.

1. In the repository, open *Settings → Pages* and set *Source* to **GitHub Actions**. This needs admin rights and has to be done once.
2. Merge the work into the default branch. Every push there deploys; *Actions → Build, test and deploy → Run workflow* does it by hand.

All paths are relative, so the page works in a sub-directory such as `https://<user>.github.io/F-22/`.

Some hosts refuse binary files. For those, `node tools/text-host.mjs dist <out>` writes a copy of the bundle with the data maps stored as text.

## Device test

Open *Settings → Graphics → Run device test* on the phone.

- **Quick test**, about three minutes: replays a scripted flight and compares the result with the reference, then measures eight demanding scenes.
- **Endurance test**, twenty minutes: shows whether the frame rate holds as the phone warms up.
- **Finger pad**: shows every touch the browser reports.

The report lists frame rate, 1 % low, GPU, CPU and physics times, resolution, draw calls and the phone's capabilities, and can be copied to the clipboard. Nothing is sent anywhere. If a page is needed for debugging, add `?gl` to force WebGL 2 or `?dev` for the console handle `window.raptor`.

## Known limitations

- Nothing has been measured on a phone. Frame rate, heat, memory, sound levels and tilt control wait for the device test.
- The flight model meets the published figures. The coefficients between them are estimates, and the real control laws are not public ([docs/SOURCES.md](docs/SOURCES.md)).
- Cloud cover is the same over the whole world at any one time. It changes with the time of a flight, not from place to place.
- Without WebGPU the picture is the same, but the governor may have to choose a lower internal resolution.
- Small visual flaws that are still open are listed in [PROGRESS.md](PROGRESS.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the code is organised and why
- [docs/SOURCES.md](docs/SOURCES.md): published figures, estimates, methods
- [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md): the brief, line by line, with status
- [PROGRESS.md](PROGRESS.md): decisions, measurements, known issues
- [public/licenses.txt](public/licenses.txt): licences of three.js, meshoptimizer and the fonts

## Notes

This is an independent, non-commercial project. It is not affiliated with or endorsed by Lockheed Martin or the U.S. Air Force. It uses public information only and does not reproduce the real aircraft's flight control laws or any restricted data. The aircraft model, world, textures, pictures and sounds are original.
