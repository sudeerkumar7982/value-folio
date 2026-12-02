import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureRichIntradayHistory } from './marketSimulation.js';

test('backfilled intraday history ends at the stock current price', () => {
  const stock = {
    profile: {
      symbol: 'KSK',
      startingPrice: 154.61,
      listingPrice: 154.61,
      currentPrice: 154.61
    },
    priceTicks: [],
    events: []
  };
  const now = Date.parse('2026-03-04T04:45:00.000Z');

  ensureRichIntradayHistory(stock, now);

  assert.ok(stock.priceTicks.length >= 80);
  assert.equal(stock.profile.currentPrice, stock.priceTicks[stock.priceTicks.length - 1].price);
});

test('intraday history backfill preserves existing session ticks', () => {
  const existingTicks = [
    { timestamp: '2026-03-03T10:00:00.000Z', price: 154.61, eventId: null },
    { timestamp: '2026-03-04T03:45:00.000Z', price: 155.25, eventId: null }
  ];
  const stock = {
    profile: { symbol: 'KSK', currentPrice: 155.25, startingPrice: 154.61 },
    priceTicks: existingTicks.map(tick => ({ ...tick })),
    events: []
  };

  ensureRichIntradayHistory(stock, Date.parse('2026-03-04T04:45:00.000Z'));

  assert.deepEqual(stock.priceTicks, existingTicks);
});
