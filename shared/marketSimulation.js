import { getMarketSessionFor, isMarketOpenAt } from './marketCalendar.js';
import { computeStockSentiment } from './stockSentiment.js';

/**
 * Weighted human news and sentiment provide gentle directional drift; bounded
 * noise keeps simulated intraday prices visibly volatile between events.
 */

const EVENT_IMPORTANCE_WEIGHTS = {
  LOW: 0.7,
  MEDIUM: 1,
  HIGH: 1.6,
  CRITICAL: 2.2
};
const EVENT_IMPACT_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MARKET_NOISE_PER_SECOND_PERCENT = 0.15;
const MAX_SENTIMENT_SCORE_DRIFT_PER_SECOND_PERCENT = 0.0002;

function formatMarketTime(timestampMs) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).format(timestampMs);
}

function getCircuitLimits(anchorPrice, upperCircuitPct, lowerCircuitPct) {
  return {
    upperCircuit: Number((anchorPrice * (1 + upperCircuitPct / 100)).toFixed(2)),
    lowerCircuit: Math.max(1.0, Number((anchorPrice * (1 - lowerCircuitPct / 100)).toFixed(2)))
  };
}

export function getLatestCircuitReset(priceTicks, nowMs = Date.now()) {
  const session = getMarketSessionFor(nowMs);
  if (!session || !Array.isArray(priceTicks)) return null;

  return [...priceTicks].reverse().find(tick => tick.eventId &&
    String(tick.eventId).startsWith('circuit-reset-') &&
    Date.parse(tick.timestamp) >= session.marketOpen &&
    Date.parse(tick.timestamp) <= nowMs) || null;
}

export function getDailyCircuitAnchor(priceTicks, startingPrice, nowMs = Date.now()) {
  const session = getMarketSessionFor(nowMs);
  const base = Number(startingPrice) > 0 ? Number(startingPrice) : 100;
  if (!session || !Array.isArray(priceTicks) || priceTicks.length === 0) return base;

  const priorCloseTick = [...priceTicks].reverse().find(tick => {
    const timestamp = Date.parse(tick.timestamp);
    return Number.isFinite(timestamp) &&
      timestamp < session.marketOpen &&
      Number.isFinite(Number(tick.price));
  });

  if (priorCloseTick) return Number(priorCloseTick.price);

  const openingTicks = priceTicks.filter(tick => {
    const timestamp = Date.parse(tick.timestamp);
    return timestamp >= session.marketOpen &&
      timestamp <= nowMs &&
      Number.isFinite(Number(tick.price));
  });
  if (openingTicks.length > 0) return Number(openingTicks[0].price);

  return base;
}

export function getSentimentCircuitPercentages(sentimentScore) {
  const score = Math.max(0, Math.min(100, Number(sentimentScore) || 0));
  if (score >= 80) return { upperCircuitPct: 20, lowerCircuitPct: 5 };
  if (score >= 60) return { upperCircuitPct: 15, lowerCircuitPct: 8 };
  if (score >= 40) return { upperCircuitPct: 10, lowerCircuitPct: 10 };
  if (score >= 20) return { upperCircuitPct: 8, lowerCircuitPct: 15 };
  return { upperCircuitPct: 5, lowerCircuitPct: 20 };
}

export function calculateEventDriftPercent(events, nowMs = Date.now(), intervalMs = 1000) {
  const intervalScale = Math.max(0, intervalMs) / 30000;
  let weightedImpact = 0;
  let totalWeight = 0;

  for (const event of Array.isArray(events) ? events : []) {
    if (!event) continue;
    const impact = Number(event.impactPercent);
    const sentimentSign = event.sentiment === 'POSITIVE' ? 1 : event.sentiment === 'NEGATIVE' ? -1 : 0;
    const signedImpact = Number.isFinite(impact) && impact !== 0
      ? impact
      : sentimentSign * 10;
    if (!signedImpact) continue;

    const postedAt = Date.parse(event.postedAt || event.timestamp || '');
    if (Number.isFinite(postedAt) && postedAt > nowMs) continue;
    const ageMs = Number.isFinite(postedAt) ? nowMs - postedAt : 0;
    const recencyWeight = Math.pow(0.5, ageMs / EVENT_IMPACT_HALF_LIFE_MS);
    const importanceWeight = EVENT_IMPORTANCE_WEIGHTS[event.importance] || EVENT_IMPORTANCE_WEIGHTS.MEDIUM;
    const weight = recencyWeight * importanceWeight;

    weightedImpact += Math.max(-35, Math.min(35, signedImpact)) / 25 * weight;
    totalWeight += weight;
  }

  if (totalWeight === 0) return 0;
  const eventStrength = Math.max(-1, Math.min(1, weightedImpact / totalWeight));
  return eventStrength * 0.02 * intervalScale;
}

export function calculateMarketMovePercent(
  events,
  nowMs = Date.now(),
  randomValue = Math.random(),
  intervalMs = 1000,
  sentimentScore = 50
) {
  const boundedRandom = Math.max(0, Math.min(1, randomValue));
  const intervalScale = Math.sqrt(Math.max(0, intervalMs) / 1000);
  const marketNoise = (boundedRandom * 2 - 1) * MAX_MARKET_NOISE_PER_SECOND_PERCENT * intervalScale;
  const parsedSentimentScore = Number(sentimentScore);
  const boundedSentimentScore = Number.isFinite(parsedSentimentScore)
    ? Math.max(0, Math.min(100, parsedSentimentScore))
    : 50;
  const scoreDrift = ((boundedSentimentScore - 50) / 50) *
    MAX_SENTIMENT_SCORE_DRIFT_PER_SECOND_PERCENT *
    Math.max(0, intervalMs) / 1000;
  const newsDrift = calculateEventDriftPercent(events, nowMs, intervalMs);

  return Number((marketNoise + newsDrift + scoreDrift).toFixed(4));
}

/**
 * Computes dynamic circuit limits and sentiment parameters for a stock.
 * Circuits are wide safety-nets for extreme life events — not daily constraints.
 */
function getStockMarketParams(stock, nowMs = Date.now()) {
  const startingPrice = Number(stock.profile?.startingPrice || stock.profile?.listingPrice || 100);

  const { sentimentScore } = computeStockSentiment(stock);

  const { upperCircuitPct, lowerCircuitPct } = getSentimentCircuitPercentages(sentimentScore);
  const circuitAnchorPrice = getDailyCircuitAnchor(stock.priceTicks, startingPrice, nowMs);
  const { upperCircuit, lowerCircuit } = getCircuitLimits(circuitAnchorPrice, upperCircuitPct, lowerCircuitPct);

  return { sentimentScore, upperCircuitPct, lowerCircuitPct, circuitAnchorPrice, upperCircuit, lowerCircuit };
}

/**
 * Simulates elapsed market ticks using only the stock's news and sentiment.
 */
export function simulateCatchUpTicks(stock, targetNowMs = Date.now(), maxTicksToGenerate = 1200) {
  if (!stock || !stock.profile) return stock;

  if (!Array.isArray(stock.priceTicks) || stock.priceTicks.length === 0) {
    ensureRichIntradayHistory(stock, targetNowMs);
    return stock;
  }

  const lastTick   = stock.priceTicks[stock.priceTicks.length - 1];
  const lastTimeMs = new Date(lastTick.timestamp).getTime();
  if (isNaN(lastTimeMs) || targetNowMs <= lastTimeMs) return stock;

  const elapsedMs = targetNowMs - lastTimeMs;
  if (elapsedMs < 2500) return stock;

  // Dynamic step — denser for shorter gaps, coarser for long outages
  let stepMs;
  if      (elapsedMs > 7 * 24 * 3600 * 1000) stepMs = Math.max(3600 * 1000, Math.floor(elapsedMs / maxTicksToGenerate));
  else if (elapsedMs > 24 * 3600 * 1000)     stepMs = Math.max(10 * 60 * 1000, Math.floor(elapsedMs / maxTicksToGenerate));
  else if (elapsedMs > 6 * 3600 * 1000)      stepMs = Math.max(30 * 1000, Math.floor(elapsedMs / maxTicksToGenerate));
  else if (elapsedMs > 60 * 60 * 1000)       stepMs = 20 * 1000;
  else if (elapsedMs > 10 * 60 * 1000)       stepMs = 8 * 1000;
  else if (elapsedMs > 2 * 60 * 1000)        stepMs = 4 * 1000;
  else                                        stepMs = 2 * 1000;

  const marketParams = getStockMarketParams(stock, targetNowMs);
  const { upperCircuitPct, lowerCircuitPct, sentimentScore } = marketParams;
  let { upperCircuit, lowerCircuit } = marketParams;
  let simPrice      = Number(stock.profile.currentPrice || lastTick.price || 100);
  let currentTimeMs = lastTimeMs + stepMs;
  let tickIndex     = 0;

  while (currentTimeMs <= targetNowMs && tickIndex < maxTicksToGenerate) {
    if (!isMarketOpenAt(currentTimeMs)) {
      currentTimeMs += stepMs;
      continue;
    }

    const noise = calculateMarketMovePercent(stock.events, currentTimeMs, Math.random(), stepMs, sentimentScore);

    const rawPrice = simPrice * (1 + noise / 100);
    const hitUpper = rawPrice >= upperCircuit;
    const hitLower = rawPrice <= lowerCircuit;
    simPrice = Number(Math.min(Math.max(rawPrice, lowerCircuit), upperCircuit).toFixed(4));
    if (simPrice < 1.0) simPrice = 1.0;

    const tickLabel = hitUpper
      ? `🔒 Upper Circuit Limit Hit (+${upperCircuitPct}%)`
      : hitLower
        ? `🔒 Lower Circuit Limit Hit (-${lowerCircuitPct}%)`
        : noise > 0 ? '📈 Bullish Market Movement' : noise < 0 ? '📉 Bearish Market Movement' : '⚖️ Neutral Market Movement';

    stock.priceTicks.push({
      timestamp: new Date(currentTimeMs).toISOString(),
      price:     simPrice,
      eventId:   null,
      label:     tickLabel
    });

    if (hitUpper || hitLower) {
      // Daily circuit limits stay fixed for this session. They are not re-anchored
      // after a limit is hit.
    }

    currentTimeMs += stepMs;
    tickIndex++;
  }

  stock.profile.currentPrice = simPrice;
  return stock;
}

/**
 * Backfills today's intraday history using only the stock's news and sentiment.
 */
export function ensureRichIntradayHistory(stock, targetNowMs = Date.now()) {
  if (!stock || !stock.profile) return stock;
  if (!Array.isArray(stock.priceTicks)) stock.priceTicks = [];

  const session = getMarketSessionFor(targetNowMs);
  if (!session) return stock;
  const { marketOpen: marketOpenMs, marketClose: marketCloseMs } = session;
  if (targetNowMs < marketOpenMs) return stock;
  const historyEndMs = Math.min(targetNowMs, marketCloseMs - 1000);

  const hasSessionMarketTicks = stock.priceTicks.some(tick => {
    const timestamp = Date.parse(tick.timestamp);
    return timestamp >= marketOpenMs &&
      timestamp <= historyEndMs &&
      (!tick.eventId || String(tick.eventId).startsWith('circuit-reset-'));
  });
  if (hasSessionMarketTicks) return stock;

  const marketParams = getStockMarketParams(stock, targetNowMs);
  const { upperCircuitPct, lowerCircuitPct, sentimentScore } = marketParams;
  let { upperCircuit, lowerCircuit } = marketParams;
  // Start from the current price so generated ticks preserve the existing level.
  const openAnchor = Number(
    stock.profile.currentPrice ||
    stock.profile.listingPrice ||
    stock.profile.startingPrice ||
    100
  );

  const preservedTicks = stock.priceTicks.filter(tick => {
    const timestamp = Date.parse(tick.timestamp);
    return timestamp < marketOpenMs ||
      timestamp >= marketCloseMs ||
      (timestamp >= marketOpenMs &&
        timestamp <= historyEndMs &&
        tick.eventId &&
        !String(tick.eventId).startsWith('circuit-reset-'));
  });
  const durationMs = historyEndMs - marketOpenMs;
  if (durationMs <= 0) return stock;
  const numSteps   = Math.min(360, Math.max(80, Math.floor(durationMs / 30000))); // ~30s per step
  const stepMs     = Math.floor(durationMs / numSteps);
  const sessionEventTicks = stock.priceTicks
    .filter(tick => {
      const timestamp = Date.parse(tick.timestamp);
      return timestamp >= marketOpenMs &&
        timestamp <= historyEndMs &&
        tick.eventId &&
        !String(tick.eventId).startsWith('circuit-reset-');
    })
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  let currentP    = openAnchor;
  let nextEventIndex = 0;
  const generated  = [];

  for (let i = 0; i <= numSteps; i++) {
    const tMs = marketOpenMs + i * stepMs;
    if (tMs > historyEndMs) break;

    if (i === 0) {
      generated.push({
        timestamp: new Date(tMs).toISOString(),
        price: currentP,
        eventId: null,
        label: `🔔 Market Open (${formatMarketTime(marketOpenMs)} IST)`
      });
      continue;
    }

    let eventAtCurrentTime = false;
    while (
      nextEventIndex < sessionEventTicks.length &&
      Date.parse(sessionEventTicks[nextEventIndex].timestamp) <= tMs
    ) {
      const eventTick = sessionEventTicks[nextEventIndex];
      const eventTimestamp = Date.parse(eventTick.timestamp);
      const eventPrice = Number(eventTick.price);
      if (Number.isFinite(eventPrice) && eventPrice > 0) {
        currentP = Math.min(Math.max(eventPrice, lowerCircuit), upperCircuit);
      }
      eventAtCurrentTime = eventAtCurrentTime || eventTimestamp === tMs;
      nextEventIndex++;
    }

    if (eventAtCurrentTime) continue;

    const noise = calculateMarketMovePercent(stock.events, tMs, Math.random(), stepMs, sentimentScore);

    const rawPrice = currentP * (1 + noise / 100);
    const hitUpper = rawPrice >= upperCircuit;
    const hitLower = rawPrice <= lowerCircuit;
    currentP = Number(Math.min(Math.max(rawPrice, lowerCircuit), upperCircuit).toFixed(4));
    if (currentP < 1.0) currentP = 1.0;

    const label = hitUpper
      ? `🔒 Upper Circuit Limit Hit (+${upperCircuitPct}%)`
      : hitLower
        ? `🔒 Lower Circuit Limit Hit (-${lowerCircuitPct}%)`
        : noise > 0 ? '📈 Bullish Market Movement' : noise < 0 ? '📉 Bearish Market Movement' : '⚖️ Neutral Market Movement';
    generated.push({ timestamp: new Date(tMs).toISOString(), price: currentP, eventId: null, label });
    if (hitUpper || hitLower) {
      // Keep the same daily circuit band after a limit is hit.
    }
  }

  stock.priceTicks = [...preservedTicks, ...generated].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );
  stock.profile.currentPrice = currentP;

  return stock;
}

export function regenerateRichIntradayHistory(stock, targetNowMs = Date.now()) {
  if (!stock || !stock.profile || !Array.isArray(stock.priceTicks)) return stock;

  const session = getMarketSessionFor(targetNowMs);
  if (!session || targetNowMs < session.marketOpen) return stock;

  const preservedTicks = stock.priceTicks.filter(
    tick => Date.parse(tick.timestamp) < session.marketOpen
      || Date.parse(tick.timestamp) >= session.marketClose
  );
  const priorTicks = preservedTicks.filter(
    tick => Date.parse(tick.timestamp) < session.marketOpen
  );
  const priorClose = [...priorTicks].reverse().find(
    tick => Number.isFinite(Number(tick.price))
  );
  const openingPrice = Number(
    priorClose?.price ||
    stock.profile.listingPrice ||
    stock.profile.startingPrice ||
    stock.profile.currentPrice ||
    100
  );
  const sessionEventTicks = stock.priceTicks.filter(tick => {
    const timestamp = Date.parse(tick.timestamp);
    return timestamp >= session.marketOpen &&
      timestamp <= targetNowMs &&
      tick.eventId &&
      !String(tick.eventId).startsWith('circuit-reset-');
  });

  stock.priceTicks = [...preservedTicks, ...sessionEventTicks];
  stock.profile.currentPrice = openingPrice;
  return ensureRichIntradayHistory(stock, targetNowMs);
}