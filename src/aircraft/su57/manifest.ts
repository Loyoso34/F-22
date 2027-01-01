import type { Manifest } from '../parts';

type P3 = [number, number, number];
/** What the asset pipeline writes about the Su-57 on top of the common part, see tools/aircraft/su57/export.py. Lengths in metres in the axes of the model, angles in degrees. */
export interface Manifest57 extends Manifest {
  /** the drawing the model was built from is this much smaller, and its origin lies `sref` behind the nose and `zref` above its datum */
  scale: number;
  sref: number;
  zref: number;
  gear: Manifest['gear'] & {
    ng_pivot: P3;
    ng_fold: number;
    ng_slide: number;
    mg_pivot: P3;
    mg_fold: number;
    mg_slide: number;
    /** the strut, from the hinge to the axle */
    mg_dir: P3;
    /** further turn of the wheel on its way up */
    mg_twist: number;
    mg_twist_axis: P3;
    /** the axle turns on the end of the strut, this far inboard of the wheel's middle */
    mg_offset: number;
    /** folding braces, leg down: joint on the airframe, middle joint, joint on the leg; direction in which the middle joint breaks */
    ng_brace: P3[];
    mg_brace: P3[];
    brace_pole: P3;
    doors: Record<string, number>;
  };
  /** starboard nozzle: point it turns about, direction of its axis at rest, direction in which its end moves, axis it turns about */
  nozzle: Manifest['nozzle'] & { pivot: P3; dir: P3; plane: P3; axis: P3; flaps: number; length: number; exit_r: number };
  hood: { slide: P3 };
  /** shoulder, elbow and hand of the pilot at rest */
  arms: Record<'r' | 'l', [P3, P3, P3]>;
  /** pivots of the throttle levers and of the stick */
  throttle: P3;
  stick: P3;
  /** where the markings lie in the line map: rows with the first column of each style; column, width, reach in metres and size of the stars */
  marks: { rows: [number, [string, number][]][]; stars: Record<string, [number, number, number, number]>; spread: number; size: number };
  /** the camouflage map: size of its cells along and across the aircraft and on the fins, and where the faces of the fins lie in it */
  camo: {
    cs: number;
    cy: number;
    cf: number;
    w: number;
    h: number;
    fin_x: number;
    fin_s0: number;
    rows: Record<'foR' | 'foL' | 'fiR' | 'fiL', number>;
    fin_y: number;
    fin_z: number;
    fin_e: P3;
  };
}
