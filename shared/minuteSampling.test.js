import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addSmallLineGaps,
  extendIntradayTimelineToSessionEnd,
  sampleMinutePriceRange
} from './minuteSampling.js';

test('samples minute highs and lows without discarding minute-level price movement', () => {
  const points = [
    { timestamp: '2026-03-04T04:45:02.000Z', price: 100 },
    { timestamp: '2026-03-04T04:45:15.000Z', price: 101 },
    { timestamp: '2026-03-04T04:45:31.000Z', price: 99 },
    { timestamp: '2026-03-04T04:45:55.000Z', price: 100.5 },
    { timestamp: '2026-03-04T04:46:50.000Z', price: 102 },
    { timestamp: 'invalid', price: 999 }
  ];

  assert.deepEqual(sampleMinutePriceRange(points), [
    points[0],
    points[1],
    points[2],
    points[3],
    points[4]
  ]);
});

test('extends the intraday axis to session close without plotting a future price', () => {
  const points = [{ timeMs: 100, timestamp: '1970-01-01T00:00:00.100Z', price: 100 }];

  const result = extendIntradayTimelineToSessionEnd(points, 200);

  assert.equal(result.length, 2);
  assert.equal(result[1].timeMs, 200);
  assert.equal(result[1].price, null);
  assert.equal(points.length, 1);
});

test('does not add another endpoint when data already reaches session close', () => {
  const points = [{ timeMs: 200, timestamp: '1970-01-01T00:00:00.200Z', price: 100 }];

  assert.equal(extendIntradayTimelineToSessionEnd(points, 200), points);
});

test('adds small null gaps without dropping price ticks', () => {
  const points = [
    { timeMs: 100, timestamp: '1970-01-01T00:00:00.100Z', price: 100 },
    { timeMs: 200, timestamp: '1970-01-01T00:00:00.200Z', price: 101 },
    { timeMs: 300, timestamp: '1970-01-01T00:00:00.300Z', price: 102 },
    { timeMs: 400, timestamp: '1970-01-01T00:00:00.400Z', price: 101 }
  ];

  const result = addSmallLineGaps(points, 2);

  assert.deepEqual(result.map(point => point.price), [100, 101, null, 102, 101]);
  assert.equal(result[2].timeMs, 250);
});
