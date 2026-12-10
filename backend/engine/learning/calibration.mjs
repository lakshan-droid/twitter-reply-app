const clamp = (p) => Math.max(0, Math.min(1, p));
const merge = (a, b) => ({ n: a.n + b.n, p: a.p + b.p, y: a.y + b.y });

/** Pool adjacent violations; tied predictions must share a single fitted value. */
export function fitIsotonic(points) {
  const sorted = points.filter((s) => Number.isFinite(s.p) && Number.isFinite(s.y)).sort((a, b) => a.p - b.p);
  const tied = [];
  for (const point of sorted) {
    const last = tied[tied.length - 1];
    if (last && last.value === point.p) {
      last.n += 1;
      last.p += point.p;
      last.y += clamp(point.y);
    } else tied.push({ value: point.p, n: 1, p: point.p, y: clamp(point.y) });
  }
  const blocks = [];
  for (const point of tied) {
    blocks.push(point);
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.y / a.n < b.y / b.n) break;
      blocks.splice(-2, 2, merge(a, b));
    }
  }
  // Adjacent weighted means preserve monotonicity when limiting storage size.
  while (blocks.length > 50) {
    let best = 0;
    for (let i = 1; i < blocks.length - 1; i += 1) {
      if (blocks[i].n + blocks[i + 1].n < blocks[best].n + blocks[best + 1].n) best = i;
    }
    blocks.splice(best, 2, merge(blocks[best], blocks[best + 1]));
  }
  return { x: blocks.map((b) => b.p / b.n), y: blocks.map((b) => b.y / b.n) };
}

export function applyCalibration(cal, p) {
  if (!cal || !Array.isArray(cal.x) || cal.x.length < 2 || cal.x.length !== cal.y?.length) return p;
  const { x, y } = cal;
  if (p <= x[0]) return y[0];
  for (let i = 1; i < x.length; i += 1) {
    if (p <= x[i]) return y[i - 1] + (y[i] - y[i - 1]) * (p - x[i - 1]) / (x[i] - x[i - 1]);
  }
  return y[y.length - 1];
}
