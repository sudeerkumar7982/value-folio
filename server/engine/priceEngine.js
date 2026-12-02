/**
 * Price Engine & Market Metrics Calculator for Human Life Stocks
 */
import {
  getDailyCircuitAnchor,
  getSentimentCircuitPercentages
} from '../../shared/marketSimulation.js';
import { getMarketStatus } from '../../shared/marketCalendar.js';
import { getPriceRanges } from '../../shared/priceRanges.js';

export function getCircuitLimitsBySentiment(basePrice, sentimentData) {
  const base = Number(basePrice || 100);
  const score = sentimentData?.sentimentScore ?? 50;
  const sentiment = sentimentData?.sentiment ?? (
    score >= 80 ? 'VERY_BULLISH' :
    score >= 60 ? 'BULLISH' :
    score >= 40 ? 'NEUTRAL' :
    score >= 20 ? 'BEARISH' : 'VERY_BEARISH'
  );

  const { upperCircuitPct, lowerCircuitPct } = getSentimentCircuitPercentages(score);

  const upperCircuit = Number((base * (1 + upperCircuitPct / 100)).toFixed(2));
  const lowerCircuit = Number((base * (1 - lowerCircuitPct / 100)).toFixed(2));

  return {
    upperCircuit,
    lowerCircuit,
    upperCircuitPct,
    lowerCircuitPct,
    sentiment,
    sentimentScore: score
  };
}

export function calculateNewPrice(currentPrice, impactPercent, lowerCircuit, upperCircuit, precision = 2) {
  const multiplier = 1 + (impactPercent / 100);
  const rawPrice = currentPrice * multiplier;
  let newP = Number(rawPrice.toFixed(precision));
  if (lowerCircuit !== undefined && upperCircuit !== undefined) {
    newP = Math.min(Math.max(newP, lowerCircuit), upperCircuit);
  }
  return Number(Math.max(newP, 1.00).toFixed(precision));
}

export function calculateSectorUpdates(currentSectors, primarySector, delta) {
  const updated = { ...currentSectors };
  
  if (primarySector && updated[primarySector] !== undefined) {
    const newScore = Math.min(Math.max(updated[primarySector] + delta, 0), 100);
    updated[primarySector] = newScore;
  }

  return updated;
}

export function computeStockMetrics(priceHistory, stock = null, nowMs = Date.now()) {
  if (!priceHistory || priceHistory.length === 0) {
    const base = stock?.profile?.startingPrice || 100;
    const circuits = getCircuitLimitsBySentiment(base, stock?.sentiment);
    return {
      currentPrice: base,
      startingPrice: base,
      previousPrice: base,
      changeAmount: 0,
      changePercent: 0,
      totalChangeAmount: 0,
      totalChangePercent: 0,
      highPrice: base,
      lowPrice: base,
      todayHigh: null,
      todayLow: null,
      fiftyTwoWeekHigh: null,
      fiftyTwoWeekLow: null,
      totalEvents: 0,
      ...circuits
    };
  }

  const todayDate = getMarketStatus(nowMs).date;
  const startOfDayMs = Date.parse(`${todayDate}T00:00:00+05:30`);
  const sorted = priceHistory
    .filter(tick => Number.isFinite(Date.parse(tick.timestamp)) &&
      Date.parse(tick.timestamp) <= nowMs &&
      Number.isFinite(Number(tick.price)))
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  const ticksBeforeToday = sorted.filter(t => new Date(t.timestamp).getTime() < startOfDayMs);

  let openingPrice;
  if (ticksBeforeToday.length > 0) {
    openingPrice = ticksBeforeToday[ticksBeforeToday.length - 1].price;
  } else if (stock?.profile?.listingPrice) {
    openingPrice = stock.profile.listingPrice;
  } else if (stock?.profile?.startingPrice) {
    openingPrice = stock.profile.startingPrice;
  } else if (sorted.length > 0) {
    openingPrice = sorted[0].price;
  } else {
    openingPrice = 100;
  }

  const circuitAnchorPrice = getDailyCircuitAnchor(
    sorted,
    stock?.profile?.listingPrice || stock?.profile?.startingPrice || openingPrice,
    nowMs
  );
  const circuits = getCircuitLimitsBySentiment(circuitAnchorPrice, stock?.sentiment);
  const prices = sorted.map(p => p.price);

  const currentPrice = prices[prices.length - 1];
  const startingPrice = openingPrice;
  const previousPrice = prices.length > 1 ? prices[prices.length - 2] : startingPrice;
  const priceRanges = getPriceRanges(sorted, nowMs);

  const changeAmount = Number((currentPrice - previousPrice).toFixed(2));
  const changePercent = previousPrice > 0 ? Number(((changeAmount / previousPrice) * 100).toFixed(2)) : 0;

  const totalChangeAmount = Number((currentPrice - startingPrice).toFixed(2));
  const totalChangePercent = startingPrice > 0 ? Number(((totalChangeAmount / startingPrice) * 100).toFixed(2)) : 0;

  return {
    currentPrice,
    startingPrice,
    previousPrice,
    changeAmount,
    changePercent,
    totalChangeAmount,
    totalChangePercent,
    highPrice: Math.max(...prices),
    lowPrice: Math.min(...prices),
    ...priceRanges,
    totalEvents: priceHistory.filter(h => h.eventId !== null).length,
    ...circuits
  };
}
