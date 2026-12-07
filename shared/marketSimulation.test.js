import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ensureRichIntradayHistory,
  regenerateRichIntradayHistory
} from './marketSimulation.js';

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

test('regenerates only the current session while preserving prior and life-event ticks', () => {
  const priorClose = {
    timestamp: '2026-03-03T10:00:00.000Z',
    price: 100,
    eventId: null
  };
  const lifeEvent = {
    timestamp: '2026-03-04T04:00:00.000Z',
    price: 125,
    eventId: 'event-1'
  };
  const stock = {
    profile: { symbol: 'KSK', listingPrice: 100, startingPrice: 100, currentPrice: 140 },
    priceTicks: [
      priorClose,
      { timestamp: '2026-03-04T03:45:00.000Z', price: 120, eventId: null },
      lifeEvent,
      { timestamp: '2026-03-04T04:45:00.000Z', price: 140, eventId: null },
      {
        timestamp: '2026-03-04T04:30:00.000Z',
        price: 132,
        eventId: 'circuit-reset-1772598600000'
      }
    ],
    events: []
  };
  const originalRandom = Math.random;
  let randomIndex = 0;
  Math.random = () => (randomIndex++ % 2 === 0 ? 0 : 1);

  try {
    regenerateRichIntradayHistory(stock, Date.parse('2026-03-04T04:45:00.000Z'));
  } finally {
    Math.random = originalRandom;
  }

  const sessionTicks = stock.priceTicks.filter(
    tick => Date.parse(tick.timestamp) >= Date.parse('2026-03-04T03:45:00.000Z')
  );
  const marketPrices = sessionTicks.filter(tick => !tick.eventId).map(tick => tick.price);
  const marketChanges = marketPrices.slice(1).map((price, index) =>
    Math.sign(price - marketPrices[index])
  );
  const reversals = marketChanges.slice(1).filter(
    (change, index) => change !== marketChanges[index]
  ).length;

  assert.ok(stock.priceTicks.includes(priorClose));
  assert.ok(stock.priceTicks.includes(lifeEvent));
  assert.ok(!stock.priceTicks.some(tick => String(tick.eventId).startsWith('circuit-reset-')));
  assert.equal(marketPrices[0], priorClose.price);
  assert.ok(Math.max(...marketPrices) - Math.min(...marketPrices) > 1.2);
  assert.ok(reversals > marketChanges.length * 0.8);
  assert.ok(marketPrices[2] > marketPrices[1]);
  assert.notEqual(marketPrices[marketPrices.length - 1], 140);
  assert.equal(stock.profile.currentPrice, marketPrices[marketPrices.length - 1]);
});

test('regenerated prices continue from preserved life-event prices', () => {
  const eventTick = {
    timestamp: '2026-03-04T04:00:00.000Z',
    price: 105,
    eventId: 'event-1'
  };
  const stock = {
    profile: { listingPrice: 100, startingPrice: 100, currentPrice: 140 },
    priceTicks: [{
      timestamp: '2026-03-03T10:00:00.000Z',
      price: 100,
      eventId: null
    }, eventTick],
    events: []
  };
  const originalRandom = Math.random;
  Math.random = () => 0.5;

  try {
    regenerateRichIntradayHistory(stock, Date.parse('2026-03-04T04:15:00.000Z'));
  } finally {
    Math.random = originalRandom;
  }

  const followingMarketTick = stock.priceTicks.find(tick =>
    !tick.eventId && Date.parse(tick.timestamp) > Date.parse(eventTick.timestamp)
  );
  assert.equal(followingMarketTick.price, eventTick.price);
  assert.equal(stock.profile.currentPrice, eventTick.price);
});

test('strong bullish sentiment does not flatten the intraday graph at upper circuit', () => {
  const stock = {
    profile: { listingPrice: 119, startingPrice: 119, currentPrice: 119 },
    priceTicks: [{
      timestamp: '2026-03-03T10:00:00.000Z',
      price: 119,
      eventId: null
    }],
    events: [{
      impactPercent: 35,
      sentiment: 'POSITIVE',
      importance: 'CRITICAL',
      postedAt: '2026-03-04T03:45:00.000Z'
    }]
  };
  const originalRandom = Math.random;
  let seed = 123456789;
  Math.random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  try {
    ensureRichIntradayHistory(stock, Date.parse('2026-03-04T06:15:00.000Z'));
  } finally {
    Math.random = originalRandom;
  }

  const prices = stock.priceTicks
    .filter(tick => Date.parse(tick.timestamp) >= Date.parse('2026-03-04T03:45:00.000Z'))
    .map(tick => tick.price);
  const changes = prices.slice(1).map((price, index) =>
    Math.sign(price - prices[index])
  );
  const reversals = changes.slice(1).filter(
    (change, index) => change !== changes[index]
  ).length;
  const upperCircuit = 119 * 1.2;
  const upperCircuitTicks = prices.filter(price => price >= upperCircuit).length;

  assert.ok(Math.max(...prices) - Math.min(...prices) > 5);
  assert.ok(reversals > changes.length * 0.3);
  assert.ok(upperCircuitTicks < prices.length * 0.05);
});
