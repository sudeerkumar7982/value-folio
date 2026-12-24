import express from 'express';
import cors from 'cors';
import { DB, computeStockSentiment } from './db/database.js';
import { analyzeLifeEvent } from './ai/sentimentEngine.js';
import { calculateNewPrice, calculateSectorUpdates, computeStockMetrics } from './engine/priceEngine.js';
import {
  calculateMarketMovePercent,
  regenerateRichIntradayHistory
} from '../shared/marketSimulation.js';
import {
  getMarketSessionFor,
  getMarketStatus,
  isMarketOpenAt,
  setTradingHolidays
} from '../shared/marketCalendar.js';

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;
let marketLiveEnabled = true;

function limitChartHistory(ticks, maxHistoricalPoints = 20000) {
  const recentCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const recentTicks = [];
  const olderTicks = [];
  const eventTicks = [];

  ticks.forEach(tick => {
    if (tick.eventId && !String(tick.eventId).startsWith('circuit-reset')) {
      eventTicks.push(tick);
    } else if (new Date(tick.timestamp).getTime() >= recentCutoff) {
      recentTicks.push(tick);
    } else {
      olderTicks.push(tick);
    }
  });

  const regularBudget = Math.max(maxHistoricalPoints - eventTicks.length, 4);
  if (olderTicks.length <= regularBudget) {
    return [...olderTicks, ...eventTicks, ...recentTicks].sort(
      (a, b) => new Date(a.timestamp) - new Date(b.timestamp)
    );
  }

  const bucketCount = Math.max(1, Math.floor(regularBudget / 4));
  const bucketSize = Math.ceil(olderTicks.length / bucketCount);
  const selected = new Set(eventTicks);
  for (let start = 0; start < olderTicks.length; start += bucketSize) {
    const end = Math.min(start + bucketSize, olderTicks.length);
    let low = start;
    let high = start;
    for (let i = start + 1; i < end; i++) {
      if (olderTicks[i].price < olderTicks[low].price) low = i;
      if (olderTicks[i].price > olderTicks[high].price) high = i;
    }
    selected.add(olderTicks[start]);
    selected.add(olderTicks[end - 1]);
    selected.add(olderTicks[low]);
    selected.add(olderTicks[high]);
  }

  return [...selected, ...recentTicks].sort(
    (a, b) => new Date(a.timestamp) - new Date(b.timestamp)
  );
}

app.use(cors());
app.use(express.json());

// Lightweight health check & ping endpoints for 24/7 keep-alive monitors
app.get('/healthz', (req, res) => res.status(200).send('OK'));
app.get('/ping', (req, res) => res.status(200).json({ status: 'alive', time: new Date().toISOString() }));
app.get('/readyz', async (req, res) => {
  try {
    await DB.healthCheck();
    res.status(200).json({ status: 'ready' });
  } catch (err) {
    res.status(503).json({ status: 'unavailable', error: err.message });
  }
});

// Serve static frontend assets from Vite build dist folder
app.use(express.static(path.join(__dirname, '../dist')));

app.get('/api/market/live', (req, res) => {
  res.json({ enabled: marketLiveEnabled });
});

app.get('/api/market/schedule', (req, res) => {
  res.json(getMarketStatus());
});

app.post('/api/market/live', (req, res) => {
  const { enabled } = req.body;
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled must be a boolean' });
  }
  marketLiveEnabled = enabled;
  res.json({ enabled: marketLiveEnabled });
});

// Get all listed stocks with sentiment scores & metrics
app.get('/api/stocks', async (req, res) => {
  try {
    const stocks = await DB.getAllStocks();
    res.json(stocks);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get/Set active stock symbol
app.get('/api/stocks/active', async (req, res) => {
  try {
    res.json({ activeSymbol: await DB.getActiveSymbol() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/stocks/active', async (req, res) => {
  try {
    const { symbol } = req.body;
    if (!symbol) return res.status(400).json({ error: 'Symbol required' });
    const active = await DB.setActiveSymbol(symbol);
    res.json({ activeSymbol: active });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/stocks/delete', async (req, res) => {
  try {
    const { symbol } = req.body;
    if (!symbol) return res.status(400).json({ error: 'Symbol required' });
    const result = await DB.deleteStock(symbol);
    res.json({ success: true, activeSymbol: result.activeSymbol });
  } catch (err) {
    res.status(err.message.endsWith('not found') ? 404 : 500).json({ error: err.message });
  }
});

// Get complete profile for active or specific stock
app.get('/api/stock/profile', async (req, res) => {
  try {
    const symbol = req.query.symbol || await DB.getActiveSymbol();
    const profile = await DB.getProfile(symbol);
    const sectors = await DB.getSectors(symbol);
    const priceTicks = await DB.getPriceTicks(symbol);
    const events = await DB.getEvents(symbol);
    const sentiment = computeStockSentiment({ profile, events });
    const metrics = computeStockMetrics(priceTicks, { profile, events, sentiment });
    const sinceMs = req.query.since ? Date.parse(req.query.since) : null;
    const responseTicks = Number.isFinite(sinceMs)
      ? priceTicks.filter(tick => new Date(tick.timestamp).getTime() > sinceMs)
      : limitChartHistory(priceTicks);

    if (profile) {
      profile.currentPrice = metrics.currentPrice;
    }

    res.json({
      profile,
      sectors,
      metrics,
      priceTicks: responseTicks,
      eventsCount: events.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- IPO ENDPOINTS (ValueFolio Launchpad) ---
app.get('/api/ipos', async (req, res) => {
  try {
    res.json(await DB.getIPOs());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/ipos/create', async (req, res) => {
  try {
    const newIPO = await DB.createIPO(req.body);
    res.json(newIPO);
  } catch (err) {
    res.status(err.message.includes('already') ? 409 : 500).json({ error: err.message });
  }
});

app.post('/api/ipos/list', async (req, res) => {
  try {
    const { ipoId } = req.body;
    if (!ipoId) return res.status(400).json({ error: 'ipoId is required' });
    const result = await DB.listIPOOnExchange(ipoId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/ipos/bid', async (req, res) => {
  try {
    const { ipoId, bidsCount } = req.body;
    if (!ipoId) return res.status(400).json({ error: 'ipoId is required' });
    const updated = await DB.bidIPO(ipoId, bidsCount || 1);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/ipos/delete', async (req, res) => {
  try {
    const { ipoId } = req.body;
    if (!ipoId) return res.status(400).json({ error: 'ipoId is required' });
    const ipos = await DB.deleteIPO(ipoId);
    res.json({ success: true, ipos });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete single news event
app.post('/api/events/delete', async (req, res) => {
  try {
    const { id, symbol } = req.body;
    if (!id) return res.status(400).json({ error: 'Event ID required' });
    const data = await DB.deleteEvent(id, symbol);
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update the title and description of a single news event
app.post('/api/events/update', async (req, res) => {
  try {
    const { id, title, description, symbol } = req.body;
    if (!id) return res.status(400).json({ error: 'Event ID required' });
    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'Event title is required' });
    }
    if (title.trim().length > 200 || typeof description !== 'string' || description.length > 2000) {
      return res.status(400).json({ error: 'Event title or description is invalid' });
    }

    const event = await DB.updateEvent(id, {
      title: title.trim(),
      description
    }, symbol);
    if (!event) return res.status(404).json({ error: 'Event not found' });
    res.json({ success: true, event });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Clear all newsfeed events
app.post('/api/events/clear', async (req, res) => {
  try {
    const { symbol } = req.body;
    const data = await DB.clearEvents(symbol);
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get life newsfeed events
app.get('/api/events', async (req, res) => {
  try {
    const symbol = req.query.symbol || await DB.getActiveSymbol();
    const events = await DB.getEvents(symbol);
    res.json(events);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Live AI Preview endpoint for life event analysis
app.post('/api/events/analyze', async (req, res) => {
  try {
    const { title, description, sector, symbol } = req.body;
    let targetSym = symbol || await DB.getActiveSymbol();
    let profile = await DB.getProfile(targetSym);

    if (!profile) {
      const all = await DB.getAllStocks();
      if (all.length > 0) {
        targetSym = all[0].symbol;
        profile = await DB.getProfile(targetSym);
      }
    }

    const priceTicks = await DB.getPriceTicks(targetSym);
    const events = await DB.getEvents(targetSym);
    const sectors = await DB.getSectors(targetSym);
    const sentiment = computeStockSentiment({ profile, events });
    const metrics = computeStockMetrics(priceTicks, { profile, events, sectors, sentiment });

    const currentPrice = metrics ? metrics.currentPrice : (profile ? profile.currentPrice : 100);
    const apiKey = profile ? profile.apiKey : '';

    if (!title || title.trim() === '') {
      return res.status(400).json({ error: 'Event title is required' });
    }

    const aiResult = await analyzeLifeEvent(title, description, sector, apiKey);
    const estimatedNewPrice = calculateNewPrice(currentPrice, aiResult.impactPercent, metrics.lowerCircuit, metrics.upperCircuit);

    res.json({
      ...aiResult,
      currentPrice,
      estimatedNewPrice,
      estimatedPriceChange: Number((estimatedNewPrice - currentPrice).toFixed(2))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Commit life event to market history
app.post('/api/events/commit', async (req, res) => {
  try {
    const { title, description, sector, customImpact, date, symbol } = req.body;
    let targetSym = symbol || await DB.getActiveSymbol();
    let profile = await DB.getProfile(targetSym);

    if (!targetSym || !profile) {
      const allStocks = await DB.getAllStocks();
      if (allStocks.length > 0) {
        targetSym = allStocks[0].symbol;
        profile = await DB.getProfile(targetSym);
      }
    }

    if (!targetSym || !profile) {
      return res.status(400).json({ error: 'No active stock found on exchange. Please create or list a stock first.' });
    }

    if (!title) return res.status(400).json({ error: 'Title required' });

    // Analyze AI sentiment
    const aiResult = await analyzeLifeEvent(title, description, sector, profile.apiKey || '');
    const impactPercent = customImpact !== undefined && customImpact !== null ? Number(customImpact) : aiResult.impactPercent;

    const previousPrice = profile.currentPrice;
    const priceTicks = await DB.getPriceTicks(targetSym);
    const sentiment = computeStockSentiment({ profile, events: await DB.getEvents(targetSym) });
    const metrics = computeStockMetrics(priceTicks, { profile, sentiment });
    const newPrice = calculateNewPrice(previousPrice, impactPercent, metrics.lowerCircuit, metrics.upperCircuit);

    // Update Sector Scores
    const currentSectors = await DB.getSectors(targetSym);
    const updatedSectors = calculateSectorUpdates(currentSectors, aiResult.primarySector, aiResult.sectorDelta);
    await DB.updateSectors(updatedSectors, targetSym);

    const todayStr = new Date().toISOString().split('T')[0];
    const eventTimestamp = (date && date !== todayStr)
      ? new Date(date).toISOString()
      : new Date().toISOString();

    // Save Event
    const newEvent = {
      id: `evt-${Date.now()}`,
      title,
      description: description || '',
      sector: aiResult.primarySector,
      sentiment: aiResult.sentiment,
      confidence: aiResult.confidence,
      importance: aiResult.importance,
      impactPercent,
      previousPrice,
      newPrice,
      postedAt: new Date().toISOString(),
      timestamp: eventTimestamp
    };

    await DB.addEvent(newEvent, targetSym);

    res.json({
      success: true,
      event: newEvent,
      newPrice,
      updatedSectors
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Execute virtual trading order
app.post('/api/trade', async (req, res) => {
  try {
    const { type, shares, symbol } = req.body;
    const targetSym = symbol || await DB.getActiveSymbol();
    const profile = await DB.getProfile(targetSym);

    if (!['BUY', 'SELL'].includes(type)) return res.status(400).json({ error: 'Invalid trade type' });
    if (!shares || shares <= 0) return res.status(400).json({ error: 'Shares must be > 0' });

    const result = await DB.executeTrade(type, Number(shares), profile.currentPrice, targetSym);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Get user trades
app.get('/api/trades', async (req, res) => {
  try {
    const symbol = req.query.symbol || await DB.getActiveSymbol();
    res.json(await DB.getTrades(symbol));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update Profile settings
app.post('/api/settings', async (req, res) => {
  try {
    const { symbol, ...updates } = req.body;
    const targetSym = symbol || await DB.getActiveSymbol();
    const updated = await DB.updateProfile(updates, targetSym);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Issue New Human Stock IPO Endpoint
app.post('/api/stock/create', async (req, res) => {
  try {
    const { symbol, name, bio, startingPrice, walletBalance, initialSectors } = req.body;
    if (!symbol || !name) {
      return res.status(400).json({ error: 'Ticker symbol and name are required' });
    }

    const freshStock = await DB.createNewStock({
      symbol,
      name,
      bio,
      startingPrice: startingPrice || 100,
      walletBalance: walletBalance || 10000,
      initialSectors
    });

    res.json(freshStock);
  } catch (err) {
    res.status(err.message.includes('already') ? 409 : 500).json({ error: err.message });
  }
});

async function advanceMarket(symbol) {
  if (!symbol) return null;

  const profile = await DB.getProfile(symbol);
  const sectors = await DB.getSectors(symbol);
  const events = await DB.getEvents(symbol);
  const sentimentData = computeStockSentiment({ profile, events });
  const priceTicks = await DB.getPriceTicks(symbol);
  const metrics = computeStockMetrics(priceTicks, { profile, events, sectors, sentiment: sentimentData });
  if (!isMarketOpenAt()) {
    return {
      currentPrice: profile?.currentPrice ?? metrics.currentPrice,
      priceTicks,
      metrics,
      sentiment: sentimentData,
      marketOpen: false
    };
  }
  const noise = calculateMarketMovePercent(events, Date.now(), Math.random(), 1000, sentimentData.sentimentScore);

  const newPrice = calculateNewPrice(profile ? profile.currentPrice : 100, noise, metrics.lowerCircuit, metrics.upperCircuit, 4);
  let label = noise > 0
    ? '📈 Bullish Market Movement'
    : noise < 0
      ? '📉 Bearish Market Movement'
      : '⚖️ Neutral Market Movement';

  if (newPrice >= metrics.upperCircuit) {
    label = `🔒 Upper Circuit Limit Hit (+${metrics.upperCircuitPct}%)`;
  } else if (newPrice <= metrics.lowerCircuit) {
    label = `🔒 Lower Circuit Limit Hit (-${metrics.lowerCircuitPct}%)`;
  }

  const updatedProfile = await DB.addMarketTick(newPrice, label, symbol);
  const updatedTicks = await DB.getPriceTicks(symbol);
  const updatedMetrics = computeStockMetrics(updatedTicks, { profile, events, sectors, sentiment: sentimentData });

  return {
    currentPrice: updatedProfile ? updatedProfile.currentPrice : newPrice,
    noise,
    priceTicks: updatedTicks,
    metrics: updatedMetrics,
    sentiment: sentimentData
  };
}

// Live Market Fluctuation Tick Endpoint
app.post('/api/stock/tick', async (req, res) => {
  try {
    const symbol = req.body.symbol || await DB.getActiveSymbol();
    res.json(await advanceMarket(symbol));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Reset Stock Data
app.post('/api/reset', async (req, res) => {
  try {
    const fresh = await DB.resetData();
    res.json(fresh);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Clear today's generated market ticks while preserving human life-event ticks.
app.post('/api/ticks/refresh', async (req, res) => {
  try {
    const symbol = req.body.symbol || await DB.getActiveSymbol();
    const nowMs = Date.now();
    const session = getMarketSessionFor(nowMs);
    if (!session || nowMs < session.marketOpen) {
      return res.status(409).json({ error: 'There is no active trading session to refresh.' });
    }

    const profile = await DB.getProfile(symbol);
    if (!profile) return res.status(404).json({ error: `Stock ${symbol} not found.` });

    const allTicks = await DB.getPriceTicks(symbol);
    const priorTicks = allTicks.filter(tick => Date.parse(tick.timestamp) < session.marketOpen);
    const priorClose = [...priorTicks].reverse().find(
      tick => Number.isFinite(Number(tick.price))
    );
    const openingPrice = Number(
      priorClose?.price ||
      profile.listingPrice ||
      profile.startingPrice ||
      profile.currentPrice ||
      100
    );
    const eventTicks = allTicks.filter(tick => {
      const timestamp = Date.parse(tick.timestamp);
      return timestamp >= session.marketOpen &&
        timestamp < session.marketClose &&
        tick.eventId &&
        !String(tick.eventId).startsWith('circuit-reset-');
    });
    const stock = {
      profile: { ...profile, currentPrice: openingPrice },
      priceTicks: [...priorTicks, ...eventTicks],
      events: await DB.getEvents(symbol)
    };

    regenerateRichIntradayHistory(stock, nowMs);
    await DB.replaceGeneratedSessionTicks(
      symbol,
      session.marketOpen,
      session.marketClose,
      stock.priceTicks,
      stock.profile.currentPrice
    );
    res.json({
      success: true,
      updatedTicks: stock.priceTicks.filter(tick => {
        const timestamp = Date.parse(tick.timestamp);
        return timestamp >= session.marketOpen &&
          timestamp < session.marketClose &&
          !tick.eventId;
      }).length,
      currentPrice: stock.profile.currentPrice,
      message: "Today's simulated history was regenerated; prior sessions and life-event ticks were preserved."
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// SPA Fallback Route
app.get('*', async (req, res) => {
  res.sendFile(path.join(__dirname, '../dist/index.html'));
});

DB.initialize().then(() => {
  let holidayRefreshInFlight = false;
  const refreshTradingHolidays = async () => {
    if (holidayRefreshInFlight) return;
    holidayRefreshInFlight = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch('https://www.nseindia.com/api/holiday-master?type=trading', {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 ValueFolio/1.0'
        },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`NSE holiday calendar returned HTTP ${response.status}`);
      const calendar = await response.json();
      if (!Array.isArray(calendar.CM)) throw new Error('NSE holiday calendar has no capital-market dates');
      const records = calendar.CM.map(({ tradingDate, description }) => {
        const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(tradingDate || '');
        if (!match) return null;
        const [, day, monthName, year] = match;
        const month = new Date(`${monthName} 1, 2000`).getMonth();
        if (Number.isNaN(month)) return null;
        return {
          date: `${year}-${String(month + 1).padStart(2, '0')}-${day}`,
          description
        };
      }).filter(Boolean);
      setTradingHolidays(records);
      console.log(`[calendar] Loaded ${records.length} NSE trading holidays`);
    } catch (err) {
      console.warn(`[calendar] Could not refresh NSE holiday calendar; using bundled dates: ${err.message}`);
    } finally {
      clearTimeout(timeout);
      holidayRefreshInFlight = false;
    }
  };
  refreshTradingHolidays();
  setInterval(refreshTradingHolidays, 24 * 60 * 60 * 1000);

  let marketTickInFlight = false;
  let historyCompactionInFlight = false;
  setInterval(async () => {
    if (!marketLiveEnabled || !isMarketOpenAt() || marketTickInFlight) return;
    marketTickInFlight = true;
    let releaseMarketTickLock;
    try {
      releaseMarketTickLock = await DB.acquireMarketTickLock();
      if (!releaseMarketTickLock) return;

      const allStocks = await DB.getAllStocks();
      if (Array.isArray(allStocks) && allStocks.length > 0) {
        for (const stock of allStocks) {
          if (stock && stock.symbol) {
            await advanceMarket(stock.symbol);
          }
        }
      } else {
        const activeSymbol = await DB.getActiveSymbol();
        if (activeSymbol) {
          await advanceMarket(activeSymbol);
        }
      }
    } catch (err) {
      console.error('Background market tick failed:', err.message);
    } finally {
      if (releaseMarketTickLock) {
        try {
          await releaseMarketTickLock();
        } catch (err) {
          console.error('Failed to release market tick lock:', err.message);
        }
      }
      marketTickInFlight = false;
    }
  }, 1000);

  const compactHistory = async () => {
    if (historyCompactionInFlight) return;
    historyCompactionInFlight = true;
    try {
      const removedTicks = await DB.compactPriceHistory();
      if (removedTicks > 0) {
        console.log(`[history] Compacted ${removedTicks} aged market ticks`);
      }
    } catch (err) {
      console.error('[history] Price-history compaction failed:', err.message);
    } finally {
      historyCompactionInFlight = false;
    }
  };
  setTimeout(compactHistory, 60 * 1000);
  setInterval(compactHistory, 24 * 60 * 60 * 1000);

  // External keep-alive pinging. Render spin-down can only be prevented by
  // traffic from outside the instance, so keep this failure-visible and bounded.
  const keepAliveUrl = process.env.RENDER_EXTERNAL_URL || process.env.KEEP_ALIVE_URL || 'https://value-folio.onrender.com';
  if (keepAliveUrl && !keepAliveUrl.includes('localhost')) {
    const pingUrl = `${keepAliveUrl.replace(/\/$/, '')}/ping`;
    let keepAliveFailures = 0;
    const keepAlivePing = async () => {
      const abortController = new AbortController();
      const activeTimeout = setTimeout(() => abortController.abort(), 15000);
      try {
        const response = await fetch(pingUrl, { signal: abortController.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        keepAliveFailures = 0;
        console.log(`Keep-alive ping OK: ${pingUrl}`);
      } catch (err) {
        keepAliveFailures += 1;
        console.warn(`Keep-alive ping failed (${keepAliveFailures}): ${err.message}`);
      } finally {
        clearTimeout(activeTimeout);
      }
    };

    setTimeout(keepAlivePing, 10 * 1000);
    setInterval(keepAlivePing, 5 * 60 * 1000);
    console.log(`Keep-alive configured: ${pingUrl}`);
  }

  app.listen(PORT, () => {
    console.log(`🚀 ValueFolio Human Life Stock Server running on port ${PORT}`);
  });
}).catch(err => {
  console.error('Failed to initialize persistent storage:', err);
  process.exit(1);
});
