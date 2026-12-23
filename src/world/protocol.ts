import type { WorldData } from './shape';

/** Messages between the main thread and the world workers. */
export interface TileJob {
  kind: 'tile';
  id: number;
  x0: number;
  z0: number;
  size: number;
}
/** Terrain shadow heights around a point for a light direction (two nested maps). */
export interface ShadeJob {
  kind: 'shade';
  id: number;
  cx: number;
  cz: number;
  dx: number;
  dz: number;
  tan: number;
  sizes: [number, number];
}
export interface DetailJob {
  kind: 'detail';
  id: number;
}
export interface FieldJob {
  kind: 'field';
  id: number;
  field: string;
}
export interface ChartJob {
  kind: 'chart';
  id: number;
  level: number;
}
export type Job = TileJob | ShadeJob | DetailJob | FieldJob | ChartJob | ExtraJob;
/** Jobs contributed by other modules (city chunks, vegetation, clouds). */
export interface ExtraJob {
  kind: 'chunk' | 'cloud' | 'trees' | 'leaves' | 'road' | 'bridge' | 'skyline';
  id: number;
  [k: string]: unknown;
}
export interface InitMsg {
  kind: 'init';
  files: Record<string, Uint8Array>;
}
export interface TileResult {
  id: number;
  heights: Float32Array;
  maps: Uint8Array;
  lo: number;
  hi: number;
  sea: boolean;
  land: boolean;
  ms: number;
}
export interface WorldFiles {
  'terrain.json': Uint8Array;
  'macro.rdt': Uint8Array;
  'metro.rdt': Uint8Array;
  'canyon.rdt': Uint8Array;
  'biome.rdt': Uint8Array;
  'blocks.rdt': Uint8Array;
  'rivers.bin': Uint8Array;
}
export const WORLD_FILES = [
  'terrain.json',
  'macro.rdt',
  'metro.rdt',
  'canyon.rdt',
  'biome.rdt',
  'blocks.rdt',
  'rivers.bin',
] as const;
export async function decodeWorld(f: Record<string, Uint8Array>): Promise<WorldData> {
  const { decodeRdt } = await import('../core/rdt');
  const [macro, metro, canyon, biome] = await Promise.all([
      decodeRdt(f['macro.rdt']),
      decodeRdt(f['metro.rdt']),
      decodeRdt(f['canyon.rdt']),
      decodeRdt(f['biome.rdt']),
    ]),
    blocks = f['blocks.rdt'] ? await decodeRdt(f['blocks.rdt']) : undefined;
  return {
    macro,
    metro,
    canyon,
    biome,
    blocks,
    rivers: f['rivers.bin'].slice(),
    meta: JSON.parse(new TextDecoder().decode(f['terrain.json'])),
  };
}
