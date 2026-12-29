/** The free camera: where every flight starts, and that it keeps its place while the aircraft points straight up or down. */
import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { PRESETS, cameraOf } from '../src/app/presets';
import { CAMERAS, CameraRig } from '../src/camera/rig';
import { DEG } from '../src/core/math';
import { CH, newSnapshot } from '../src/sim/snapshot';

const world = { ground: () => 0, blocked: () => false, observer: () => {} };
const flying = (heading: number, pitch: number) => {
  const v = newSnapshot(),
    q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * DEG, -heading * DEG, 0, 'YXZ'));
  v[CH.y] = 3000;
  v[CH.tas] = 200;
  v[CH.nz] = 1;
  [v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]] = q.toArray();
  return v;
};
/** Compass bearing from the aircraft to the camera. */
const bearing = (r: CameraRig) => Math.atan2(r.pos[0], -r.pos[2]) / DEG;
const turn = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

it('starts every flight with the free camera, and goes on with the one in use when a flight was left', () => {
  expect(PRESETS.map(cameraOf)).toEqual(PRESETS.map(() => 'orbit'));
  expect(cameraOf({ ...PRESETS[0], camera: 'cockpit' })).toBe('cockpit');
  expect(new Set(CAMERAS).size).toBe(9);
});

it('stands behind the aircraft at the start and holds still until a finger moves it', () => {
  const r = new CameraRig(world),
    v = flying(70, 0);
  r.mode = 'orbit';
  r.drag(0.05, 0.02); // a finger that lets go while the view still turns
  r.set('orbit', true);
  r.straight();
  for (let i = 0; i < 180; i++) r.update(v, 1 / 60);
  expect(turn(bearing(r), 250)).toBeLessThan(0.5);
  expect(r.orbitYaw).toBe(0);
  r.looking = true;
  r.drag(0.5, 0);
  r.looking = false;
  for (let i = 0; i < 600; i++) r.update(v, 1 / 60);
  // it goes where it is turned to, runs on a little and does not swing back
  expect(turn(bearing(r), 250)).toBeGreaterThan(28);
});

it.each([
  ['climb', 1],
  ['dive', -1],
])('keeps its side in a vertical %s', (_, s) => {
  const r = new CameraRig(world);
  r.set('orbit', true);
  let most = 0;
  for (let i = 0; i < 900; i++) {
    r.update(flying(70, s * (60 + 28.5 * Math.sin((Math.min(i, 720) / 720) * Math.PI))), 1 / 60);
    most = Math.max(most, turn(bearing(r), 250));
  }
  expect(most).toBeLessThan(2);
});
