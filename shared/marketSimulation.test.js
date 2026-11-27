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
