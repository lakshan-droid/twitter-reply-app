// A stronger model for when there is enough history: many small decision trees, each one correcting the
// ones before it (gradient boosting). It can learn combinations, like "fast start AND small account", that the
// simple model cannot. It is only used when it clearly beats the simple one on posts neither has seen.
import { FEATURE_NAMES } from './features.mjs';

export const MIN_TREE_SAMPLES = 600;
export const MIN_TREE_POSITIVES = 60;
const BINS = 24;
const DEPTH = 3;
const RATE = 0.1;
const MAX_ROUNDS = 150;
const PATIENCE = 15;
const LAMBDA = 5;
/** The newest examples are enough, and keep training short. */
const MAX_SAMPLES = 16_000;

const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

/** Cut points that split the examples evenly. */
function edgesOf(samples, d) {
  return Array.from({ length: d }, (_, j) => {
    const sorted = samples.map((s) => s.x[j]).sort((a, b) => a - b);
    const cuts = new Set();
    for (let b = 1; b < BINS; b += 1) cuts.add(sorted[Math.floor((b * sorted.length) / BINS)]);
    // "Greater than the smallest value" also separates yes/no signals that are rare.
    const first = sorted.find((v) => v > sorted[0]);
    if (first !== undefined) cuts.add(first);
    cuts.delete(sorted[0]);
    return [...cuts].sort((a, b) => a - b);
  });
}

const binOf = (edges, v) => { let lo = 0; let hi = edges.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v >= edges[m]) lo = m + 1; else hi = m; } return lo; };

function buildTree(rows, bins, edges, g, h, minWeight) {
  const node = (list, depth) => {
    let G = 0; let H = 0;
    for (const i of list) { G += g[i]; H += h[i]; }
    const here = { v: Number((-RATE * G / (H + LAMBDA)).toFixed(5)) };
    if (depth >= DEPTH || H < 2 * minWeight) return here;
    let best = { gain: 1e-3 };
    for (let j = 0; j < edges.length; j += 1) {
      const n = edges[j].length + 1;
      if (n < 2) continue;
      const sg = new Float64Array(n); const sh = new Float64Array(n);
      const col = bins[j];
      for (const i of list) { sg[col[i]] += g[i]; sh[col[i]] += h[i]; }
      let gl = 0; let hl = 0;
      for (let b = 0; b < n - 1; b += 1) {
        gl += sg[b]; hl += sh[b];
        if (hl < minWeight || H - hl < minWeight) continue;
        const gain = gl * gl / (hl + LAMBDA) + (G - gl) ** 2 / (H - hl + LAMBDA) - G * G / (H + LAMBDA);
        if (gain > best.gain) best = { gain, j, b };
      }
    }
    if (best.j === undefined) return here;
    const col = bins[best.j];
    here.f = best.j;
    here.t = edges[best.j][best.b];
    here.l = node(list.filter((i) => col[i] <= best.b), depth + 1);
    here.r = node(list.filter((i) => col[i] > best.b), depth + 1);
    return here;
  };
  return node(rows, 0);
}

const leaf = (tree, x) => { let n = tree; while (n.f !== undefined) n = x[n.f] >= n.t ? n.r : n.l; return n.v; };

function weightsOf(samples) {
  // The same balance as the simple model: viral posts are rare, so each one counts more.
  const pos = samples.filter((s) => s.y === 1).length;
  const n = samples.length;
  return samples.map((s) => (s.w ?? 1) * (s.y === 1 ? n / (2 * Math.max(1, pos)) : n / (2 * Math.max(1, n - pos))));
}

function loss(samples, w, z) {
  let sum = 0; let all = 0;
  samples.forEach((s, i) => { const p = Math.min(1 - 1e-7, Math.max(1e-7, sigmoid(z[i]))); sum -= w[i] * (s.y ? Math.log(p) : Math.log(1 - p)); all += w[i]; });
  return sum / (all || 1);
}

/** `check`: later examples that decide when to stop. Without them, exactly `rounds` trees are grown. */
function grow(samples, { rounds = MAX_ROUNDS, check = null } = {}) {
  const d = FEATURE_NAMES.length;
  const edges = edgesOf(samples, d);
  const bins = edges.map((e, j) => Uint8Array.from(samples, (s) => binOf(e, s.x[j])));
  const w = weightsOf(samples);
  const total = w.reduce((a, b) => a + b, 0);
  const minWeight = Math.max(2, total * 0.0025);
  const z = new Float64Array(samples.length);
  const g = new Float64Array(samples.length); const h = new Float64Array(samples.length);
  const all = [...samples.keys()];
  const trees = [];
  const cw = check && weightsOf(check);
  const cz = check && new Float64Array(check.length);
  let best = { loss: Infinity, n: 0 };
  for (let round = 0; round < rounds; round += 1) {
    for (const i of all) { const p = sigmoid(z[i]); g[i] = w[i] * (p - samples[i].y); h[i] = Math.max(1e-6, w[i] * p * (1 - p)); }
    const tree = buildTree(all, bins, edges, g, h, minWeight);
    trees.push(tree);
    for (const i of all) z[i] += leaf(tree, samples[i].x);
    if (!check) continue;
    check.forEach((s, i) => { cz[i] += leaf(tree, s.x); });
    const l = loss(check, cw, cz);
    if (l < best.loss - 1e-5) best = { loss: l, n: round + 1 };
    else if (round + 1 - best.n >= PATIENCE) break;
  }
  return { trees: check ? trees.slice(0, Math.max(1, best.n)) : trees, rounds: check ? Math.max(1, best.n) : trees.length };
}

/** `samples` in time order. Keep every look at one post on the same side of the inner split. */
export function trainTrees(samples, { rounds = null } = {}) {
  const list = samples.slice(-MAX_SAMPLES);
  let n = rounds;
  if (!n) {
    let cut = Math.floor(list.length * 0.85);
    while (cut > 0 && list[cut - 1].t === list[cut].t) cut -= 1;
    const [early, late] = [list.slice(0, cut), list.slice(cut)];
    n = early.length && late.some((s) => s.y === 1) && late.some((s) => s.y === 0) ? grow(early, { check: late }).rounds : 60;
  }
  return { kind: 'trees', names: FEATURE_NAMES, trees: grow(list, { rounds: n }).trees, rounds: n };
}

/** Log-odds for a feature vector ordered like model.names, and how much each feature moved it. */
export function scoreTrees(model, x) {
  let z = 0;
  const moved = new Map();
  for (const tree of model.trees) {
    let n = tree;
    while (n.f !== undefined) {
      const next = x[n.f] >= n.t ? n.r : n.l;
      moved.set(n.f, (moved.get(n.f) || 0) + next.v - n.v);
      n = next;
    }
    z += n.v;
  }
  return { z, contrib: [...moved].map(([j, c]) => ({ name: model.names[j], c })) };
}

/** How often a signal decides something, weighted towards early decisions. For "strongest signals". */
export function treeSignals(model) {
  const sum = new Map();
  const walk = (n, k) => { if (n.f === undefined) return; sum.set(n.f, (sum.get(n.f) || 0) + k); walk(n.l, k / 2); walk(n.r, k / 2); };
  for (const t of model.trees) walk(t, 1);
  const total = [...sum.values()].reduce((a, b) => a + b, 0) || 1;
  return [...sum].map(([j, v]) => ({ name: model.names[j], weight: v / total })).sort((a, b) => b.weight - a.weight);
}
