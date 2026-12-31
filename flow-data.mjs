export function flowNumber(input) {
  if (typeof input !== "number" && (typeof input !== "string" || input.trim() === "")) {
    return null;
  }
  const value = Number(input);
  return Number.isFinite(value) ? value : null;
}

function normalizePoints(data, toPoint) {
  if (!Array.isArray(data)) {
    return [];
  }
  return data.map(toPoint)
    .filter(({ time, value }) => time !== null && Math.abs(time) <= 8.64e15 && value !== null)
    .sort((a, b) => a.time - b.time);
}

export function normalizeModelSeries(data) {
  return normalizePoints(data, (entry) => ({
    time: flowNumber(entry?.[0]),
    value: flowNumber(entry?.[1])
  }));
}

export function normalizeObservedSeries(data) {
  return normalizePoints(data, (entry) => ({
    time: flowNumber(entry?.date),
    value: flowNumber(entry?.value),
    quality: entry?.quality ?? ""
  }));
}
