# Sources, and what is estimated

The simulator is built from public documents only. It contains no classified data, and it does not claim to know the real aircraft's aerodynamic database or flight control laws. This page says which numbers were published, by whom, and which are engineering estimates.

## Published dimensions

Primary reference: Lockheed Martin, *F-22 Raptor product card* ([PDF](https://www.lockheedmartin.com/content/dam/lockheed-martin/aero/documents/f22/F-22-Product-Card.pdf)). The model is built 1:1 in metres.

| Quantity | Published | In the model |
|---|---|---|
| Length | 62.0 ft / 18.90 m | 18.90 m |
| Wing span | 44.5 ft / 13.56 m | 13.56 m |
| Height | 16.7 ft / 5.08 m | 5.08 m on its wheels |
| Wing area | 840 sq ft / 78.04 m² | 78.04 m² reference area |
| Horizontal tail span | 29 ft / 8.84 m | 8.84 m |
| Engines | two F119-PW-100 with two-dimensional vectoring nozzles, 35,000 lb thrust class | 155.7 kN each with full afterburner at sea level |

Fin planform and rudder hinge line: R. W. Moses and L. Huttsell, *Fin Buffeting Features of an Early F-22 Model*, AIAA 2000-1695, NASA ([NTRS 20000052124](https://ntrs.nasa.gov/citations/20000052124)).

Outline and proportions were measured from the plan view on the product card and two public three-view drawings: the [USAF line drawing](https://commons.wikimedia.org/wiki/File:Lockheed_Martin_F-22A_Raptor_3-view_line_drawing.jpg) and the [F-22A three-view](https://commons.wikimedia.org/wiki/File:Lockheed_Martin_F-22A_Raptor_3-view.png). Measured from them, not published as figures: leading-edge sweep 42°, trailing-edge sweep 17° forward, wing root and tip chords, fin cant about 28°, wheelbase about 6.05 m and track 3.23 m. The mesh itself is original work; no drawing or photograph is included in the repository.

## Published, but only seen in secondary sources

These figures appear consistently in reference sites. They could not be checked against a primary document from this environment, because the official fact sheet refuses automated access.

| Quantity | Value | Seen in |
|---|---|---|
| Empty weight | 43,340 lb / 19,700 kg | [USAF fact sheet](https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104506/f-22-raptor/) as quoted in search results, [aerospaceweb](https://aerospaceweb.org/aircraft/fighter/f22/index.shtml) |
| Internal fuel | 18,000 lb / 8,200 kg | same |
| Maximum take-off weight | 83,500 lb / 38,000 kg | same |
| Supercruise | above Mach 1.5 without afterburner | same |
| Ceiling | above 50,000 ft | same |
| Nozzle vectoring | ±20° in pitch | [globalsecurity](https://www.globalsecurity.org/military/systems/aircraft/f-22-specs.htm) |
| Tyres | 23.5×7.5-10 nose, 37×11.5-18 main | secondary listings |

## Engineering estimates

Everything below was chosen or calculated for this project. Comments in the source mark the values with `ESTIMATE`.

- **Aerodynamics** (`src/sim/aero.ts`): lift from the published planform with potential and vortex lift plus a separated-flow branch; drag from wetted area, induced drag and transonic wave drag; stability derivatives by component build-up and from published trends of comparable fighters. Calibrated so that the results land near public performance statements.
- **Mass properties**: centre of gravity travel, inertia tensor (radii of gyration typical for the class).
- **Engine** (`src/sim/engine.ts`): dry thrust share 72 %, thrust against altitude and Mach number, spool times, fuel flow, temperatures, nozzle schedule, afterburner staging, start sequence times.
- **Flight control laws** (`src/sim/fcs.ts`): an original design. Stick commands load factor or angle of attack and roll rate; dynamic inversion and weighted allocation distribute the demand over stabilators, ailerons, flaperons, rudders and vectoring. Limits of 9 g and roll rates are typical values for the class. The limit of 21 degrees angle of attack with the landing gear out is our own choice.
- **Actuators**: travel and rate limits typical of electro-hydraulic fighter actuators.
- **Landing gear**: strut and tyre data for wheels of this size, collapse loads.
- **Systems and displays**: electrics, hydraulics, auxiliary power, start sequence, display formats and symbols are plausible originals. They are not copies of the real pages.
- **Obstacle-free approaches**: clear zones and the 1:50 surface in front of the runways follow general civil and military practice, not a particular regulation.
- **Pilot**: g-tolerance model with typical values for a trained pilot with a g-suit.

### What the model achieves

Results of the automated tests and probes, for comparison with the public statements above:

| | Simulator |
|---|---|
| Military power at 12,200 m | Mach 1.80 |
| Afterburner at 15,240 m | Mach 2.23 |
| Sea level | Mach 1.05 dry, Mach 1.26 with afterburner |
| Afterburner take-off, full fuel | about 300 m ground roll, lift-off near 150 KCAS |
| Peak load factor | 9.3 g |
| Sustained angle of attack | above 60° with vectoring |

## Methods from the literature

- Sky: S. Hillaire, *A Scalable and Production Ready Sky and Atmosphere Rendering Technique*, 2020.
- Clouds: ray marching with multiple-scattering octaves after M. Wrenninge and others; layered noise shaping in the style of A. Schneider's published talks.
- Sea: JONSWAP spectrum with fetch-limited growth; FFT synthesis after J. Tessendorf; mean reflectance after E. Bruneton and others, 2010; share of whitecaps after E. C. Monahan and I. O'Muircheartaigh, 1980.
- Terrain gullies: cellular erosion noise after an idea by C. John.
- Tone curve: fitted ACES RRT and ODT by S. Hill.
- Atmosphere: International Standard Atmosphere 1976. Turbulence: Dryden forms of MIL-F-8785C.
- Contrails: Schmidt-Appleman criterion.

## The world

The continent, Solana Bay, Cape Halcyon and every other place are fictional and generated by the tools in `tools/world`. No map data, satellite imagery or assets of other games were used. The unit markings on the aircraft are invented; the national insignia is the public low-visibility star and bar.

## Lettering

All fonts are under the SIL Open Font License; the copyright lines are in [public/licenses.txt](../public/licenses.txt).

- Interface, displays and HUD: Saira, B612 and B612 Mono.
- Signs in the city: Bebas Neue, Oswald, Righteous, Playfair Display and Pacifico, drawn once into a small distance-field map by `tools/city/signs.py`. The names of shops, hotels and offices are invented.
