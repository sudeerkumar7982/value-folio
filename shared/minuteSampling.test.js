import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleLatestPerMinute } from './minuteSampling.js';

test('samples the latest price from each minute and normalizes timestamps', () => {
  const points = [
    { timestamp: '2026-03-04T04:46:50.000Z', price: 102 },
    { timestamp: '2026-03-04T04:45:10.000Z', price: 100 },
    { timestamp: '2026-03-04T04:45:55.000Z', price: 101 },
    { timestamp: 'invalid', price: 999 }
  ];

  assert.deepEqual(sampleLatestPerMinute(points), [
    { timestamp: '2026-03-04T04:45:00.000Z', price: 101 },
    { timestamp: '2026-03-04T04:46:00.000Z', price: 102 }
  ]);
});
