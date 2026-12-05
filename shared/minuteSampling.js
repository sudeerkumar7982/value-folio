export function sampleLatestPerMinute(points) {
  const latestByMinute = new Map();

  points.forEach(point => {
    const timestampMs = Date.parse(point.timestamp);
    if (!Number.isFinite(timestampMs)) return;

    const minuteStartMs = Math.floor(timestampMs / 60000) * 60000;
    const current = latestByMinute.get(minuteStartMs);
    if (!current || timestampMs >= current.timestampMs) {
      latestByMinute.set(minuteStartMs, { point, timestampMs });
    }
  });

  return [...latestByMinute.entries()]
    .sort(([minuteA], [minuteB]) => minuteA - minuteB)
    .map(([minuteStartMs, { point }]) => ({
      ...point,
      timestamp: new Date(minuteStartMs).toISOString()
    }));
}
