// Snapshot increments stand in for events we cannot observe individually.
export const RESHARER_AUDIENCE = 400;
const S0 = 5;
const THETA = 0.242;
const C = THETA / (S0 * (1 + THETA));

export function kernelCdf(s) {
  if (!(s > 0)) return 0;
  if (s <= S0) return C * s;
  return 1 - Math.pow(s / S0, -THETA) / (1 + THETA);
}

const count = (n) => Math.max(0, Number(n) || 0);

export function hawkesForecast(snapshots, followers) {
  const byAge = new Map();
  for (const snap of snapshots || []) {
    const age = Number(snap.age_min);
    if (Number.isFinite(age) && age >= 0) byAge.set(age, count(snap.reposts) + count(snap.quotes));
  }
  const history = [...byAge].sort((a, b) => a[0] - b[0]);
  if (!history.length || history[history.length - 1][0] < 3) return null;
  const [t, currentReshares] = history[history.length - 1];
  const n0 = Number(followers) > 0 ? Number(followers) : 1000;
  let effective = n0 * kernelCdf(t);
  let remaining = n0 * (1 - kernelCdf(t));
  let previousAge = 0;
  let previousCount = 0;
  for (const [age, reshares] of history) {
    const increment = Math.max(0, reshares - previousCount);
    const seen = kernelCdf(t - (previousAge + age) / 2);
    effective += increment * RESHARER_AUDIENCE * seen;
    remaining += increment * RESHARER_AUDIENCE * (1 - seen);
    previousAge = age;
    previousCount = reshares;
  }
  const infectiousness = currentReshares / Math.max(effective, 1);
  const branching = infectiousness * RESHARER_AUDIENCE;
  const supercritical = branching >= 0.95;
  const predictedFinal = supercritical
    ? currentReshares * 20
    : currentReshares + infectiousness * remaining / (1 - branching);
  return { currentReshares, predictedFinal, growthRatio: predictedFinal / Math.max(currentReshares, 1), infectiousness, branching, supercritical };
}
