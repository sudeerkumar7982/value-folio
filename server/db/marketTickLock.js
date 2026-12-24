const MARKET_TICK_ADVISORY_LOCK_KEY = 741_028_631_204;

export function createMarketTickLock(pool) {
  let localTickInFlight = false;
  let localLastTickAt = Number.NEGATIVE_INFINITY;

  return async function acquireMarketTickLock(nowMs = Date.now()) {
    if (!pool) {
      if (localTickInFlight || nowMs - localLastTickAt < 1000) return null;

      localTickInFlight = true;
      localLastTickAt = nowMs;
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        localTickInFlight = false;
      };
    }

    const client = await pool.connect();
    let lockAcquired = false;
    try {
      const lockResult = await client.query(
        'SELECT pg_try_advisory_lock($1::bigint) AS acquired',
        [MARKET_TICK_ADVISORY_LOCK_KEY]
      );
      if (!lockResult.rows[0]?.acquired) {
        client.release();
        return null;
      }
      lockAcquired = true;

      const claimResult = await client.query(`
        INSERT INTO market_tick_scheduler (id, last_tick_at)
        VALUES (1, clock_timestamp())
        ON CONFLICT (id) DO UPDATE
          SET last_tick_at = EXCLUDED.last_tick_at
          WHERE market_tick_scheduler.last_tick_at <=
            EXCLUDED.last_tick_at - INTERVAL '1 second'
        RETURNING id
      `);
      if (claimResult.rows.length === 0) {
        await client.query(
          'SELECT pg_advisory_unlock($1::bigint) AS unlocked',
          [MARKET_TICK_ADVISORY_LOCK_KEY]
        );
        lockAcquired = false;
        client.release();
        return null;
      }

      let released = false;
      return async () => {
        if (released) return;
        released = true;
        try {
          const unlockResult = await client.query(
            'SELECT pg_advisory_unlock($1::bigint) AS unlocked',
            [MARKET_TICK_ADVISORY_LOCK_KEY]
          );
          if (!unlockResult.rows[0]?.unlocked) {
            throw new Error('Market tick advisory lock was not held during release.');
          }
        } finally {
          client.release();
        }
      };
    } catch (error) {
      if (lockAcquired) {
        try {
          await client.query(
            'SELECT pg_advisory_unlock($1::bigint) AS unlocked',
            [MARKET_TICK_ADVISORY_LOCK_KEY]
          );
        } catch (unlockError) {
          client.release(unlockError);
          throw new AggregateError(
            [error, unlockError],
            'Market tick lock acquisition failed and its advisory lock could not be released.'
          );
        }
      }
      client.release();
      throw error;
    }
  };
}
