/** Writes part matrices of the aircraft in clean flight, gear up, for tools/ui/icon.py. usage, from the repository root: node tools/dev/run.mjs tools/ui/pose.ts <outDir> */
import { readFileSync, writeFileSync } from 'node:fs';
import { PartRig } from '../../src/aircraft/parts';
import type { Manifest } from '../../src/aircraft/parts';
import { CH, newSnapshot } from '../../src/sim/snapshot';

const rig = new PartRig(JSON.parse(readFileSync('tools/aircraft/out/aircraft.json', 'utf8')) as Manifest),
  v = newSnapshot();
v[CH.nozL] = v[CH.nozR] = 0.35;
v[CH.stabL] = v[CH.stabR] = -0.03;
v[CH.levL] = v[CH.levR] = 0.8;
rig.update(v, { sw: {}, head: { yaw: 0, pitch: 0, roll: 0 }, press: {} }, 0);
writeFileSync(process.argv[2] + '/pose.json', JSON.stringify([...rig.m]));
