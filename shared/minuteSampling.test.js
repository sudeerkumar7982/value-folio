import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleMinutePriceRange } from './minuteSampling.js';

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
