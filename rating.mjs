export function expectedScore({ cp, mate }) {
  if (mate !== undefined) return mate > 0 ? 1 : 0;
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

export function reverseScore(score) {
  return score.mate === undefined ? { cp: -score.cp } : { mate: -score.mate };
}

export function timeClass(control) {
  const match = /^(\d+(?:\.\d+)?)(?:\+(\d+))?$/.exec(control ?? '');
  if (!match) return '';
  const duration = Number(match[1]) + 40 * Number(match[2] ?? 0);
  if (duration < 30) return 'ultrabullet';
  if (duration < 180) return 'bullet';
  if (duration < 480) return 'blitz';
  if (duration < 1500) return 'rapid';
  return 'classical';
}

export function performanceFeatures(evaluations, offset, firstIsBlack = false) {
  const losses = [];
  const color = (offset === 1) !== firstIsBlack ? -1 : 1;
  for (let ply = 8 + offset; ply < evaluations.length - 1; ply += 2) {
    const before = 0.5 + color * (evaluations[ply] - 0.5);
    const after = 0.5 + color * (evaluations[ply + 1] - 0.5);
    if (!(before >= 0.10 && before <= 0.90) || !Number.isFinite(after)) continue;
    losses.push(Math.max(0, before - after));
  }
  if (losses.length < 10) return null;
  const meanLoss = losses.reduce((sum, loss) => sum + loss, 0) / losses.length;
  const majorLosses = losses.filter((loss) => loss >= 0.10).length;
  return [1, Math.log(0.01 + meanLoss), majorLosses / losses.length];
}

export function ratingFor(features, model) {
  if (!features || !model) return null;
  const estimate = features.reduce((sum, value, i) => sum + value * model.weights[i], 0);
  const rounded = (value) => Math.max(0, Math.round(value / 50) * 50);
  return [rounded(estimate), rounded(estimate + model.residuals[0]), rounded(estimate + model.residuals[1])];
}
