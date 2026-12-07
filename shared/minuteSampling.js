export function sampleMinutePriceRange(points) {
  const buckets = new Map();

  points.forEach(point => {
    const timestampMs = Date.parse(point.timestamp);
    const price = Number(point.price);
    if (!Number.isFinite(timestampMs) || !Number.isFinite(price)) return;

    const minuteStartMs = Math.floor(timestampMs / 60000) * 60000;
    const bucket = buckets.get(minuteStartMs) || [];
    bucket.push({ point, timestampMs, price });
    buckets.set(minuteStartMs, bucket);
  });

  const sampled = [];
  [...buckets.entries()]
    .sort(([minuteA], [minuteB]) => minuteA - minuteB)
    .forEach(([, bucket]) => {
      let lowIndex = 0;
      let highIndex = 0;
      const indexesToKeep = new Set([0, bucket.length - 1]);

      bucket.forEach((sample, index) => {
        if (sample.price < bucket[lowIndex].price) lowIndex = index;
        if (sample.price > bucket[highIndex].price) highIndex = index;
        if (sample.point.eventId) indexesToKeep.add(index);
      });

      indexesToKeep.add(lowIndex);
      indexesToKeep.add(highIndex);
      [...indexesToKeep]
        .sort((indexA, indexB) => bucket[indexA].timestampMs - bucket[indexB].timestampMs)
        .forEach(index => sampled.push(bucket[index].point));
    });

  return sampled;
}

export function extendIntradayTimelineToSessionEnd(points, sessionEndMs) {
  const lastPoint = points[points.length - 1];
  const lastTimeMs = Number(lastPoint?.timeMs);

  if (!lastPoint || !Number.isFinite(sessionEndMs) ||
      !Number.isFinite(lastTimeMs) || lastTimeMs >= sessionEndMs) {
    return points;
  }

  return [
    ...points,
    {
      timeMs: sessionEndMs,
      timestamp: new Date(sessionEndMs).toISOString(),
      price: null,
      eventId: null,
      label: 'Session End'
    }
  ];
}
