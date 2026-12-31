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
- **Clearances on the ground**: aircraft of every size have at least 4.5 m of room beside them on their way to a stand, a common value for medium-sized aircraft.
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

## Photographs

Exhaust and condensation were built from photographs of the real aircraft on Wikimedia Commons: shape, colour, brightness and transparency of the jet, where cloud begins on the wing, how it frays, what the cone near the speed of sound looks like. They were only looked at. No part of them is in the simulator. Films could not be studied: a search on Wikimedia Commons found none, and other sites could not be reached from this environment.

Afterburner, by day, at dusk and at night, from the side, from behind, from below, on take-off and in fast turns:

- [F22 Raptor - Afterburner (4811646812)](https://commons.wikimedia.org/wiki/File:F22_Raptor_-_Afterburner_%284811646812%29.jpg), Mark Kent, CC BY-SA 2.0
- [F-22 Raptor afterburner](https://commons.wikimedia.org/wiki/File:F-22_Raptor_afterburner.jpg), Kogo, GFDL
- [F22 Raptour - Afterburner (4811066201)](https://commons.wikimedia.org/wiki/File:F22_Raptour_-_Afterburner_%284811066201%29.jpg), Mark Kent, CC BY-SA 2.0
- [F22 Raptour - Afterburner 2 (4811066551)](https://commons.wikimedia.org/wiki/File:F22_Raptour_-_Afterburner_2_%284811066551%29.jpg), Mark Kent, CC BY-SA 2.0
- [F22 Raptour - Afterburner 3 (4811691574)](https://commons.wikimedia.org/wiki/File:F22_Raptour_-_Afterburner_3_%284811691574%29.jpg), Mark Kent, CC BY-SA 2.0
- [F22 Raptour - Afterburner 4 (4811067345)](https://commons.wikimedia.org/wiki/File:F22_Raptour_-_Afterburner_4_%284811067345%29.jpg), Mark Kent, CC BY-SA 2.0
- [F-22 Raptor Captivates Crowds at Cold Lake Airshow (9876715)](https://commons.wikimedia.org/wiki/File:F-22_Raptor_Captivates_Crowds_at_Cold_Lake_Airshow_%289876715%29.jpg), U.S. Department of Defense, public domain
- [F-22 Raptor Captivates Crowds at Cold Lake Airshow (9876716)](https://commons.wikimedia.org/wiki/File:F-22_Raptor_Captivates_Crowds_at_Cold_Lake_Airshow_%289876716%29.jpg), U.S. Department of Defense, public domain
- [US Navy 050514-N-0295M-014](https://commons.wikimedia.org/wiki/File:US_Navy_050514-N-0295M-014_A_U.S._Air_Force_F-A-22_Raptor_climbs_into_the_air_in_afterburner_as_it_takes_flight_prior_to_the_U.S._Air_Force_Heritage_Flight_at_the_2005_Air_Power_over_Hampton_Roads_air_show.jpg), U.S. Navy, public domain
- [F-22F119](https://commons.wikimedia.org/wiki/File:F-22F119.JPG), U.S. Air Force, public domain
- [160411-F-DY859-368 (25916313854)](https://commons.wikimedia.org/wiki/File:160411-F-DY859-368_%2825916313854%29.jpg), Alex Echols, U.S. Air Force, public domain
- [High speed turn with afterburners on and vapor burning off (7674476580)](https://commons.wikimedia.org/wiki/File:High_speed_turn_with_afterburners_on_and_vapor_burning_off_%287674476580%29.jpg), Frank Kovalchek, CC BY 2.0
- [F22afterburneratAirventure](https://commons.wikimedia.org/wiki/File:F22afterburneratAirventure.jpg), see the page, CC BY-SA 4.0
- [A F-22 Raptor performs a vertical take off (33048702564)](https://commons.wikimedia.org/wiki/File:A_F-22_Raptor_performs_a_vertical_take_off_%2833048702564%29.jpg), Cody Miller, U.S. Air Force, public domain
- [Cope Taufan 140610-F-XT249-190](https://commons.wikimedia.org/wiki/File:Cope_Taufan_140610-F-XT249-190.jpg), Jason Robertson, U.S. Air Force, public domain
- [130302-F-MQ656-290 (8525076463)](https://commons.wikimedia.org/wiki/File:130302-F-MQ656-290_%288525076463%29.jpg), U.S. Pacific Air Forces, CC BY 2.0
- [F-22 Raptor 422d Test and Evaluation Squadron (16109985899)](https://commons.wikimedia.org/wiki/File:F-22_Raptor_422d_Test_and_Evaluation_Squadron_%2816109985899%29.jpg), Tomás Del Coro, CC BY-SA 2.0
- [F22 Raptor - RIAT 2017 (35649567534)](https://commons.wikimedia.org/wiki/File:F22_Raptor_-_RIAT_2017_%2835649567534%29.jpg), Airwolfhound, CC BY-SA 2.0
- [Lockheed Martin F-22 Raptor (20082469931)](https://commons.wikimedia.org/wiki/File:Lockheed_Martin_F-22_Raptor_%2820082469931%29.jpg), wallycacsabre, CC BY 2.0
- [F-22 Raptor flies over Nellis AFB (24834689820)](https://commons.wikimedia.org/wiki/File:F-22_Raptor_flies_over_Nellis_AFB_%2824834689820%29.jpg), U.S. Air Force, public domain

Condensation over the wings, vortices and vapour cones:

- [USS John C. Stennis Participates in Northern Edge 2009 DVIDS182637](https://commons.wikimedia.org/wiki/File:USS_John_C._Stennis_Participates_in_Northern_Edge_2009_DVIDS182637.jpg), U.S. Navy, public domain
- [F-22 Raptor in condensation as it departs Tinian](https://commons.wikimedia.org/wiki/File:F-22_Raptor_in_condensation_as_it_departs_Tinian.jpg), Hailey Staker, U.S. Air Force, public domain
- [F-22 Raptor Demonstration Team during the Air Power over Hampton Roads air show](https://commons.wikimedia.org/wiki/File:F-22_Raptor_Demonstration_Team_during_the_Air_Power_over_Hampton_Roads_air_show.jpg), Chloe Shanes, U.S. Air Force, public domain
- [This looks like something out of Star Wars (7674499318)](https://commons.wikimedia.org/wiki/File:This_looks_like_something_out_of_Star_Wars_%287674499318%29.jpg), Frank Kovalchek, CC BY 2.0
- [Cool shot of an F-22 Raptor with vapor burnoff (7674481990)](https://commons.wikimedia.org/wiki/File:Cool_shot_of_an_F-22_Raptor_with_vapor_burnoff_%287674481990%29.jpg), Frank Kovalchek, CC BY 2.0
- [Something I will never tire of watching or listening to (7674502244)](https://commons.wikimedia.org/wiki/File:Something_I_will_never_tire_of_watching_or_listening_to_%287674502244%29.jpg), Frank Kovalchek, CC BY 2.0
- [Wow - I love this shot! The F-22 was probably a mile away (7674489440)](https://commons.wikimedia.org/wiki/File:Wow_-_I_love_this_shot%21_The_F-22_was_probably_a_mile_away_%287674489440%29.jpg), Frank Kovalchek, CC BY 2.0
- [RIAT 2016 (28204767046)](https://commons.wikimedia.org/wiki/File:RIAT_2016_%2828204767046%29.jpg), Rob Schleiffert, CC BY-SA 2.0
- [F22 Raptor - RIAT 2016 (28422712746)](https://commons.wikimedia.org/wiki/File:F22_Raptor_-_RIAT_2016_%2828422712746%29.jpg), Airwolfhound, CC BY-SA 2.0
- [Lockheed Martin F-22A Raptor 10 (4816647882)](https://commons.wikimedia.org/wiki/File:Lockheed_Martin_F-22A_Raptor_10_%284816647882%29.jpg), Ronnie Macdonald, CC BY 2.0
- [F-22 Raptor vapor trails](https://commons.wikimedia.org/wiki/File:F-22_Raptor_vapor_trails.jpg), Jason R. Williams, U.S. Navy, public domain

## Skyscrapers and the international airport

The towers of the city and Meridian International are designs of our own. Dimensions and principles of construction come from published descriptions; shapes were not copied, and no picture, plan or map is part of the simulator.

| What was looked up | What it was used for | Seen in |
|---|---|---|
| Panorama Tower 265 m with 85 floors, Brickell Flatiron about 213 to 224 m with 64 to 65 floors, One Thousand Museum 216 m with 62 floors, 830 Brickell 724 ft with 55 to 57 floors | heights and storeys of the business district and of the towers along the bay | CTBUH: [Panorama Tower](https://www.skyscrapercenter.com/building/panorama-tower/781), [Brickell Flatiron](https://www.skyscrapercenter.com/building/brickell-flatiron/959), [830 Brickell](https://www.skyscrapercenter.com/building/830-brickell-avenue/32325) |
| Sunny Isles Beach: Porsche Design Tower 195 m, Residences by Armani Casa 195 m, Jade Signature 194 m | apartment towers along the ocean front | CTBUH: [Sunny Isles Beach](https://skyscrapercenter.com/city/sunny-isles-beach), [Residences by Armani Casa](https://www.skyscrapercenter.com/building/residences-by-armani-casa/18097) |
| One World Trade Center: eight tall isosceles triangles, an octagon at mid-height, base 200 ft square and 186 ft tall, panes of clear low-E glass 5 x 13 ft | geometry of the faceted towers, size of their panes | [ENR](https://www.enr.com/articles/37887-best-officeretailmixed-use-the-western-hemispheres-tallest-building), [Architectural Record](https://www.architecturalrecord.com/articles/7991-one-world-trade-center), [CTBUH](https://www.skyscrapercenter.com/building/one-world-trade-center/98) |
| Dubai Marina: Marina 101 about 425 m, Princess Tower about 414 m, Cayan Tower about 306 m with a turn of 90° | how much the heights within one cluster differ, twisted shafts | CTBUH: [Marina 101](https://skyscrapercenter.com/building/marina-101/207), [Cayan Tower](https://www.skyscrapercenter.com/building/cayan-tower/464) |
| Miami International Airport: runways of 13,016, 10,506, 9,355 and 8,600 ft, 150 and 200 ft wide; a terminal in the shape of a U with six concourses and some 130 gates; 3,230 acres west of downtown | scale and arrangement of runways, terminal and gates, distance from the city | [Facts at a glance](https://www.miami-airport.com/library/pdfdoc/facts_at_a_glance.pdf), [SKYbrary](https://skybrary.aero/airports/kmia), [OurAirports](https://ourairports.com/airports/KMIA/runways.html) |

One photograph was looked at closely, for the proportions of aprons, piers and car parks: [Aerial view of Miami International Airport in 2026](https://commons.wikimedia.org/wiki/File:Aerial_view_of_Miami_International_Airport_in_2026.jpg), Quintin Soloviev, CC BY 4.0. More could not be studied from this environment: Wikimedia Commons turns automated downloads away, the other sites are out of reach, and neither aerial films nor pictures of other games were available. What is not in the table, such as mullions, balconies, roofs, jet bridges and equipment, follows general knowledge of how such things are built.

Markings, lights and signs of the airport follow the common international patterns (ICAO Annex 14, FAA AC 150/5340-1 and 150/5345-46) as far as they are generally known; the documents themselves were not consulted, so details such as exact widths of lines are estimates.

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
