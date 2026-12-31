/**
 * What the facades of the towers are made of. A facade is a grid of storeys and bays: slab edges and uprights lie in its outer face, and
 * between them the glass stands further back, from a few centimetres for a curtain wall to a whole balcony. The shader (../facade.ts) works
 * all of it out for every pixel, with the depth of balconies and reveals, and the generators need the same numbers for the parts they model.
 * No three.js here: the world worker reads this, too.
 */
type RGB = readonly [number, number, number];
export interface Recipe {
  /** height of a storey and width of a bay, from one upright to the next */
  fh: number;
  bay: number;
  /** height of the slab edge or ledge and width of the upright in the outer face */
  slab: number;
  pier: number;
  /** how far the glass stands behind the outer face */
  deep: number;
  /** height of a glass balustrade in the outer face */
  rail: number;
  /** width of a pane, of the bar between two, and height of a transom above the floor, 0 without; storeys above 12 m have one that often */
  pane: number;
  bar: number;
  mid: number;
  /** share of a storey with opaque panels behind the glass, from the slab upwards */
  span: number;
  /** mirror reflection of the glass, looked at square on */
  f1: number;
  /** width of a room, negative in homes and hotels, 0 behind glass that is lit as a whole at night; from 18 to 35 m a public hall */
  room: number;
  /** what is seen through the glass by day, on average */
  tint: RGB;
  /** bars of the windows */
  frame: RGB;
  /** outer face: 0 painted metal, plaster or concrete, 1 bare metal, 2 natural stone in panels, 3 louvres, 4 planted */
  face: number;
  rough: number;
  /** a mechanical floor every so many storeys, 0 without */
  every: number;
  /** every so many uprights a wide one, and its width */
  mega: number;
  megaW: number;
  /** by how much of a bay the uprights move from one storey to the next */
  shift: number;
}
const base: Recipe = {
  fh: 4,
  bay: 1.5,
  slab: 0.07,
  pier: 0.06,
  deep: 0.07,
  rail: 0,
  pane: 1.5,
  bar: 0,
  mid: 0,
  span: 0.2,
  f1: 0.2,
  room: 6,
  tint: [0.05, 0.062, 0.072],
  frame: [0.3, 0.31, 0.32],
  face: 0,
  rough: 0.4,
  every: 0,
  mega: 0,
  megaW: 0,
  shift: 0,
};
const list: [string, Partial<Recipe>][] = [
  // ---- offices: curtain walls
  ['CLEAR', { f1: 0.15, tint: [0.064, 0.074, 0.078], span: 0.16, pier: 0.05, slab: 0.05 }],
  ['SILVER', { f1: 0.32, tint: [0.045, 0.058, 0.07], fh: 4.1, span: 0.22, every: 17 }],
  ['AQUA', { f1: 0.21, tint: [0.034, 0.075, 0.08], span: 0.2, slab: 0.1 }],
  ['OCEAN', { f1: 0.27, tint: [0.02, 0.046, 0.075], fh: 4.05, span: 0.24, bay: 1.6, pane: 1.6, every: 14 }],
  ['GREY', { f1: 0.23, tint: [0.052, 0.058, 0.066], span: 0.2, pier: 0.09, slab: 0.1, frame: [0.09, 0.092, 0.095] }],
  // fins and ledges
  [
    'BRONZE',
    { f1: 0.2, tint: [0.062, 0.046, 0.032], deep: 0.36, pier: 0.09, slab: 0.12, span: 0.22, face: 1, rough: 0.42 },
  ],
  ['FIN', { f1: 0.21, tint: [0.036, 0.05, 0.062], deep: 0.5, pier: 0.13, slab: 0.09, span: 0.16, rough: 0.5 }],
  [
    'FINWIDE',
    {
      f1: 0.22,
      tint: [0.03, 0.044, 0.056],
      bay: 3,
      deep: 0.62,
      pier: 0.24,
      slab: 0.14,
      span: 0.18,
      pane: 1.5,
      bar: 0.05,
      rough: 0.5,
    },
  ],
  [
    'LEDGE',
    {
      f1: 0.2,
      tint: [0.034, 0.05, 0.058],
      bay: 9,
      slab: 0.4,
      pier: 0.02,
      deep: 0.62,
      pane: 1.5,
      bar: 0.05,
      span: 0.1,
      rough: 0.5,
    },
  ],
  // frames of white precast concrete, travertine, limestone and black steel
  [
    'GRID',
    { fh: 3.9, bay: 3, slab: 0.72, pier: 0.62, deep: 0.55, pane: 1.2, bar: 0.05, span: 0, f1: 0.14, rough: 0.8 },
  ],
  [
    'STONE',
    {
      fh: 3.9,
      bay: 2.6,
      slab: 1.02,
      pier: 0.86,
      deep: 0.42,
      pane: 1.74,
      bar: 0.05,
      span: 0,
      f1: 0.13,
      face: 2,
      rough: 0.82,
      tint: [0.05, 0.05, 0.047],
      frame: [0.09, 0.07, 0.05],
    },
  ],
  [
    'TALLGRID',
    {
      fh: 8,
      bay: 4.4,
      slab: 0.85,
      pier: 0.8,
      deep: 0.8,
      pane: 1.2,
      bar: 0.05,
      mid: 3.35,
      span: 0,
      f1: 0.15,
      face: 2,
      rough: 0.8,
      frame: [0.07, 0.06, 0.05],
    },
  ],
  [
    'STEEL',
    {
      fh: 4,
      bay: 4.8,
      slab: 0.55,
      pier: 0.42,
      deep: 0.38,
      pane: 1.45,
      bar: 0.05,
      span: 0,
      f1: 0.17,
      face: 1,
      rough: 0.45,
      frame: [0.04, 0.042, 0.045],
      tint: [0.045, 0.048, 0.05],
    },
  ],
  [
    'WEAVE',
    {
      fh: 4,
      bay: 3,
      slab: 0.1,
      pier: 0.95,
      deep: 0.24,
      pane: 1.03,
      bar: 0.04,
      f1: 0.22,
      shift: 0.5,
      face: 1,
      rough: 0.4,
      span: 0.12,
    },
  ],
  [
    'PINSTRIPE',
    {
      fh: 4,
      bay: 6,
      slab: 0.08,
      pier: 1.5,
      deep: 0.3,
      pane: 1.5,
      bar: 0.06,
      f1: 0.2,
      span: 0.18,
      face: 1,
      rough: 0.45,
    },
  ],
  // ---- homes and hotels
  [
    'CONDO',
    {
      fh: 3.3,
      bay: 9.6,
      slab: 0.26,
      pier: 0.18,
      deep: 2,
      rail: 1.1,
      pane: 1.6,
      bar: 0.05,
      span: 0,
      f1: 0.13,
      room: -4.8,
      tint: [0.05, 0.06, 0.063],
      rough: 0.7,
    },
  ],
  [
    'VERANDA',
    {
      fh: 3.4,
      bay: 13.6,
      slab: 0.28,
      pier: 0.2,
      deep: 2.7,
      rail: 1.1,
      pane: 1.7,
      bar: 0.05,
      span: 0,
      f1: 0.14,
      room: -6.8,
      tint: [0.045, 0.058, 0.064],
      rough: 0.7,
    },
  ],
  [
    'RIBBON',
    {
      fh: 3.35,
      bay: 11.2,
      slab: 1.18,
      pier: 0.02,
      deep: 1.7,
      pane: 1.6,
      bar: 0.05,
      span: 0,
      f1: 0.15,
      room: -5.6,
      rough: 0.55,
      tint: [0.045, 0.055, 0.06],
    },
  ],
  [
    'BAYS',
    {
      fh: 3.3,
      bay: 7.2,
      slab: 0.26,
      pier: 2.3,
      deep: 1.6,
      rail: 1.1,
      pane: 1.63,
      bar: 0.05,
      span: 0,
      f1: 0.12,
      room: -7.2,
      rough: 0.75,
    },
  ],
  [
    'LOGGIA',
    {
      fh: 3.2,
      bay: 4.4,
      slab: 0.4,
      pier: 0.4,
      deep: 1.25,
      rail: 1.05,
      pane: 2,
      bar: 0.06,
      span: 0,
      f1: 0.12,
      room: -4.4,
      rough: 0.78,
      tint: [0.05, 0.053, 0.052],
    },
  ],
  [
    'FLUSH',
    {
      fh: 3.3,
      bay: 6.4,
      slab: 0.32,
      pier: 0.05,
      deep: 0.16,
      pane: 1.6,
      bar: 0.05,
      span: 0,
      f1: 0.17,
      room: -6.4,
      rough: 0.6,
      tint: [0.045, 0.06, 0.066],
    },
  ],
  [
    'HOTEL',
    {
      fh: 3.2,
      bay: 4.2,
      slab: 0.62,
      pier: 1.15,
      deep: 0.34,
      pane: 1.02,
      bar: 0.05,
      span: 0,
      f1: 0.13,
      room: -4.2,
      face: 2,
      rough: 0.8,
      tint: [0.05, 0.05, 0.047],
    },
  ],
  // ---- special floors
  ['LOUVRE', { fh: 4, bay: 3, slab: 4, pier: 3, deep: 0, face: 3, rough: 0.55 }],
  [
    'SCREEN',
    {
      fh: 3.1,
      bay: 0.62,
      slab: 0.1,
      pier: 0.2,
      deep: 0.55,
      pane: 9,
      span: 0,
      f1: 0.02,
      room: 9,
      face: 1,
      rough: 0.5,
      tint: [0.02, 0.019, 0.017],
    },
  ],
  ['GREEN', { fh: 3.1, bay: 3, slab: 3.1, pier: 3, deep: 0, face: 4, rough: 0.95 }],
  [
    'LOBBY',
    {
      fh: 8,
      bay: 6,
      slab: 0.3,
      pier: 0.32,
      deep: 0.5,
      pane: 2,
      bar: 0.07,
      mid: 3.4,
      span: 0,
      f1: 0.09,
      room: 12,
      tint: [0.1, 0.09, 0.075],
      frame: [0.2, 0.2, 0.2],
      rough: 0.4,
    },
  ],
  [
    'LANTERN',
    {
      fh: 4,
      bay: 3,
      slab: 0.1,
      pier: 0.1,
      deep: 0.1,
      pane: 1.5,
      bar: 0.05,
      span: 0,
      f1: 0.1,
      room: 0,
      tint: [0.11, 0.12, 0.125],
      rough: 0.4,
    },
  ],
  [
    'HALL',
    {
      fh: 6,
      bay: 4.5,
      slab: 0.22,
      pier: 0.22,
      deep: 0.5,
      pane: 1.5,
      bar: 0.06,
      mid: 3,
      span: 0,
      f1: 0.11,
      room: 18,
      tint: [0.085, 0.088, 0.085],
      rough: 0.4,
    },
  ],
  // walls without windows: stone in panels, and plaster or metal with a joint at every storey
  ['CLAD', { fh: 4, bay: 3, slab: 4, pier: 3, deep: 0, face: 2, rough: 0.8 }],
  ['WALL', { fh: 3.3, bay: 6, slab: 3.3, pier: 6, deep: 0, rough: 0.75 }],
  // end walls of slabs: plaster with a slot of windows from bottom to top every few metres
  [
    'ENDS',
    {
      fh: 3.3,
      bay: 5.4,
      slab: 0.5,
      pier: 4.1,
      deep: 0.34,
      pane: 1.3,
      bar: 0,
      span: 0,
      f1: 0.13,
      room: -5.4,
      rough: 0.75,
      tint: [0.05, 0.053, 0.052],
    },
  ],
  // the same with one broad strip of glass where the corridors end
  [
    'SPINE',
    {
      fh: 3.3,
      bay: 9,
      slab: 0.3,
      pier: 6.4,
      deep: 0.55,
      pane: 1.3,
      bar: 0.05,
      span: 0,
      f1: 0.15,
      room: 9,
      rough: 0.75,
      tint: [0.05, 0.058, 0.062],
    },
  ],
  // two storeys of glass between white bands: penthouses and halls on roofs
  [
    'TALLPANE',
    {
      fh: 3.6,
      bay: 4.8,
      slab: 0.3,
      pier: 0.08,
      deep: 0.3,
      pane: 2.4,
      bar: 0.05,
      span: 0,
      f1: 0.12,
      room: -9.6,
      tint: [0.075, 0.075, 0.07],
      frame: [0.06, 0.06, 0.06],
    },
  ],
  // glass alone: wind barriers and the inner side of glass crowns
  [
    'PANE',
    {
      fh: 40,
      bay: 1.6,
      slab: 0.05,
      pier: 0.05,
      deep: 0.02,
      pane: 1.6,
      span: 0,
      f1: 0.08,
      room: 40,
      tint: [0.12, 0.13, 0.13],
      rough: 0.4,
    },
  ],
  // ---- airport terminals: gate lounges one storey high, and halls as high as their wall, with a transom every three metres
  [
    'GATE',
    {
      fh: 7.2,
      bay: 9,
      slab: 0.3,
      pier: 0.3,
      deep: 0.55,
      pane: 1.5,
      bar: 0.07,
      mid: 3.3,
      span: 0,
      f1: 0.1,
      room: 27,
      tint: [0.085, 0.092, 0.09],
      frame: [0.55, 0.56, 0.56],
      rough: 0.4,
    },
  ],
  [
    'ATRIUM',
    {
      fh: 40,
      bay: 9,
      slab: 0.3,
      pier: 0.34,
      deep: 0.6,
      pane: 1.5,
      bar: 0.07,
      mid: 3,
      span: 0,
      f1: 0.1,
      room: 27,
      tint: [0.085, 0.092, 0.09],
      frame: [0.55, 0.56, 0.56],
      rough: 0.4,
    },
  ],
  // bare storeys of a tower that is still going up, as one sees them from afar
  [
    'RAW',
    {
      bay: 7.6,
      slab: 0.3,
      pier: 0.85,
      deep: 3.2,
      pane: 7.6,
      span: 0,
      f1: 0.01,
      room: 7.6,
      tint: [0.045, 0.043, 0.04],
      frame: [0.2, 0.2, 0.19],
      rough: 0.85,
    },
  ],
];
export const RECIPES: readonly Recipe[] = list.map(([, r]) => ({ ...base, ...r }));
type Name =
  | 'CLEAR'
  | 'SILVER'
  | 'AQUA'
  | 'OCEAN'
  | 'GREY'
  | 'BRONZE'
  | 'FIN'
  | 'FINWIDE'
  | 'LEDGE'
  | 'GRID'
  | 'STONE'
  | 'TALLGRID'
  | 'STEEL'
  | 'WEAVE'
  | 'PINSTRIPE'
  | 'CONDO'
  | 'VERANDA'
  | 'RIBBON'
  | 'BAYS'
  | 'LOGGIA'
  | 'FLUSH'
  | 'HOTEL'
  | 'LOUVRE'
  | 'SCREEN'
  | 'GREEN'
  | 'LOBBY'
  | 'LANTERN'
  | 'CLAD'
  | 'WALL'
  | 'ENDS'
  | 'SPINE'
  | 'HALL'
  | 'TALLPANE'
  | 'PANE'
  | 'GATE'
  | 'ATRIUM'
  | 'RAW';
/** Numbers of the recipes by name, as they stand in the vertices. */
export const RX = Object.fromEntries(list.map(([n], i) => [n, i])) as Record<Name, number>;
/** Vectors of four numbers each recipe takes in the shader. */
export const RECIPE_N = 6;
export const recipeData = (): number[][] =>
  RECIPES.flatMap((r) => [
    [r.fh, r.bay, r.slab, r.pier],
    [r.deep, r.rail, r.pane, r.bar],
    [r.mid, r.span, r.f1, r.room],
    [...r.tint, r.face],
    [...r.frame, r.rough],
    [r.every, r.mega, r.megaW, r.shift],
  ]);
/** Balconies are modelled where the outer face stands this far in front of the glass or more. */
export const OPEN = 1;
/** Modelled decks reach this much further in than the glass. */
export const REACH = 0.14;
