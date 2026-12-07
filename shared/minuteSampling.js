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

export function addSmallLineGaps(points, gapEvery = 50) {
  if (!Number.isInteger(gapEvery) || gapEvery < 1) return points;

  const gapped = [];
  let plottedPointCount = 0;
  let previousPricePoint = null;

  points.forEach(point => {
    if (point.price === null || !Number.isFinite(Number(point.price))) {
      gapped.push(point);
      return;
    }

    const previousTimeMs = Number(previousPricePoint?.timeMs);
    const currentTimeMs = Number(point.timeMs);
    if (previousPricePoint && plottedPointCount > 0 &&
        plottedPointCount % gapEvery === 0 &&
        Number.isFinite(previousTimeMs) && currentTimeMs > previousTimeMs) {
      const gapTimeMs = (previousTimeMs + currentTimeMs) / 2;
      gapped.push({
        timeMs: gapTimeMs,
        timestamp: new Date(gapTimeMs).toISOString(),
        price: null,
        eventId: null
      });
    }

    gapped.push(point);
    previousPricePoint = point;
    plottedPointCount += 1;
  });

  return gapped;
}
