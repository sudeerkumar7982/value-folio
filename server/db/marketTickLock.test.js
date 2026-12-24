import test from 'node:test';
import assert from 'node:assert/strict';
import { createMarketTickLock } from './marketTickLock.js';

function createFakePool(backend) {
  return {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('pg_try_advisory_lock')) {
            if (backend.locked) return { rows: [{ acquired: false }] };
            backend.locked = true;
            return { rows: [{ acquired: true }] };
          }
          if (sql.includes('pg_advisory_unlock')) {
            const unlocked = backend.locked;
            backend.locked = false;
            return { rows: [{ unlocked }] };
          }
          if (sql.includes('INSERT INTO market_tick_scheduler')) {
            if (
              backend.lastTickAt === null ||
              backend.nowMs - backend.lastTickAt >= 1000
            ) {
              backend.lastTickAt = backend.nowMs;
              return { rows: [{ id: 1 }] };
            }
            return { rows: [] };
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
        release() {}
      };
    }
  };
}

test('shared market tick lock allows only one instance per second', async () => {
  const backend = { locked: false, lastTickAt: null, nowMs: 1000 };
  const acquireFromFirstInstance = createMarketTickLock(createFakePool(backend));
  const acquireFromSecondInstance = createMarketTickLock(createFakePool(backend));

  const releaseFirst = await acquireFromFirstInstance();
  assert.equal(typeof releaseFirst, 'function');
  assert.equal(await acquireFromSecondInstance(), null);

  await releaseFirst();
  assert.equal(await acquireFromSecondInstance(), null);

  backend.nowMs += 1000;
  const releaseSecond = await acquireFromSecondInstance();
  assert.equal(typeof releaseSecond, 'function');
  await releaseSecond();
});

test('local market tick lock also enforces the one-second cadence', async () => {
  const acquire = createMarketTickLock(null);

  const release = await acquire(1000);
  assert.equal(typeof release, 'function');
  assert.equal(await acquire(2000), null);

  await release();
  assert.equal(await acquire(1999), null);
  const nextRelease = await acquire(2000);
  assert.equal(typeof nextRelease, 'function');
  await nextRelease();
});
