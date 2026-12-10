import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEventDriftPercent,
  calculateMarketMovePercent,
  ensureRichIntradayHistory,
  getSentimentCircuitPercentages,
  simulateCatchUpTicks
} from './marketSimulation.js';
import {
  getUpcomingTradingHoliday,
  getMarketSessionFor,
  getMarketStatus,
  getTradingSessionsBetween,
  isWeekend,
  isMarketOpenAt,
  isTradingDay
} from './marketCalendar.js';

test('market opens and closes at the specified IST times', () => {
  assert.equal(isMarketOpenAt(Date.parse('2026-03-04T03:44:59.999Z')), false);
  assert.equal(isMarketOpenAt(Date.parse('2026-03-04T03:45:00.000Z')), true);
  assert.equal(isMarketOpenAt(Date.parse('2026-03-04T10:00:00.000Z')), false);
});

test('new market timings apply from 2026-12-11 onward', () => {
  const preOpen = Date.parse('2026-12-11T03:30:00.000Z');
  const preOpenEnd = Date.parse('2026-12-11T03:38:59.999Z');
  const openingPrice = Date.parse('2026-12-11T03:39:00.000Z');
  const beforeTrading = Date.parse('2026-12-11T03:44:59.999Z');
  const tradingOpen = Date.parse('2026-12-11T03:45:00.000Z');
  const beforeClose = Date.parse('2026-12-11T10:09:59.999Z');
  const tradingClose = Date.parse('2026-12-11T10:10:00.000Z');

  assert.equal(getMarketStatus(preOpen).sessionPhase, 'pre-opening');
  assert.equal(getMarketStatus(preOpenEnd).sessionPhase, 'pre-opening');
  assert.equal(getMarketStatus(openingPrice).sessionPhase, 'opening-price');
  assert.equal(getMarketStatus(beforeTrading).sessionPhase, 'opening-price');
  assert.equal(getMarketStatus(tradingOpen).sessionPhase, 'market-open');
  assert.equal(isMarketOpenAt(openingPrice), false);
  assert.equal(isMarketOpenAt(beforeClose), true);
  assert.equal(isMarketOpenAt(tradingClose), false);
  assert.equal(getMarketStatus(openingPrice).openingPriceAt, '2026-12-11T03:39:00.000Z');
  assert.equal(getMarketStatus(openingPrice).preOpeningStartsAt, '2026-12-11T03:30:00.000Z');
  assert.equal(getMarketStatus(openingPrice).preOpeningEndsAt, '2026-12-11T03:39:00.000Z');
  assert.equal(getMarketStatus(openingPrice).closesAt, '2026-12-11T10:10:00.000Z');
});

test('regular weekday pre-opening runs from 9:00 to 9:15 IST without live trading', () => {
  const beforePreOpen = Date.parse('2026-03-04T03:29:59.999Z');
  const preOpen = Date.parse('2026-03-04T03:30:00.000Z');
  const beforeTrading = Date.parse('2026-03-04T03:44:59.999Z');
  const tradingOpen = Date.parse('2026-03-04T03:45:00.000Z');

  assert.equal(getMarketStatus(beforePreOpen).sessionPhase, 'closed');
  assert.equal(getMarketStatus(preOpen).sessionPhase, 'pre-opening');
  assert.equal(getMarketStatus(beforeTrading).marketOpen, false);
  assert.equal(getMarketStatus(beforeTrading).sessionPhase, 'pre-opening');
  assert.equal(isMarketOpenAt(beforeTrading), false);
  assert.equal(getMarketStatus(tradingOpen).sessionPhase, 'market-open');
  assert.equal(getMarketStatus(preOpen).preOpeningStartsAt, '2026-03-04T03:30:00.000Z');
  assert.equal(getMarketStatus(preOpen).preOpeningEndsAt, '2026-03-04T03:45:00.000Z');

  const stock = {
    profile: { symbol: 'TEST', currentPrice: 100, startingPrice: 100 },
    priceTicks: []
  };
  ensureRichIntradayHistory(stock, Date.parse('2026-03-04T03:40:00.000Z'));
  assert.deepEqual(stock.priceTicks, []);

  assert.equal(getMarketStatus(Date.parse('2026-03-07T03:30:00.000Z')).preOpeningStartsAt, undefined);
  assert.equal(getMarketStatus(Date.parse('2026-03-03T03:30:00.000Z')).preOpeningStartsAt, undefined);
});

test('market catch-up does not fluctuate or add ticks during regular pre-opening', () => {
  const stock = {
    profile: { symbol: 'TEST', currentPrice: 125, startingPrice: 100 },
    priceTicks: [{
      timestamp: '2026-03-03T10:00:00.000Z',
      price: 125,
      eventId: null
    }]
  };

  simulateCatchUpTicks(stock, Date.parse('2026-03-04T03:40:00.000Z'));

  assert.equal(stock.profile.currentPrice, 125);
  assert.deepEqual(stock.priceTicks, [{
    timestamp: '2026-03-03T10:00:00.000Z',
    price: 125,
    eventId: null
  }]);
});

test('real-life event impact drives rally strength and circuit bands remain unchanged', () => {
  const nowMs = Date.UTC(2026, 0, 1);
  const strongBullishEvent = [{
    impactPercent: 25,
    sentiment: 'POSITIVE',
    importance: 'CRITICAL',
    postedAt: new Date(nowMs).toISOString()
  }];
  const strongBearishEvent = [{
    impactPercent: -25,
    sentiment: 'NEGATIVE',
    importance: 'CRITICAL',
    postedAt: new Date(nowMs).toISOString()
  }];
  assert.ok(calculateEventDriftPercent(strongBullishEvent, nowMs, 30000) > 0);
  assert.ok(calculateEventDriftPercent(strongBearishEvent, nowMs, 30000) < 0);
  assert.equal(calculateEventDriftPercent([], nowMs, 30000), 0);
  assert.equal(calculateEventDriftPercent([], nowMs, 1000), 0);
  assert.ok(calculateEventDriftPercent(strongBullishEvent, nowMs, 30000) >
    calculateEventDriftPercent([{ ...strongBullishEvent[0], impactPercent: 3 }], nowMs, 30000));
  assert.equal(calculateEventDriftPercent(strongBullishEvent, nowMs, 30000), 0.02);
  assert.equal(calculateEventDriftPercent([{
    ...strongBullishEvent[0],
    postedAt: new Date(nowMs + 1).toISOString()
  }], nowMs, 30000), 0);

  assert.ok(calculateEventDriftPercent(strongBullishEvent, nowMs, 1000) >
    calculateEventDriftPercent([], nowMs, 1000));
  assert.ok(calculateEventDriftPercent([], nowMs, 1000) >
    calculateEventDriftPercent(strongBearishEvent, nowMs, 1000));

  assert.deepEqual(getSentimentCircuitPercentages(100), { upperCircuitPct: 20, lowerCircuitPct: 5 });
  assert.deepEqual(getSentimentCircuitPercentages(85), { upperCircuitPct: 17, lowerCircuitPct: 6.5 });
  assert.deepEqual(getSentimentCircuitPercentages(84), { upperCircuitPct: 16.8, lowerCircuitPct: 6.6 });
  assert.deepEqual(getSentimentCircuitPercentages(50), { upperCircuitPct: 10, lowerCircuitPct: 10 });
  assert.deepEqual(getSentimentCircuitPercentages(15), { upperCircuitPct: 6.5, lowerCircuitPct: 17 });
  assert.deepEqual(getSentimentCircuitPercentages(0), { upperCircuitPct: 5, lowerCircuitPct: 20 });
});

test('event impact drives movement even when the sentiment label disagrees', () => {
  const nowMs = Date.UTC(2026, 0, 1);

  const eventImpact = [{
    impactPercent: 25,
    sentiment: 'NEUTRAL',
    importance: 'CRITICAL',
    postedAt: new Date(nowMs).toISOString()
  }];
  const neutralImpact = [{
    impactPercent: 0,
    sentiment: 'NEUTRAL',
    importance: 'CRITICAL',
    postedAt: new Date(nowMs).toISOString()
  }];
  assert.ok(calculateEventDriftPercent(eventImpact, nowMs, 1000) > 0);
  assert.equal(calculateEventDriftPercent(neutralImpact, nowMs, 1000), 0);
});

test('market noise creates visible movement while event sentiment adds directional bias', () => {
  const nowMs = Date.UTC(2026, 0, 1);
  const bullishEvent = [{
    impactPercent: 25,
    sentiment: 'POSITIVE',
    importance: 'CRITICAL',
    postedAt: new Date(nowMs).toISOString()
  }];
  const bearishEvent = [{
    ...bullishEvent[0],
    impactPercent: -25,
    sentiment: 'NEGATIVE'
  }];

  assert.equal(calculateMarketMovePercent([], nowMs, 0, 1000), -0.15);
  assert.equal(calculateMarketMovePercent([], nowMs, 0.5, 1000), 0);
  assert.equal(calculateMarketMovePercent([], nowMs, 1, 1000), 0.15);
  assert.ok(calculateMarketMovePercent(bullishEvent, nowMs, 0.5, 1000) > 0);
  assert.ok(calculateMarketMovePercent(bearishEvent, nowMs, 0.5, 1000) < 0);
});

test('sentiment score adds sustained directional drift alongside event impact', () => {
  const nowMs = Date.UTC(2026, 0, 1);
  const event = [{
    impactPercent: 25,
    sentiment: 'POSITIVE',
    importance: 'CRITICAL',
    postedAt: new Date(nowMs).toISOString()
  }];

  assert.equal(calculateMarketMovePercent([], nowMs, 0.5, 1000, 50), 0);
  assert.equal(calculateMarketMovePercent([], nowMs, 0.5, 1000, 100), 0.0002);
  assert.equal(calculateMarketMovePercent([], nowMs, 0.5, 1000, 0), -0.0002);
  assert.ok(calculateMarketMovePercent([], nowMs, 0, 1000, 97) < 0);
  assert.ok(calculateMarketMovePercent([], nowMs, 1, 1000, 97) > 0);
  assert.ok(calculateMarketMovePercent([], nowMs, 0, 30000, 100) < 0);
  assert.ok(calculateMarketMovePercent([], nowMs, 1, 30000, 100) > 0);
  const strongBullishEvent = [{
    impactPercent: 25,
    sentiment: 'POSITIVE',
    importance: 'CRITICAL',
    postedAt: new Date(nowMs).toISOString()
  }];
  assert.ok(calculateMarketMovePercent(strongBullishEvent, nowMs, 0, 30000, 100) < 0);
  assert.ok(calculateMarketMovePercent(strongBullishEvent, nowMs, 1, 30000, 100) > 0);
  assert.ok(calculateMarketMovePercent([], nowMs, 0, 1000, 3) < 0);
  assert.ok(calculateMarketMovePercent(event, nowMs, 0.5, 1000, 100) >
    calculateMarketMovePercent(event, nowMs, 0.5, 1000, 50));
});

test('market is closed on weekends and NSE trading holidays', () => {
  assert.equal(isMarketOpenAt(Date.parse('2026-03-07T05:00:00.000Z')), false);
  assert.equal(isMarketOpenAt(Date.parse('2026-03-03T05:00:00.000Z')), false);

  const holidayStatus = getMarketStatus(Date.parse('2026-03-03T05:00:00.000Z'));
  assert.equal(holidayStatus.marketOpen, false);
  assert.equal(holidayStatus.tradingDay, false);
  assert.equal(holidayStatus.sessionPhase, 'closed');
  assert.equal(holidayStatus.holiday, 'Holi');

  assert.equal(getUpcomingTradingHoliday(Date.parse('2026-11-09T19:59:59+05:30')), null);
  const previousEvening = Date.parse('2026-11-09T20:00:00+05:30');
  assert.deepEqual(
    getUpcomingTradingHoliday(previousEvening),
    { date: '2026-11-10', holiday: 'Diwali-Balipratipada' }
  );
  assert.deepEqual(
    getMarketStatus(previousEvening).nextHoliday,
    { date: '2026-11-10', holiday: 'Diwali-Balipratipada' }
  );
  assert.equal(getUpcomingTradingHoliday(Date.parse('2026-03-01T12:00:00+05:30')), null);
  assert.equal(getUpcomingTradingHoliday(Date.parse('2026-03-02T19:59:59+05:30')), null);
  assert.deepEqual(
    getUpcomingTradingHoliday(Date.parse('2026-03-02T20:00:00+05:30')),
    { date: '2026-03-03', holiday: 'Holi' }
  );
  assert.equal(getMarketStatus(Date.parse('2026-03-03T12:00:00+05:30')).holiday, 'Holi');
});

test('weekend detection follows India Standard Time', () => {
  assert.equal(isWeekend(Date.parse('2026-03-07T00:00:00+05:30')), true);
  assert.equal(isWeekend(Date.parse('2026-03-08T23:59:59+05:30')), true);
  assert.equal(isWeekend(Date.parse('2026-03-09T00:00:00+05:30')), false);
});

test('Diwali Muhurat trading overrides the Sunday holiday only for its special session', () => {
  const beforePreOpen = Date.parse('2026-11-08T08:34:59.999Z');
  const preOpen = Date.parse('2026-11-08T08:35:00.000Z');
  const beforeTrading = Date.parse('2026-11-08T08:49:59.999Z');
  const tradingOpen = Date.parse('2026-11-08T08:50:00.000Z');
  const beforeClose = Date.parse('2026-11-08T09:59:59.999Z');
  const tradingClose = Date.parse('2026-11-08T10:00:00.000Z');

  assert.equal(isTradingDay(tradingOpen), true);
  assert.equal(isMarketOpenAt(beforePreOpen), false);
  assert.equal(isMarketOpenAt(preOpen), false);
  assert.equal(isMarketOpenAt(beforeTrading), false);
  assert.equal(isMarketOpenAt(tradingOpen), true);
  assert.equal(isMarketOpenAt(beforeClose), true);
  assert.equal(isMarketOpenAt(tradingClose), false);
  assert.equal(getMarketStatus(beforePreOpen).sessionPhase, 'closed');
  assert.equal(getMarketStatus(preOpen).sessionPhase, 'pre-opening');
  assert.equal(getMarketStatus(tradingOpen).sessionPhase, 'market-open');
  assert.equal(getMarketStatus(tradingClose).sessionPhase, 'closed');

  const status = getMarketStatus(tradingOpen);
  assert.equal(status.specialSession, 'Diwali Muhurat Trading');
  assert.equal(status.preOpeningStartsAt, '2026-11-08T08:35:00.000Z');
  assert.equal(status.preOpeningEndsAt, '2026-11-08T08:50:00.000Z');
  assert.equal(status.opensAt, '2026-11-08T08:50:00.000Z');
  assert.equal(status.closingAuctionEndsAt, '2026-11-08T09:45:00.000Z');
  assert.equal(status.closesAt, '2026-11-08T10:00:00.000Z');

  const session = getMarketSessionFor(tradingOpen);
  assert.deepEqual(session, {
    marketOpen: tradingOpen,
    marketClose: tradingClose
  });
  const followingDay = getMarketStatus(Date.parse('2026-11-09T08:50:00.000Z'));
  assert.equal(followingDay.specialSession, undefined);
  assert.equal(followingDay.opensAt, '2026-11-09T03:45:00.000Z');

  const sessions = getTradingSessionsBetween(
    Date.parse('2026-11-08T08:30:00.000Z'),
    Date.parse('2026-11-08T10:15:00.000Z')
  );
  assert.deepEqual(sessions, [{ start: tradingOpen, end: tradingClose, offset: 0 }]);

  const stock = {
    profile: { symbol: 'TEST', currentPrice: 100, startingPrice: 100 },
    priceTicks: []
  };
  ensureRichIntradayHistory(stock, Date.parse('2026-11-08T09:00:00.000Z'));
  assert.equal(stock.priceTicks[0].timestamp, '2026-11-08T08:50:00.000Z');
  assert.ok(stock.priceTicks.every(tick => isMarketOpenAt(Date.parse(tick.timestamp))));
});

test('historical chart sessions exclude non-trading hours and compress overnight gaps', () => {
  const sessions = getTradingSessionsBetween(
    Date.parse('2026-03-06T03:00:00.000Z'),
    Date.parse('2026-03-09T12:00:00.000Z')
  );

  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions.map(session => session.end - session.start), [
    6.25 * 60 * 60 * 1000,
    6.25 * 60 * 60 * 1000
  ]);
  assert.equal(sessions[0].offset, 0);
  assert.equal(sessions[1].offset, sessions[0].end - sessions[0].start);
  assert.ok(sessions.every(session =>
    isMarketOpenAt(session.start) &&
    !isMarketOpenAt(session.end)
  ));
});

test('historical chart can start at listing time and skips pre-listing hours', () => {
  const listingDuringSession = Date.parse('2026-03-04T08:00:00.000Z');
  const duringSession = getTradingSessionsBetween(
    listingDuringSession,
    Date.parse('2026-03-05T10:00:00.000Z')
  );
  assert.equal(duringSession[0].start, listingDuringSession);
  assert.equal(duringSession[0].offset, 0);

  const listingAfterClose = Date.parse('2026-03-04T11:00:00.000Z');
  const afterClose = getTradingSessionsBetween(
    listingAfterClose,
    Date.parse('2026-03-05T10:00:00.000Z')
  );
  assert.equal(afterClose[0].start, Date.parse('2026-03-05T03:45:00.000Z'));
});

test('intraday history is not generated before market open or on a holiday', () => {
  for (const timestamp of [
    Date.parse('2026-03-04T03:44:00.000Z'),
    Date.parse('2026-03-03T05:00:00.000Z')
  ]) {
    const stock = {
      profile: { symbol: 'TEST', currentPrice: 100, startingPrice: 100 },
      priceTicks: []
    };
    ensureRichIntradayHistory(stock, timestamp);
    assert.deepEqual(stock.priceTicks, []);
  }
});

test('intraday history and outage catch-up contain only open-session ticks', () => {
  const stock = {
    profile: { symbol: 'TEST', currentPrice: 100, startingPrice: 100 },
    priceTicks: []
  };
  ensureRichIntradayHistory(stock, Date.parse('2026-03-04T10:30:00.000Z'));
  assert.ok(stock.priceTicks.length > 0);
  assert.ok(stock.priceTicks.every(tick => isMarketOpenAt(Date.parse(tick.timestamp))));

  const resumedStock = {
    profile: { symbol: 'TEST', currentPrice: 100, startingPrice: 100 },
    priceTicks: [{ timestamp: '2026-03-06T09:59:00.000Z', price: 100, eventId: null }]
  };
  simulateCatchUpTicks(resumedStock, Date.parse('2026-03-09T05:00:00.000Z'));
  assert.ok(resumedStock.priceTicks.length > 1);
  assert.ok(resumedStock.priceTicks.every(tick => isMarketOpenAt(Date.parse(tick.timestamp))));
});
