/** What the glass of the towers mirrors of the city around it: the neighbours, the ground, the bay. */
import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { dataTexture } from '../render/gpu';
import type { Lighting } from '../render/lighting';
import {
  Break,
  If,
  Loop,
  abs,
  exp,
  float,
  floor,
  int,
  ivec2,
  max,
  min,
  mix,
  normalize,
  pow,
  saturate,
  select,
  smoothstep,
  step,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { WorkerPool } from '../world/pool';
import { stripe } from './patterns';
import { FLOOR, STEP, TOWN } from './towers/town';

interface Around {
  map: Uint8Array;
  ground: Uint8Array;
}
/** Squares of the street grid that a mirrored view crosses at most before it is taken to end in the open. */
const STEPS = 6;
/** Height of the streets above the sea. */
const STREET = 3;
/**
 * A reflection probe would only be right at one point, and one per tower would have to be drawn anew with every change of the light. The city
 * is a regular grid, though, with one tower in each square, so the mirrored ray simply walks through a small map of them. What it meets is
 * lit by the same sun and sky as everything else.
 */
export class Town {
  private readonly map: THREE.DataTexture;
  private readonly floor: THREE.DataTexture;
  /** origin of the floating frame, counted from the corner of the map */
  private readonly at = uniform(new THREE.Vector2(-1e6, -1e6));
  /** height of the tallest tower above the streets, 0 until the map is there */
  private readonly top = uniform(0);
  constructor() {
    const { nx, nz } = TOWN,
      n = 128 * FLOOR.n;
    this.map = dataTexture(new Uint8Array(nx * nz * 8), nx * 2, nz, THREE.RGBAFormat, THREE.UnsignedByteType, {
      filter: THREE.NearestFilter,
    });
    this.floor = dataTexture(new Uint8Array(n * n * 4), n, n, THREE.RGBAFormat, THREE.UnsignedByteType, {});
  }
  /** 1 while the map is being made */
  loading = 0;
  /** Only the first picture waits for it, not the rest of the start: without it the glass mirrors the sky alone. */
  load(pool: WorkerPool) {
    const done = () => (this.loading = 0);
    this.loading = 1;
    pool.run<Around>(
      { kind: 'town' },
      () => 7e5,
      (a) => {
        this.fill(a);
        done();
      },
      done,
    );
  }
  fill({ map, ground }: Around) {
    (this.map.image as { data: Uint8Array }).data.set(map);
    (this.floor.image as { data: Uint8Array }).data.set(ground);
    this.map.needsUpdate = this.floor.needsUpdate = true;
    let top = 1;
    for (let i = 0; i < map.length; i += 8) top = Math.max(top, map[i]);
    this.top.value = top * STEP.y;
  }
  /** Call whenever the origin of the floating frame has moved. */
  origin(o: V3) {
    this.at.value.set(o[0] - TOWN.x, o[2] - TOWN.z);
  }
  /**
   * Radiance along `R` as seen from `P`. `env` is the sky in that direction, `size` the width of a pixel at P in metres and `sun` the light
   * that reaches the city, clouds considered. Assigned inside the caller's branch.
   */
  along(P: N, R: N, env: (d: N) => N, size: N, sun: N, light: Lighting): N {
    const o = P.xz.add(this.at).toVar(),
      cells = vec2(TOWN.nx, TOWN.nz),
      from = P.y.sub(STREET).toVar(),
      seen = env(normalize(vec3(R.x, max(R.y, 0.012), R.z))).toVar(),
      E = sun.div(Math.PI).toVar();
    If(
      this.top
        .greaterThan(0)
        .and(o.x.greaterThan(0))
        .and(o.y.greaterThan(0))
        .and(o.x.lessThan(TOWN.nx * TOWN.cell))
        .and(o.y.lessThan(TOWN.nz * TOWN.cell)),
      () => {
        const d = select(abs(R.xz).lessThan(1e-4), vec2(1e-4), R.xz).toVar(),
          inv = vec2(1).div(d).toVar(),
          way = step(vec2(0), d).toVar(),
          cell = floor(o.div(TOWN.cell)).toVar(),
          /** distance to the ground, if the view goes down */
          down = select(R.y.lessThan(-0.004), max(from, 0).div(R.y.negate()), float(1e6)).toVar();
        // ---- the ground: streets, roofs, gardens, water
        If(down.lessThan(9e5), () => {
          const g = texture(
              this.floor,
              o
                .add(R.xz.mul(down))
                .add(vec2(TOWN.x - FLOOR.x, TOWN.z - FLOOR.z))
                .div(FLOOR.tile * FLOOR.n),
            )
              .level(0)
              .toVar(),
            // low down the view ends at the houses across the street, long before it would reach the bay
            shut = smoothstep(9, 22, from)
              .oneMinus()
              .mul(smoothstep(50, 200, down))
              .toVar(),
            // the houses in between take part of the light away
            lit = mix(g.xyz.mul(g.xyz), vec3(0.19, 0.185, 0.175), shut)
              .mul(
                E.mul(max(light.dir.y, 0))
                  .mul(mix(float(0.72), float(1), g.w))
                  .add(light.sides.element(0)),
              )
              .toVar(),
            water = g.w.mul(shut.oneMinus()).toVar();
          If(water.greaterThan(0.004), () => {
            lit.addAssign(
              env(vec3(R.x, R.y.negate(), R.z)).mul(
                pow(saturate(R.y.add(1)), 5)
                  .mul(0.96)
                  .add(0.03)
                  .mul(water),
              ),
            );
          });
          seen.assign(mix(seen, lit, exp(down.div(-9000))));
        });
        // ---- the towers in the squares that the view crosses, front to back
        const left = float(1).toVar(),
          /** edges are as soft as the pixel is wide */
          rim = size.mul(3).add(1).toVar(),
          got = vec3(0).toVar();
        Loop({ start: 0, end: STEPS, type: 'int', condition: '<' }, ({ i }: { i: N }) => {
          const t0 = cell.mul(TOWN.cell).sub(o).mul(inv).toVar(),
            t1 = t0.add(inv.mul(TOWN.cell)).toVar(),
            enter = max(min(t0.x, t1.x), min(t0.y, t1.y)).toVar(),
            leave2 = max(t0, t1).toVar(),
            leave = min(leave2.x, leave2.y).toVar(),
            /** how low the view gets over this square */
            low = from.add(select(R.y.greaterThan(0), max(enter, 0), leave).mul(R.y)).toVar();
          If(
            enter
              .greaterThan(down)
              // on its way up it has left the roofs behind
              .or(R.y.greaterThan(0).and(low.greaterThan(this.top.add(rim))))
              .or(cell.x.lessThan(0))
              .or(cell.y.lessThan(0))
              .or(cell.x.greaterThanEqual(cells.x))
              .or(cell.y.greaterThanEqual(cells.y)),
            () => {
              Break();
            },
          );
          const at = ivec2(cell).toVar(),
            b = vec4(0).toVar();
          // the first square is that of the tower itself, which no view away from its wall can meet
          If(i.greaterThan(0), () => {
            b.assign(
              textureLoad(this.map, ivec2(at.x.mul(2), at.y))
                .mul(255)
                .add(0.5)
                .floor(),
            );
          });
          const H = b.x.mul(STEP.y).toVar();
          If(H.greaterThan(0).and(low.lessThan(H.add(rim))), () => {
            const pair = (v: N) => vec2(floor(v.div(16)), v.mod(16)),
              c = cell.mul(TOWN.cell).add(pair(b.y).mul(STEP.at)).sub(o).toVar(),
              // towers taper: their width counts at the height where the view passes the middle
              tc = max(c.dot(d).div(d.dot(d)), 0),
              up = saturate(from.add(R.y.mul(tc)).div(H)),
              half = mix(pair(b.z), pair(b.w), up).mul(STEP.half).toVar(),
              q0 = c.sub(half).mul(inv).toVar(),
              q1 = c.add(half).mul(inv).toVar(),
              lo = min(q0, q1).toVar(),
              hi = max(q0, q1).toVar(),
              near = max(lo.x, lo.y).toVar(),
              far = min(min(hi.x, hi.y), down).toVar(),
              y = from.add(R.y.mul(near)).toVar(),
              // looking down one meets the roof, not the wall
              roof = H.sub(from).div(min(R.y, -1e-4)).toVar(),
              top = step(H, y).toVar(),
              hit = mix(near, roof, top).toVar(),
              blur = size.mul(hit.max(1).mul(0.004).add(1)).add(0.05).toVar(),
              cover = saturate(far.sub(hit).div(blur.mul(3)))
                // nor does what stands over the border of its square
                .mul(step(2.5, near))
                .mul(mix(saturate(H.sub(y).div(blur).add(0.5)), step(R.y, -1e-4).mul(step(roof, far)), top))
                .toVar();
            If(cover.greaterThan(0.01), () => {
              const f = textureLoad(this.map, ivec2(at.x.mul(2).add(1), at.y)).toVar(),
                sideX = step(lo.y, lo.x).toVar(),
                n = mix(
                  vec3(sideX.mul(way.x.mul(-2).add(1)), 0, sideX.oneMinus().mul(way.y.mul(-2).add(1))),
                  vec3(0, 1, 0),
                  top,
                ).toVar(),
                along = mix(o.x.add(d.x.mul(near)), o.y.add(d.y.mul(near)), sideX),
                sky = light.sides.element(int(mix(mix(way.y.add(3), way.x.add(1), sideX), 0, top).add(0.5))).toVar(),
                // streets are deep: the lower floors get less sky and hardly any sun
                open = smoothstep(-20, 70, y).mul(0.6).add(0.4),
                sunny = smoothstep(-10, 60, y).mul(0.75).add(0.25),
                rows = stripe(y.div(4), float(0.3), blur.div(4))
                  .add(stripe(along.div(4.5), float(0.2), blur.div(4.5)))
                  .mul(0.5)
                  .sub(0.25)
                  .mul(top.oneMinus()),
                skin = mix(f.xyz.mul(f.xyz), vec3(0.34, 0.335, 0.32), top).mul(rows.mul(0.7).add(1)),
                look = skin
                  .mul(
                    E.mul(saturate(n.dot(light.dir)))
                      .mul(mix(sunny, 1, top))
                      .add(sky.mul(mix(open, 1, top))),
                  )
                  // and its glass mirrors the sky in turn
                  .add(sky.mul(f.w.mul(0.26).mul(top.oneMinus()).mul(open)));
              got.addAssign(look.mul(cover.mul(left)));
              left.mulAssign(cover.oneMinus());
              If(left.lessThan(0.03), () => {
                Break();
              });
            });
          });
          cell.addAssign(
            select(leave2.x.lessThan(leave2.y), vec2(way.x.mul(2).sub(1), 0), vec2(0, way.y.mul(2).sub(1))),
          );
        });
        seen.assign(seen.mul(left).add(got));
      },
    ).Else(() => {
      // elsewhere the horizon has to do
      seen.assign(
        env(normalize(vec3(R.x, max(R.y, -0.25), R.z))).mul(mix(float(0.5), float(1), smoothstep(-0.3, 0.1, R.y))),
      );
    });
    return seen;
  }
}
