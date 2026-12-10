import React, { useState, useEffect, useRef } from 'react';
import StockHeader from './components/StockHeader.jsx';
import { StockChart } from './components/StockChart.jsx';
import { TodayHighlights } from './components/TodayHighlights.jsx';
import { LifeNewsFeed } from './components/LifeNewsFeed.jsx';
import { AddEventModal } from './components/AddEventModal.jsx';
import { TradingExchange } from './components/TradingExchange.jsx';
import { SettingsModal } from './components/SettingsModal.jsx';
import { CreateStockModal } from './components/CreateStockModal.jsx';
import { IPOHub } from './components/IPOHub.jsx';
import { MarketScreener } from './components/MarketScreener.jsx';
import { MarketDepth } from './components/MarketDepth.jsx';
import { PortfolioModal } from './components/PortfolioModal.jsx';
import { Activity, ShieldCheck, Flame, TrendingUp, TrendingDown, Plus, BarChart2, DollarSign, Rocket, Trash2, Clock } from 'lucide-react';
import { API, getApiBaseUrl } from './utils/api.js';
import { getMarketStatus, isWeekend } from '../shared/marketCalendar.js';

export default function App() {
  const [weekendMaintenance, setWeekendMaintenance] = useState(() => isWeekend());

  useEffect(() => {
    const updateMaintenanceStatus = () => setWeekendMaintenance(isWeekend());
    const interval = setInterval(updateMaintenanceStatus, 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  if (weekendMaintenance) return <WeekendMaintenance />;
  return <AppContent />;
}

function WeekendMaintenance() {
  return (
    <main className="min-h-screen bg-[#F7F6F1] flex items-center justify-center px-6 py-12 font-['Plus_Jakarta_Sans',sans-serif]">
      <section className="w-full max-w-lg rounded-3xl border border-[#E5E7EB] bg-white p-8 text-center shadow-sm sm:p-12">
        <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
          <Clock className="h-8 w-8" />
        </div>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-600">Scheduled weekend maintenance</p>
        <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-slate-900">ValueFolio is under maintenance</h1>
        <p className="mt-4 text-sm leading-6 text-slate-500">
          The site is unavailable on Saturdays and Sundays while we perform scheduled maintenance.
        </p>
        <div className="mt-8 rounded-xl bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-600">
          We’ll be back on Monday • India Standard Time
        </div>
      </section>
    </main>
  );
}

function AppContent() {
  const [activeTab, setActiveTab] = useState('DASHBOARD'); // DASHBOARD, IPO_HUB, WATCHLIST
  const [activeSymbol, setActiveSymbol] = useState('');
  const [data, setData] = useState(null);
  const [events, setEvents] = useState([]);
  const [stocksList, setStocksList] = useState([]);
  const [iposList, setIposList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isLiveActive, setIsLiveActive] = useState(true);
  const [marketSession, setMarketSession] = useState(getMarketStatus());
  const [isDarkMode, setIsDarkMode] = useState(() => localStorage.getItem('valuefolio-theme') === 'dark');
  const [serverStatus, setServerStatus] = useState('checking');
  const notifiedServerOfflineRef = useRef(false);
  const lastTickTimestampRef = useRef(null);

  // Modals state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isTradeOpen, setIsTradeOpen] = useState(false);
  const [isPortfolioOpen, setIsPortfolioOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Fetch complete stock profile & data
  const loadData = async (symbolToLoad = null) => {
    try {
      const allStocks = await API.getAllStocks();
      const allIPOs = await API.getIPOs();
      setStocksList(allStocks || []);
      setIposList(allIPOs || []);

      if (allStocks && allStocks.length > 0) {
        const availableSymbols = allStocks.map(s => s.symbol);
        let targetSym = symbolToLoad || activeSymbol;
        
        if (!targetSym || !availableSymbols.includes(targetSym)) {
          targetSym = availableSymbols[0];
        }

        let profileData = await API.getProfile(targetSym);
        let eventsData = await API.getEvents(targetSym);

        if (!profileData || !profileData.profile) {
          targetSym = availableSymbols[0];
          profileData = await API.getProfile(targetSym);
          eventsData = await API.getEvents(targetSym);
        }

        setData(profileData);
        setEvents(eventsData || []);
        setActiveSymbol(targetSym);
        const latestTick = profileData?.priceTicks?.[profileData.priceTicks.length - 1];
        lastTickTimestampRef.current = latestTick?.timestamp || null;
      } else {
        setData(null);
        setEvents([]);
        setActiveSymbol('');
      }
    } catch (err) {
      console.error('Failed to load stock data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkServer = async () => {
      const baseUrl = getApiBaseUrl();
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        const response = await fetch(`${baseUrl}/healthz`, { signal: controller.signal });
        clearTimeout(timeout);
        if (!response.ok) throw new Error(`Server returned HTTP ${response.status}`);
        if (!cancelled) {
          setServerStatus('online');
          notifiedServerOfflineRef.current = false;
        }
      } catch (err) {
        if (cancelled) return;
        setServerStatus('offline');
        if (!notifiedServerOfflineRef.current) {
          notifiedServerOfflineRef.current = true;
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('ValueFolio server is offline', {
              body: 'The cloud server is starting or unavailable. Your local data remains accessible.'
            });
          }
        }
      }
    };

    checkServer();
    const interval = setInterval(checkServer, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    API.getMarketLive().then(setIsLiveActive);
  }, []);

  useEffect(() => {
    let refreshInFlight = false;
    const interval = setInterval(async () => {
      if (refreshInFlight) return;
      refreshInFlight = true;

      try {
        const allStocks = await API.getAllStocks();
        setStocksList(allStocks || []);
      } catch (err) {
        console.warn('Sentiment refresh error:', err.message);
      } finally {
        refreshInFlight = false;
      }
    }, 5000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const refreshSchedule = async () => setMarketSession(await API.getMarketSchedule());
    refreshSchedule();
    const interval = setInterval(refreshSchedule, 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const theme = isDarkMode ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('valuefolio-theme', theme);
  }, [isDarkMode]);

  const handleToggleLive = async () => {
    const nextLiveState = !isLiveActive;
    setIsLiveActive(nextLiveState);
    if (!await API.setMarketLive(nextLiveState)) {
      setIsLiveActive(!nextLiveState);
    }
  };

  const handleSelectStock = async (symbol) => {
    setActiveTab('DASHBOARD');
    setLoading(true);
    setActiveSymbol(symbol);
    await API.setActiveSymbol(symbol);
    await loadData(symbol);
  };

  const handleDeleteStock = async (symbol) => {
    if (window.confirm(`Delete ${symbol} stock from the live exchange market?`)) {
      try {
        await API.deleteStock(symbol);
        const remaining = await API.getAllStocks();
        if (remaining.length > 0) {
          await handleSelectStock(remaining[0].symbol);
        } else {
          setData(null);
          setActiveSymbol('');
          setStocksList([]);
          await loadData();
        }
      } catch (err) {
        window.alert(`Unable to delete ${symbol}: ${err.message}`);
      }
    }
  };

  // Refresh the server-owned market price while live updates are enabled.
  useEffect(() => {
    if (!isLiveActive || !marketSession.marketOpen || loading || !activeSymbol) return;

    let refreshInFlight = false;
    const interval = setInterval(async () => {
      if (refreshInFlight) return;
      refreshInFlight = true;

      try {
        const profileData = await API.getProfile(activeSymbol, lastTickTimestampRef.current);
        if (profileData?.profile) {
          const tickMetrics = profileData.metrics || {};

          setData(prev => {
            if (!prev) return prev;
            const previousTicks = prev.priceTicks || [];
            const newTicks = profileData.priceTicks || [];
            const priceTicks = newTicks.length > 0
              ? [...previousTicks, ...newTicks].slice(-86400)
              : previousTicks;
            const latestTick = priceTicks[priceTicks.length - 1];
            if (latestTick) lastTickTimestampRef.current = latestTick.timestamp;

            return {
              ...prev,
              ...profileData,
              profile: { ...prev.profile, ...profileData.profile },
              priceTicks,
              metrics: profileData.metrics || prev.metrics
            };
          });

          setStocksList(prev => prev.map(stock => stock.symbol === activeSymbol ? {
            ...stock,
            currentPrice: profileData.profile.currentPrice,
            changeAmount: tickMetrics.totalChangeAmount ?? stock.changeAmount,
            changePercent: tickMetrics.totalChangePercent ?? stock.changePercent,
            upperCircuit: tickMetrics.upperCircuit ?? stock.upperCircuit,
            lowerCircuit: tickMetrics.lowerCircuit ?? stock.lowerCircuit,
            upperCircuitPct: tickMetrics.upperCircuitPct ?? stock.upperCircuitPct,
            lowerCircuitPct: tickMetrics.lowerCircuitPct ?? stock.lowerCircuitPct
          } : stock));
        }
      } catch (e) {
        console.warn('Live market refresh error:', e.message);
      } finally {
        refreshInFlight = false;
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [isLiveActive, marketSession.marketOpen, loading, activeSymbol]);

  const handleDeleteSingleEvent = async (id) => {
    if (window.confirm('Delete this single news event?')) {
      await API.deleteEvent(id);
      loadData();
    }
  };

  const handleEditEvent = async (id, updates) => {
    await API.updateEvent(id, updates, activeSymbol);
    await loadData(activeSymbol);
  };

  const handleClearEvents = async () => {
    if (window.confirm('Delete all human news feed events? Stock price will return to base IPO listing price.')) {
      await API.clearEvents();
      loadData();
    }
  };

  const handleResetData = async () => {
    if (window.confirm('Reset all stock events and price history back to initial clean IPO state?')) {
      await API.reset();
      loadData();
    }
  };

  if (loading && stocksList.length > 0 && !data) {
    return (
      <div className="min-h-screen bg-[#F7F6F1] flex items-center justify-center text-slate-500 font-mono">
        <div className="flex flex-col items-center space-y-3">
          <Activity className="w-8 h-8 text-blue-500 animate-spin" />
          <span>Connecting to ValueFolio Human Life Stock Exchange...</span>
        </div>
      </div>
    );
  }

  const profile = data?.profile || null;
  const metrics = data?.metrics || null;
  const priceTicks = data?.priceTicks || [];
  const localMarketSession = getMarketStatus();
  const holidayNotice = marketSession.holiday && !marketSession.tradingDay
    ? { date: marketSession.date, holiday: marketSession.holiday }
    : marketSession.nextHoliday;
  const isMuhuratDate = localMarketSession.date === '2026-11-08';
  const muhuratNow = Date.now();
  const muhuratStatus = !isMuhuratDate
    ? (localMarketSession.date < '2026-11-08' ? 'Upcoming' : 'Session complete')
    : localMarketSession.sessionPhase === 'market-open'
      ? 'Live Now'
      : localMarketSession.sessionPhase === 'pre-opening'
        ? 'Pre-opening'
        : muhuratNow < Date.parse(localMarketSession.preOpeningStartsAt)
          ? 'Scheduled today'
          : 'Session complete';

  return (
    <div className="min-h-screen bg-[#F7F6F1] text-slate-800 flex flex-col font-['Plus_Jakarta_Sans',sans-serif]">
      
      {/* Top Navigation / Stock Header */}
      <StockHeader
        profile={profile}
        metrics={metrics}
        stocks={stocksList}
        activeSymbol={activeSymbol || (stocksList[0]?.symbol || '')}
        onSelectStock={handleSelectStock}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenCreateModal={() => setIsCreateOpen(true)}
        onOpenAddModal={() => setIsAddOpen(true)}
        onOpenTradeModal={() => setIsTradeOpen(true)}
        onOpenPortfolioModal={() => setIsPortfolioOpen(true)}
        onOpenSettingsModal={() => setIsSettingsOpen(true)}
        onReset={handleResetData}
        isLiveActive={isLiveActive}
        marketSession={marketSession}
        onToggleLive={handleToggleLive}
        isDarkMode={isDarkMode}
        onToggleTheme={() => setIsDarkMode(current => !current)}
        serverStatus={serverStatus}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">

        {activeTab === 'DASHBOARD' && (
          <section className="flex flex-col gap-3 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 via-white to-indigo-50 p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-blue-100 p-2.5 text-blue-700">
                <Clock className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-800">Regular NSE market hours</h2>
                <p className="mt-1 text-sm text-slate-600">Monday–Friday, excluding market holidays <span className="font-semibold">• IST</span></p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm sm:min-w-[430px]">
              <div className="rounded-xl border border-blue-100 bg-white/80 p-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pre-opening</div>
                <div className="mt-1 font-bold text-slate-800">
                  {localMarketSession.date >= '2026-12-11' ? '9:00 AM – 9:08 AM' : '9:00 AM – 9:15 AM'}
                </div>
              </div>
              {localMarketSession.date >= '2026-12-11' && (
                <div className="rounded-xl border border-blue-100 bg-white/80 p-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Opening price</div>
                  <div className="mt-1 font-bold text-slate-800">9:09 AM</div>
                </div>
              )}
              <div className="rounded-xl border border-blue-100 bg-white/80 p-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Trading session</div>
                <div className="mt-1 font-bold text-slate-800">
                  {localMarketSession.date >= '2026-12-11' ? '9:15 AM – 3:40 PM' : '9:15 AM – 3:30 PM'}
                </div>
              </div>
            </div>
          </section>
        )}

        {activeTab === 'DASHBOARD' && holidayNotice && (
          <section
            role="status"
            className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-gradient-to-r from-amber-100 via-yellow-50 to-orange-100 p-4 text-amber-950 shadow-sm"
          >
            <div className="rounded-xl bg-amber-200 p-2.5 text-orange-800">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold">MARKET HOLIDAY ON {holidayNotice.date}</h2>
              <p className="mt-1 text-sm font-medium text-orange-950">
                {holidayNotice.holiday}
              </p>
            </div>
          </section>
        )}

        {activeTab === 'DASHBOARD' &&
          localMarketSession.date >= '2026-11-06' &&
          localMarketSession.date <= '2026-11-08' && (
          <section className="relative overflow-hidden rounded-3xl border-2 border-amber-300 bg-gradient-to-br from-amber-950 via-orange-900 to-rose-900 p-6 text-white shadow-xl shadow-amber-900/15 sm:p-8">
            <div className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full bg-amber-400/15 blur-3xl" />
            <div className="relative flex flex-col gap-7">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-4">
                  <div className="rounded-2xl border border-amber-300/40 bg-amber-300/15 p-3 text-amber-200">
                    <Flame className="h-8 w-8" />
                  </div>
                  <div>
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-amber-200">
                        🪔 Diwali Special
                      </span>
                      <span className="rounded-full border border-amber-200/50 bg-amber-100/15 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-100">
                        {isMuhuratDate ? 'Today' : 'This Sunday'}
                      </span>
                      <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/90">
                        {muhuratStatus}
                      </span>
                    </div>
                    <h2 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
                      Muhurat Trading
                    </h2>
                    <p className="mt-2 text-base font-semibold text-amber-100 sm:text-lg">
                      Sunday, November 8, 2026 <span className="text-amber-200/80">• IST</span>
                    </p>
                    <p className="mt-2 max-w-2xl text-sm leading-relaxed text-orange-100/90 sm:text-base">
                      Celebrate Diwali with an auspicious start to the new Hindu financial year.
                    </p>
                  </div>
                </div>
                <div className="shrink-0 rounded-2xl border border-amber-200/30 bg-black/15 px-5 py-4 text-center sm:min-w-44">
                  <div className="text-xs font-bold uppercase tracking-[0.18em] text-amber-200">Special session</div>
                  <div className="mt-1 text-2xl font-black text-white">Nov 8</div>
                  <div className="text-sm font-semibold text-orange-100">One day only</div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
                <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-sm">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-200">
                    <Clock className="h-4 w-4" /> Pre-opening
                  </div>
                  <div className="mt-2 text-lg font-extrabold text-white">2:05 PM – 2:20 PM</div>
                </div>
                <div className="rounded-2xl border border-amber-300/40 bg-amber-300/15 p-4 backdrop-blur-sm">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-100">
                    <Clock className="h-4 w-4" /> Trading session
                  </div>
                  <div className="mt-2 text-lg font-extrabold text-white">2:20 PM – 3:30 PM</div>
                </div>
                <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-sm">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-200">
                    <Clock className="h-4 w-4" /> Closing auction
                  </div>
                  <div className="mt-2 text-lg font-extrabold text-white">CAS shares end at 3:15 PM</div>
                </div>
              </div>
            </div>
          </section>
        )}
        
        {/* TAB 1: Main Active Stock Dashboard */}
        {activeTab === 'DASHBOARD' && (
          stocksList.length > 0 ? (
            <div className="space-y-6 animate-fadeIn">
              
              {/* Homepage All Listed Stocks Bar */}
              <div className="bg-white border border-[#E2E0D8] rounded-2xl p-4 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <Flame className="w-5 h-5 text-amber-500" />
                    <h3 className="text-base font-bold text-slate-800">All Listed Human Stocks ({stocksList.length})</h3>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-600 border border-blue-200">
                      Live Exchange Watchlist
                    </span>
                  </div>

                  <button
                    onClick={() => setIsCreateOpen(true)}
                    className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-3 py-1.5 rounded-xl text-xs flex items-center space-x-1 shadow"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Stock / Launch IPO</span>
                  </button>
                </div>

                {/* Grid of Listed Stocks */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                  {stocksList.map(stock => {
                    const isSelected = stock.symbol === activeSymbol;
                    const isGain = (stock.changePercent || 0) >= 0;

                    return (
                      <div
                        key={stock.symbol}
                        onClick={() => handleSelectStock(stock.symbol)}
                        className={`p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                          isSelected
                            ? 'bg-blue-50 border-blue-400 ring-1 ring-blue-300'
                            : 'bg-[#F7F6F1] border-[#E2E0D8] hover:border-slate-400'
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="flex items-center space-x-1.5">
                              <span className="font-mono font-bold text-slate-800 text-sm">{stock.symbol}</span>
                              {isSelected && (
                                <span className="text-[10px] font-extrabold bg-blue-500 text-white px-1.5 py-0.2 rounded">
                                  ACTIVE
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-slate-500 line-clamp-1 font-sans">{stock.name}</span>
                          </div>

                          <div className="text-right font-mono">
                            <div className="text-sm font-bold text-slate-800">₹{stock.currentPrice?.toFixed(2)}</div>
                            <div className={`text-xs font-bold ${isGain ? 'text-emerald-600' : 'text-rose-500'}`}>
                              {isGain ? '+' : ''}{stock.changePercent}%
                            </div>
                          </div>
                        </div>

                        {/* Footer Actions */}
                        <div className="flex items-center justify-between pt-1 border-t border-[#E2E0D8] text-xs">
                          <span className="text-[11px] text-slate-500">{stock.sentimentLabel || 'Bullish 📈'}</span>
                          <div className="flex space-x-1 items-center">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectStock(stock.symbol);
                              }}
                              className="px-2 py-1 rounded bg-blue-50 text-blue-500 font-bold hover:bg-blue-600 hover:text-white"
                              title="View Stock Chart"
                            >
                              <BarChart2 className="w-3 h-3" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectStock(stock.symbol);
                                setIsTradeOpen(true);
                              }}
                              className="px-2 py-1 rounded bg-emerald-50 text-emerald-600 font-bold hover:bg-emerald-600 hover:text-white"
                              title="Trade Stock"
                            >
                              <DollarSign className="w-3 h-3" />
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteStock(stock.symbol);
                              }}
                              className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-50"
                              title="Delete Stock Ticker"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Full-width chart with the order book below */}
              <div className="space-y-6">
                <StockChart
                  priceTicks={priceTicks}
                  profile={profile}
                  metrics={metrics}
                  symbol={profile?.symbol || ''}
                  onHistoryRefresh={() => loadData(activeSymbol)}
                />
                <MarketDepth currentPrice={profile?.currentPrice || 100} symbol={profile?.symbol || ''} />
              </div>

              {/* Row 2: Today's Top Catalysts & Setbacks Highlights */}
              <TodayHighlights events={events} />

              {/* Row 3: Chronological Life Events Newsfeed */}
              <LifeNewsFeed
                events={events}
                onClearEvents={handleClearEvents}
                onDeleteSingleEvent={handleDeleteSingleEvent}
                onEditEvent={handleEditEvent}
              />
            </div>
          ) : (
            /* Clean Empty State Prompt when 0 stocks are present */
            <div className="py-16 text-center bg-white border border-[#E2E0D8] rounded-2xl p-8 space-y-4 animate-fadeIn">
              <Rocket className="w-12 h-12 text-blue-500 mx-auto animate-bounce" />
              <h2 className="text-xl font-bold text-slate-800">No Human Stocks Currently Listed</h2>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                Launch your first personal human stock offering to start tracking interactive price charts, life newsfeed events, and market sentiment!
              </p>
              <button
                onClick={() => setIsCreateOpen(true)}
                className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-6 py-3 rounded-xl text-sm shadow-lg shadow-blue-500/25 flex items-center space-x-2 mx-auto"
              >
                <Rocket className="w-4 h-4" />
                <span>Launch First Human IPO / Create Stock</span>
              </button>
            </div>
          )
        )}

        {/* TAB 2: ValueFolio IPO Launchpad */}
        {activeTab === 'IPO_HUB' && (
          <IPOHub
            ipos={iposList}
            onRefresh={() => loadData()}
            onSelectStock={handleSelectStock}
            onOpenCreateIPO={() => setIsCreateOpen(true)}
          />
        )}

        {/* TAB 3: Market Watchlist & Sentiment Screener */}
        {activeTab === 'WATCHLIST' && (
          <MarketScreener
            stocks={stocksList}
            activeSymbol={activeSymbol}
            onSelectStock={handleSelectStock}
            onOpenTradeModal={() => setIsTradeOpen(true)}
            onDeleteStock={handleDeleteStock}
          />
        )}

      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-[#E2E0D8] py-5 px-4 text-center text-xs text-slate-400 font-mono">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <ShieldCheck className="w-4 h-4 text-blue-400" />
            <span>ValueFolio Human Life Stock Exchange • Active Ticker: <strong className="text-slate-700">{profile?.symbol || 'NONE'}</strong></span>
          </div>
          <div className="flex items-center space-x-3">
            <span className="flex items-center text-emerald-500 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping mr-1.5"></span>
              {stocksList.length} Listed Stocks Trading
            </span>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <CreateStockModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreateSuccess={() => loadData()}
      />

      <AddEventModal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        currentPrice={profile?.currentPrice || 100}
        stocks={stocksList}
        activeSymbol={activeSymbol}
        onCommitSuccess={() => loadData()}
      />

      <TradingExchange
        isOpen={isTradeOpen}
        onClose={() => setIsTradeOpen(false)}
        profile={profile}
        priceTicks={priceTicks}
        onTradeSuccess={() => loadData()}
      />

      <PortfolioModal
        isOpen={isPortfolioOpen}
        onClose={() => setIsPortfolioOpen(false)}
        onSelectStock={handleSelectStock}
        onOpenTradeModal={() => setIsTradeOpen(true)}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        profile={profile}
        onSaveSettings={() => loadData()}
      />

    </div>
  );
}
