/**
 * Closes hairline cracks between surface patches. Patches are tessellated on their own, so the corner of one often lies in the
 * middle of a neighbour's edge; after rounding the two no longer meet exactly and the sky shines through. Corners closer than
 * `weld` metres become one point, and every edge that passes a foreign corner within `tol` metres is split there.
 * Only borders of patches of the same moving part are touched.
 * With `inherit`, the pieces of a split edge look only for the corners found along the whole edge: where several borders run
 * closer together than `tol`, they would otherwise hand an edge back and forth for ever.
 */
const VEC = [
  ['pos', 3],
  ['nor', 3],
  ['uv', 2],
  ['uv2', 2],
  ['ids', 4],
];

export function stitch(g, { step, weld = 0.0012, tol = 0.003, inherit = false }) {
  const n0 = g.pos.length / 3,
    A = Object.fromEntries(VEC.map(([k]) => [k, Array.from(g[k])]));
  for (let i = 0; i < n0 * 3; i++) A.pos[i] = Math.round(A.pos[i] / step) * step; // the grid the file stores
  const cell = 0.04,
    grid = new Map(),
    key = (x, y, z, p) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)},${p}`;
  const at = (v) => [A.pos[v * 3], A.pos[v * 3 + 1], A.pos[v * 3 + 2]],
    part = (v) => A.ids[v * 4],
    dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // --- points: vertices of one part at one place
  const names = new Map();
  let W = new Int32Array(n0);
  const P = [];
  for (let i = 0; i < n0; i++) {
    const p = at(i),
      k = p.map((x) => Math.round(x / step)).join() + '|' + part(i);
    let v = names.get(k);
    if (v === undefined) {
      v = P.length;
      names.set(k, v);
      P.push({ p, part: part(i), to: v });
    }
    W[i] = v;
  }
  const find = (v) => {
    while (P[v].to !== v) v = P[v].to;
    return v;
  };
  let tris = [];
  for (let t = 0; t < g.idx.length; t += 3) {
    const q = [g.idx[t], g.idx[t + 1], g.idx[t + 2]],
      w = q.map((v) => W[v]);
    if (w[0] !== w[1] && w[1] !== w[2] && w[0] !== w[2]) tris.push(q);
  }
  const ek = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a),
    wp = (v) => find(W[v]);
  const edges = () => {
    const E = new Map();
    for (const q of tris)
      for (let k = 0; k < 3; k++) {
        const e = ek(wp(q[k]), wp(q[(k + 1) % 3]));
        E.set(e, (E.get(e) ?? 0) + 1);
      }
    return E;
  };
  const border = (E) => {
    const s = new Set();
    for (const q of tris)
      for (let k = 0; k < 3; k++) {
        const a = wp(q[k]),
          b = wp(q[(k + 1) % 3]);
        if (E.get(ek(a, b)) === 1) {
          s.add(a);
          s.add(b);
        }
      }
    return s;
  };
  const open0 = [...edges().values()].filter((c) => c === 1).length;
  // --- corners that nearly coincide
  let welded = 0;
  for (const v of border(edges())) {
    const { p, part: pt } = P[v];
    let best = -1,
      bd = weld;
    for (let i = -1; i < 2; i++)
      for (let j = -1; j < 2; j++)
        for (let k = -1; k < 2; k++)
          for (const u of grid.get(key(p[0] + i * cell, p[1] + j * cell, p[2] + k * cell, pt)) ?? []) {
            const d = dist(p, P[u].p);
            if (d < bd) {
              bd = d;
              best = u;
            }
          }
    if (best >= 0) {
      P[v].to = best;
      welded++;
    } else {
      const k = key(...p, pt);
      (grid.get(k) ?? grid.set(k, []).get(k)).push(v);
    }
  }
  tris = tris.filter((q) => {
    const [a, b, c] = q.map(wp);
    return a !== b && b !== c && a !== c;
  });
  // --- corners on foreign edges
  const E = edges(),
    B = border(E);
  grid.clear();
  for (const v of B) {
    const k = key(...P[v].p, P[v].part);
    (grid.get(k) ?? grid.set(k, []).get(k)).push(v);
  }
  const on = (a, b) => {
    const p = P[a].p,
      q = P[b].p,
      d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]],
      L = Math.hypot(...d),
      seen = new Set(),
      hit = [];
    if (L < 0.002) return hit;
    for (let s = 0, m = Math.ceil(L / (cell * 0.5)); s <= m; s++)
      for (let i = -1; i < 2; i++)
        for (let j = -1; j < 2; j++)
          for (let k = -1; k < 2; k++) {
            const f = s / m,
              c = key(
                p[0] + d[0] * f + i * cell * 0.5,
                p[1] + d[1] * f + j * cell * 0.5,
                p[2] + d[2] * f + k * cell * 0.5,
                P[a].part,
              );
            if (seen.has(c)) continue;
            seen.add(c);
            for (const v of grid.get(c) ?? []) {
              if (v === a || v === b) continue;
              const V = P[v].p,
                u = ((V[0] - p[0]) * d[0] + (V[1] - p[1]) * d[1] + (V[2] - p[2]) * d[2]) / (L * L);
              if (u * L < 0.0012 || (1 - u) * L < 0.0012) continue;
              if (Math.hypot(V[0] - p[0] - u * d[0], V[1] - p[1] - u * d[1], V[2] - p[2] - u * d[2]) < tol)
                hit.push([u, v]);
            }
          }
    return hit.sort((x, y) => x[0] - y[0]);
  };
  const cache = new Map(),
    add = (a, b, u, w) => {
      const n = A.pos.length / 3;
      for (const [k, c] of VEC)
        for (let i = 0; i < c; i++)
          A[k].push(k === 'ids' && i < 2 ? A[k][a * c + i] : A[k][a * c + i] * (1 - u) + A[k][b * c + i] * u);
      W2.push(w);
      return n;
    };
  const W2 = Array.from(W),
    wq = (v) => find(W2[v]);
  let split = 0;
  const out = [],
    todo = tris;
  if (inherit) {
    // every border edge belongs to one triangle, so the list of corners still to come can travel with it
    while (todo.length) {
      const q = todo.pop(),
        L = q.left ?? [null, null, null];
      let k = 0;
      for (; k < 3; k++) {
        const x = wq(q[k]),
          y = wq(q[(k + 1) % 3]);
        L[k] ??= E.get(ek(x, y)) === 1 ? on(x, y) : [];
        L[k] = L[k].filter(([, v]) => v !== wq(q[(k + 2) % 3]));
        if (L[k].length) break;
      }
      if (k === 3) {
        out.push(q);
        continue;
      }
      const a = q[k],
        b = q[(k + 1) % 3],
        c = q[(k + 2) % 3],
        [u, v] = L[k][L[k].length >> 1],
        s = add(a, b, u, v),
        rest = L[k].filter(([, w]) => w !== v),
        t1 = [a, s, c],
        t2 = [s, b, c];
      t1.left = [rest.filter(([w]) => w < u).map(([w, p]) => [w / u, p]), [], L[(k + 2) % 3]];
      t2.left = [rest.filter(([w]) => w >= u).map(([w, p]) => [(w - u) / (1 - u), p]), L[(k + 1) % 3], []];
      split++;
      todo.push(t1, t2);
    }
  }
  while (todo.length) {
    const q = todo.pop();
    let done = true;
    for (let k = 0; k < 3; k++) {
      const a = q[k],
        b = q[(k + 1) % 3],
        c = q[(k + 2) % 3],
        x = wq(a),
        y = wq(b),
        e = ek(x, y);
      if (E.get(e) !== 1) continue;
      let h = cache.get(e);
      if (h === undefined) {
        h = on(x, y);
        if (x > y) h = h.map(([u, v]) => [1 - u, v]).reverse();
        cache.set(e, h);
      }
      if (!h.length) continue;
      const m = h[h.length >> 1],
        u = x < y ? m[0] : 1 - m[0],
        v = m[1];
      if (v === wq(c)) continue;
      const s = add(a, b, u, v);
      split++;
      // both halves are borders again, with the other corners still to come
      for (const [i, j] of [
        [x, v],
        [v, y],
      ])
        if (!E.has(ek(i, j))) E.set(ek(i, j), 1);
      todo.push([a, s, c], [s, b, c]);
      done = false;
      break;
    }
    if (done) out.push(q);
  }
  // --- write back; points decide the final place of every vertex
  const n = A.pos.length / 3;
  for (let i = 0; i < n; i++) {
    const p = P[find(W2[i])].p;
    for (let k = 0; k < 3; k++) A.pos[i * 3 + k] = p[k];
  }
  for (let i = 0; i < n; i++) {
    const x = A.nor[i * 3],
      y = A.nor[i * 3 + 1],
      z = A.nor[i * 3 + 2],
      l = Math.hypot(x, y, z) || 1;
    A.nor[i * 3] = x / l;
    A.nor[i * 3 + 1] = y / l;
    A.nor[i * 3 + 2] = z / l;
  }
  const F = new Map();
  for (const q of out)
    for (let k = 0; k < 3; k++) {
      const e = ek(wq(q[k]), wq(q[(k + 1) % 3]));
      F.set(e, (F.get(e) ?? 0) + 1);
    }
  return {
    pos: new Float32Array(A.pos),
    nor: new Float32Array(A.nor),
    uv: new Float32Array(A.uv),
    uv2: new Float32Array(A.uv2),
    ids: new Uint8Array(A.ids.map(Math.round)),
    idx: new Uint32Array(out.flat()),
    stats: {
      tris: [g.idx.length / 3, out.length],
      welded,
      split,
      open: [open0, [...F.values()].filter((c) => c === 1).length],
    },
  };
}
