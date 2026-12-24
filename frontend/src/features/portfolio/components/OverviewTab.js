import React, { useState, useMemo, useEffect } from 'react';
import { Doughnut } from 'react-chartjs-2';
import { useNavigate } from 'react-router-dom';
import http from '../../../http-common';
import toast from 'react-hot-toast';
import StockLogo from '../../../components/ui/StockLogo';

const HOLDINGS_COLUMN_OPTIONS = [
  { key: 'asset_type', label: 'Type (Aandeel / ETF)', defaultFree: false },
  { key: 'primary_broker', label: 'Broker', defaultFree: true },
  { key: 'quantity', label: 'Aantal', defaultFree: true },
  { key: 'total_invested', label: 'Inleg / GAK', defaultFree: true },
  { key: 'value', label: 'Waarde / Koers', defaultFree: true },
  { key: 'cumulative_dividends', label: 'Div. Ontvangen', defaultFree: false },
  { key: 'dividend_yield', label: 'Div. Yield', defaultFree: false },
  { key: 'dividend_growth', label: 'Div. Groei', defaultFree: false },
  { key: 'gainLoss', label: 'P/L Rendement', defaultFree: true },
  { key: 'irr', label: 'IRR', defaultFree: false },
  { key: 'weight', label: 'Weging (%)', defaultFree: true },
];

const CAT_COLORS = {
  'Funds': { bg: '#059669', text: 'text-emerald-600', border: 'border-emerald-500' },
  'Stocks': { bg: '#059669', text: 'text-emerald-600', border: 'border-emerald-500' },
  'Stock': { bg: '#059669', text: 'text-emerald-600', border: 'border-emerald-500' },
  'Cash': { bg: '#64748B', text: 'text-slate-500', border: 'border-slate-400' },
  'Commodities': { bg: '#D97706', text: 'text-amber-600', border: 'border-amber-500' },
  'Financials': { bg: '#0D9488', text: 'text-teal-600', border: 'border-teal-500' },
  'Etfs': { bg: '#0D9488', text: 'text-teal-600', border: 'border-teal-500' },
  'Etf': { bg: '#0D9488', text: 'text-teal-600', border: 'border-teal-500' },
  'Crypto': { bg: '#E11D48', text: 'text-rose-600', border: 'border-rose-500' },
  'Etoro': { bg: '#059669', text: 'text-emerald-600', border: 'border-emerald-500' },
  'Degiro': { bg: '#0F172A', text: 'text-slate-900', border: 'border-slate-800' },
  'Bolero': { bg: '#D97706', text: 'text-amber-600', border: 'border-amber-500' },
  'Saxo': { bg: '#0D9488', text: 'text-teal-600', border: 'border-teal-500' },
  'Technologie': { bg: '#059669', text: 'text-emerald-600', border: 'border-emerald-500' },
  'Financiële Diensten': { bg: '#0D9488', text: 'text-teal-600', border: 'border-teal-500' },
  'Consumentengoederen': { bg: '#D97706', text: 'text-amber-600', border: 'border-amber-500' },
  'Gezondheidszorg': { bg: '#E11D48', text: 'text-rose-600', border: 'border-rose-500' },
  'Communicatie & Media': { bg: '#334155', text: 'text-slate-700', border: 'border-slate-600' },
  'Indexfondsen & ETFs': { bg: '#047857', text: 'text-emerald-700', border: 'border-emerald-600' },
  'Grondstoffen': { bg: '#B45309', text: 'text-amber-700', border: 'border-amber-600' },
  'EUR': { bg: '#059669', text: 'text-emerald-600', border: 'border-emerald-500' },
  'USD': { bg: '#0F172A', text: 'text-slate-900', border: 'border-slate-800' },
  'GBP': { bg: '#0D9488', text: 'text-teal-600', border: 'border-teal-500' },
};

const HOLDING_PALETTE = [
  '#059669', '#0D9488', '#334155', '#D97706', '#0284C7',
  '#10B981', '#14B8A6', '#475569', '#F59E0B', '#0EA5E9',
  '#047857', '#0F766E', '#64748B', '#E11D48', '#94A3B8'
];

const getCatColor = (catName, idx = 0) => {
  if (!catName) return { bg: HOLDING_PALETTE[idx % HOLDING_PALETTE.length], text: 'text-gray-500', border: 'border-gray-500' };
  const trimmed = catName.trim();
  const normalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
  if (CAT_COLORS[trimmed]) return CAT_COLORS[trimmed];
  if (CAT_COLORS[normalized]) return CAT_COLORS[normalized];
  return { bg: HOLDING_PALETTE[idx % HOLDING_PALETTE.length], text: 'text-indigo-600', border: 'border-indigo-500' };
};

// Metadata helper om holdings toe te wijzen aan categorie, sector, broker en valuta
const getHoldingMeta = (h) => {
  const normTicker = String(h.ticker || '').toUpperCase().trim();
  const rawType = String(h.asset_type || '').toUpperCase().trim();

  let assetClass = 'Stocks';
  if (rawType.includes('ETF') || rawType.includes('FUND') || normTicker.includes('VGWL') || normTicker.includes('VGWD') || normTicker.includes('VUSA') || normTicker.includes('VWCE') || normTicker.includes('IWDA') || normTicker.includes('SXR8')) {
    assetClass = 'ETF';
  } else if (rawType.includes('CRYPTO')) {
    assetClass = 'Crypto';
  } else if (rawType.includes('COMMODITY') || rawType.includes('GOLD') || normTicker.includes('GLD')) {
    assetClass = 'Commodities';
  } else if (rawType.includes('CASH')) {
    assetClass = 'Cash';
  }

  let sector = h.sector && h.sector !== 'Overig' ? h.sector : '';
  if (!sector) {
    if (assetClass === 'ETF') {
      sector = 'Indexfondsen & ETFs';
    } else if (['AAPL', 'MSFT', 'META', 'GOOG', 'GOOGL', 'AMZN', 'NVDA', 'INTU', 'QLYS', 'SWKS', 'AMAT', 'ACN', 'ADBE', 'CRM'].some(t => normTicker.includes(t))) {
      sector = 'Technologie';
    } else if (['JPM', 'BAC', 'GS', 'MS', 'V', 'MA', 'NDAQ', 'PGR', 'BRK'].some(t => normTicker.includes(t))) {
      sector = 'Financiële Diensten';
    } else if (['SBUX', 'COST', 'HD', 'MCD', 'NKE', 'TSLA'].some(t => normTicker.includes(t))) {
      sector = 'Consumentengoederen';
    } else if (['JNJ', 'PFE', 'UNH', 'ABBV', 'LLY', 'MRK'].some(t => normTicker.includes(t))) {
      sector = 'Gezondheidszorg';
    } else if (['VOD', 'NFLX', 'DIS', 'T', 'CMCSA'].some(t => normTicker.includes(t))) {
      sector = 'Communicatie & Media';
    } else if (['GC', 'GLD', 'GOLD', 'RIO', 'BHP'].some(t => normTicker.includes(t))) {
      sector = 'Grondstoffen';
    } else {
      sector = 'Algemeen';
    }
  }

  let currency = h.currency || (normTicker.endsWith('.DE') || normTicker.endsWith('.AS') || normTicker.endsWith('.BR') ? 'EUR' : 'USD');
  let broker = h.primary_broker || h.broker_name || (currency === 'EUR' ? 'Degiro' : 'Etoro');

  return { assetClass, sector, currency, broker };
};

const OverviewTab = ({
  history,
  processedHoldings = [],
  baseHoldingsForDate = [],
  holdingsSort,
  handleHoldingsSort,
  formatCurrency,
  formatPercentage,
  isIncognito,
  holdingsSearch,
  setHoldingsSearch,
  loading,
  historyTimelineData,
  timelineSliderIdx = 0,
  setTimelineSliderIdx,
  activeTimeMachinePoint,
  isViewingHistoricalDate = false,
  selectedBrokerFilter = 'ALL',
  setSelectedBrokerFilter,
  selectedTypes = [],
  setSelectedTypes,
  brokerCash,
  totalCashDisplay = 0,
  otherCashSum = 0,
  availableBalanceData,
  brokerTotals = [],
  setIsBrokerSyncOpen,
  strategyPortfoliosData = null,
  onRefreshStrategyPortfolios,
  canUseAdvancedOverview = false,
  canViewAnalysis = false
}) => {
  const navigate = useNavigate();

  // Groeperingsmodus: voor Gratis altijd 'holdings'; voor Premium/Admin vrij te kiezen via compacte dropdown
  const [donutGroupBy, setDonutGroupBy] = useState(() => (canUseAdvancedOverview ? 'assettype' : 'holdings'));
  const [showTimeMachine, setShowTimeMachine] = useState(false);
  const [showColumnsMenu, setShowColumnsMenu] = useState(false);

  const uidKey = localStorage.getItem('userID') || 'default';
  const getDefaultColumns = (advanced) => {
    const obj = {};
    HOLDINGS_COLUMN_OPTIONS.forEach((c) => {
      obj[c.key] = advanced ? true : c.defaultFree;
    });
    return obj;
  };
  const [visibleCols, setVisibleCols] = useState(() => {
    try {
      const raw = localStorage.getItem(`overview_visible_columns_${uidKey}`);
      if (raw) return { ...getDefaultColumns(canUseAdvancedOverview), ...JSON.parse(raw) };
    } catch {}
    return getDefaultColumns(canUseAdvancedOverview);
  });

  const toggleColumnVisibility = (colKey) => {
    setVisibleCols((prev) => {
      const next = { ...prev, [colKey]: !prev[colKey] };
      try { localStorage.setItem(`overview_visible_columns_${uidKey}`, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const resetColumnsToDefault = () => {
    const def = getDefaultColumns(canUseAdvancedOverview);
    setVisibleCols(def);
    try { localStorage.removeItem(`overview_visible_columns_${uidKey}`); } catch {}
  };
  // Meervoudige selectie van groepen (vinkjes in de verdeling)
  const [selectedGroups, setSelectedGroups] = useState([]);

  useEffect(() => {
    const onFilterByHolding = (e) => {
      const ticker = e?.detail?.ticker;
      if (!ticker) return;
      if (setHoldingsSearch) setHoldingsSearch(ticker);
      setDonutGroupBy('holdings');
      setSelectedGroups([ticker]);
    };
    window.addEventListener('filterOverviewByHolding', onFilterByHolding);
    return () => window.removeEventListener('filterOverviewByHolding', onFilterByHolding);
  }, [setHoldingsSearch]);

  useEffect(() => {
    if (!canUseAdvancedOverview) {
      if (donutGroupBy !== 'holdings') {
        setDonutGroupBy('holdings');
        setSelectedGroups([]);
      }
      if (showTimeMachine) setShowTimeMachine(false);
    }
  }, [canUseAdvancedOverview, donutGroupBy, showTimeMachine]);

  const [selectedHoldingForModal, setSelectedHoldingForModal] = useState(null);
  const [stockAllocPcts, setStockAllocPcts] = useState({});
  const [savingStockAlloc, setSavingStockAlloc] = useState(false);

  useEffect(() => {
    if (!selectedHoldingForModal) return;
    const sps = strategyPortfoliosData?.strategyPortfolios || [];
    if (sps.length === 0) return;
    const ticker = String(selectedHoldingForModal.ticker || '').toUpperCase();
    const totalQty = Number(selectedHoldingForModal.quantity || 0);
    const nextPcts = {};
    let assignedSum = 0;
    sps.forEach(sp => {
      const match = (sp.holdings || []).find(h => String(h.ticker || '').toUpperCase() === ticker);
      const pct = (match && totalQty > 0) ? Math.round((Number(match.quantity || 0) / totalQty) * 100) : 0;
      nextPcts[sp.activeEntryId] = pct;
      assignedSum += pct;
    });
    if (assignedSum === 0 && sps[0]) {
      nextPcts[sps[0].activeEntryId] = 100;
    }
    setStockAllocPcts(nextPcts);
  }, [selectedHoldingForModal, strategyPortfoliosData]);

  const handleSaveHoldingStrategyAllocation = async () => {
    const stockId = selectedHoldingForModal?.aandeel_id || selectedHoldingForModal?.stock_id || selectedHoldingForModal?.id;
    if (!stockId) {
      toast.error('Geen geldig aandeel-ID gevonden.');
      return;
    }
    const allocations = Object.entries(stockAllocPcts).map(([entryId, pct]) => ({
      activeEntryId: Number(entryId),
      pct: Number(pct || 0)
    }));
    const totalPct = allocations.reduce((s, a) => s + a.pct, 0);
    if (Math.abs(totalPct - 100) > 0.5) {
      toast.error(`De som moet 100% zijn (nu ${totalPct.toFixed(0)}%).`);
      return;
    }
    setSavingStockAlloc(true);
    try {
      const res = await http.post('/portfolio/allocate-stock-to-strategies', {
        aandeelId: stockId,
        allocations
      });
      toast.success(res.data?.message || 'Bezittingen gekoppeld aan strategie/doel!');
      if (onRefreshStrategyPortfolios) onRefreshStrategyPortfolios();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon bezittingen niet koppelen.');
    } finally {
      setSavingStockAlloc(false);
    }
  };
  const [mobileSortOption, setMobileSortOption] = useState('pl_desc');

  const timeline = useMemo(() => historyTimelineData?.timeline || [], [historyTimelineData]);
  const availableYears = useMemo(() => historyTimelineData?.availableYears || [], [historyTimelineData]);

  // Wissel meervoudige selectie
  const toggleGroupSelection = (groupKey) => {
    setSelectedGroups(prev => {
      if (prev.includes(groupKey)) {
        return prev.filter(k => k !== groupKey);
      } else {
        return [...prev, groupKey];
      }
    });
  };

  // Is Cash geselecteerd in de verdeling?
  const isCashSelected = useMemo(() => {
    return selectedGroups.some(g => String(g).toLowerCase().includes('cash'));
  }, [selectedGroups]);

  // Gefilterde holdings op basis van de geselecteerde vinkjes in de verdeling
  const displayedHoldings = useMemo(() => {
    if (!selectedGroups || selectedGroups.length === 0) {
      return processedHoldings;
    }

    return processedHoldings.filter(h => {
      const meta = getHoldingMeta(h);
      if (donutGroupBy === 'holdings') {
        const key = h.ticker || h.name;
        if (selectedGroups.includes(key) || selectedGroups.includes(h.ticker)) return true;
        if (selectedGroups.includes('Overige')) {
          const sorted = [...processedHoldings].sort((a, b) => (b.value || 0) - (a.value || 0));
          const top10Tickers = sorted.slice(0, 10).map(item => item.ticker);
          if (!top10Tickers.includes(h.ticker)) return true;
        }
        return false;
      }
      if (donutGroupBy === 'assettype') {
        return selectedGroups.some(g => String(g).toUpperCase() === String(meta.assetClass).toUpperCase());
      }
      if (donutGroupBy === 'broker') {
        const hBrokers = Array.isArray(h.brokers) && h.brokers.length > 0
          ? h.brokers.map(b => String(b.broker_name || '').trim().toLowerCase())
          : [String(meta.broker || '').trim().toLowerCase()];
        return selectedGroups.some(g => hBrokers.some(hb => hb.includes(String(g).trim().toLowerCase())));
      }
      if (donutGroupBy === 'sector') {
        return selectedGroups.includes(meta.sector);
      }
      if (donutGroupBy === 'currencies') {
        return selectedGroups.includes(meta.currency);
      }
      if (donutGroupBy === 'strategy') {
        return true; // Wordt hieronder exact per strategie-allocatie gefilterd
      }
      return true;
    });
  }, [processedHoldings, selectedGroups, donutGroupBy]);

  // Wanneer groepering 'strategy' actief is en 1 of meerdere doelen/strategieën gekozen zijn,
  // filteren we op de exacte holdings & toegewezen hoeveelheden uit strategyPortfoliosData.
  const effectiveDisplayedHoldings = useMemo(() => {
    if (donutGroupBy !== 'strategy' || !selectedGroups || selectedGroups.length === 0) {
      return displayedHoldings;
    }
    const allocMap = new Map();
    const sps = strategyPortfoliosData?.strategyPortfolios || [];
    selectedGroups.forEach(gKey => {
      if (gKey === 'OTHER_ETF' && strategyPortfoliosData?.otherEtfs?.holdings) {
        strategyPortfoliosData.otherEtfs.holdings.forEach(sh => {
          const k = String(sh.ticker || '').toUpperCase();
          const prev = allocMap.get(k) || { qty: 0, val: 0, inv: 0 };
          allocMap.set(k, { qty: prev.qty + Number(sh.quantity || 0), val: prev.val + Number(sh.valueEur || 0), inv: prev.inv + Number(sh.investedEur || 0) });
        });
      } else if (String(gKey).startsWith('ENTRY_')) {
        const entryId = Number(String(gKey).replace('ENTRY_', ''));
        const matched = sps.find(sp => Number(sp.activeEntryId) === entryId);
        (matched?.holdings || []).forEach(sh => {
          const k = String(sh.ticker || '').toUpperCase();
          const prev = allocMap.get(k) || { qty: 0, val: 0, inv: 0 };
          allocMap.set(k, { qty: prev.qty + Number(sh.quantity || 0), val: prev.val + Number(sh.valueEur || 0), inv: prev.inv + Number(sh.investedEur || 0) });
        });
      }
    });

    if (allocMap.size === 0) return [];
    return processedHoldings
      .filter(h => allocMap.has(String(h.ticker || '').toUpperCase()))
      .map(h => {
        const alloc = allocMap.get(String(h.ticker || '').toUpperCase());
        const ratio = Number(h.quantity || 0) > 0 ? Math.min(1, alloc.qty / Number(h.quantity)) : 1;
        return {
          ...h,
          quantity: Number(alloc.qty.toFixed(4)),
          value: ratio < 0.999 ? Number(alloc.val.toFixed(2)) : h.value,
          total_invested: ratio < 0.999 ? Number(alloc.inv.toFixed(2)) : h.total_invested,
          gainLoss: ratio < 0.999 ? Number((alloc.val - alloc.inv).toFixed(2)) : h.gainLoss
        };
      });
  }, [donutGroupBy, selectedGroups, displayedHoldings, processedHoldings, strategyPortfoliosData]);

  const sortedMobileHoldings = useMemo(() => {
    const list = [...effectiveDisplayedHoldings];
    if (mobileSortOption === 'pl_desc') {
      list.sort((a, b) => (Number(b.gainLoss) || 0) - (Number(a.gainLoss) || 0));
    } else if (mobileSortOption === 'pl_asc') {
      list.sort((a, b) => (Number(a.gainLoss) || 0) - (Number(b.gainLoss) || 0));
    } else if (mobileSortOption === 'val_desc') {
      list.sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0));
    } else if (mobileSortOption === 'ticker') {
      list.sort((a, b) => String(a.ticker || '').localeCompare(String(b.ticker || '')));
    }
    return list;
  }, [effectiveDisplayedHoldings, mobileSortOption]);

  // Effectieve actuele of dynamische historische cash
  const effectiveCash = useMemo(() => {
    if (isViewingHistoricalDate && activeTimeMachinePoint?.cash !== undefined) {
      return Number(activeTimeMachinePoint.cash || 0);
    }
    return Number(totalCashDisplay || 0);
  }, [isViewingHistoricalDate, activeTimeMachinePoint, totalCashDisplay]);

  // Bereken gegroepeerde allocatie voor donut & verdelingstabel (INCLUSIEF CASH!)
  const groupedAllocationData = useMemo(() => {
    const groups = {};
    let totalVal = 0;
    let totalInv = 0;
    const cashVal = Number(effectiveCash || 0);

    if (donutGroupBy === 'holdings') {
      const sorted = [...processedHoldings].sort((a, b) => (b.value || 0) - (a.value || 0));
      const top = sorted.slice(0, 10);
      const rest = sorted.slice(10);

      top.forEach(h => {
        const key = h.ticker || h.name || 'Onbekend';
        groups[key] = {
          key,
          name: `${h.ticker} — ${h.name || ''}`,
          shortLabel: h.ticker,
          value: Number(h.value || 0),
          invested: Number(h.total_invested || 0),
          count: 1,
          subtitle: `${Number(h.quantity || 0).toLocaleString('nl-NL', { maximumFractionDigits: 2 })} stuks • ${h.primary_broker || h.broker_name || ''}`
        };
        totalVal += Number(h.value || 0);
        totalInv += Number(h.total_invested || 0);
      });

      if (rest.length > 0) {
        const restVal = rest.reduce((acc, h) => acc + Number(h.value || 0), 0);
        const restInv = rest.reduce((acc, h) => acc + Number(h.total_invested || 0), 0);
        groups['Overige'] = {
          key: 'Overige',
          name: `Overige (${rest.length} posities)`,
          shortLabel: 'Overige',
          value: restVal,
          invested: restInv,
          count: rest.length,
          subtitle: `${rest.length} kleinere posities`
        };
        totalVal += restVal;
        totalInv += restInv;
      }

      // Voeg Cash toe aan holdings
      if (cashVal > 0) {
        groups['Cash'] = {
          key: 'Cash',
          name: 'Cash (Beschikbaar Saldo)',
          shortLabel: 'Cash',
          value: cashVal,
          invested: cashVal,
          count: 1,
          isCash: true,
          subtitle: 'Vrij beschikbaar vermogen op rekeningen & brokers'
        };
        totalVal += cashVal;
        totalInv += cashVal;
      }
    } else if (donutGroupBy === 'assettype') {
      processedHoldings.forEach(h => {
        const meta = getHoldingMeta(h);
        const cat = meta.assetClass || 'Stocks';
        const catLabel = cat === 'Stocks' ? 'Aandelen' : cat === 'ETF' ? "ETF's & Fondsen" : cat;
        if (!groups[cat]) {
          groups[cat] = { key: cat, name: catLabel, value: 0, invested: 0, count: 0, subtitle: `${catLabel} portfolio` };
        }
        groups[cat].value += (h.value || 0);
        groups[cat].invested += (h.total_invested || 0);
        groups[cat].count += 1;
        totalVal += (h.value || 0);
        totalInv += (h.total_invested || 0);
      });

      if (cashVal > 0) {
        groups['Cash'] = {
          key: 'Cash',
          name: 'Cash (Liquiditeiten)',
          shortLabel: 'Cash',
          value: cashVal,
          invested: cashVal,
          count: 1,
          isCash: true,
          subtitle: 'Beschikbaar saldo'
        };
        totalVal += cashVal;
        totalInv += cashVal;
      }
    } else if (donutGroupBy === 'broker') {
      processedHoldings.forEach(h => {
        const brokersList = Array.isArray(h.brokers) && h.brokers.length > 0
          ? h.brokers
          : [{
            broker_name: h.broker_name || h.primary_broker || 'Onbekend',
            quantity: h.quantity || 0,
            value: h.value || 0,
            total_invested: h.total_invested || 0
          }];

        brokersList.forEach(b => {
          let bName = b.broker_name ? String(b.broker_name).trim() : '';
          if (!bName || bName.toLowerCase() === 'onbekend') {
            bName = (h.currency === 'EUR' || (h.ticker && (h.ticker.endsWith('.DE') || h.ticker.endsWith('.AS') || h.ticker.endsWith('.BR')))) ? 'Degiro' : 'Etoro';
          }
          if (!groups[bName]) {
            groups[bName] = { key: bName, name: bName, value: 0, invested: 0, count: 0, isBroker: true, subtitle: `Belegd vermogen via ${bName}` };
          }
          groups[bName].value += Number(b.value || 0);
          groups[bName].invested += Number(b.total_invested || 0);
          groups[bName].count += 1;
          totalVal += Number(b.value || 0);
          totalInv += Number(b.total_invested || 0);
        });
      });

      if (cashVal > 0) {
        groups['Cash'] = {
          key: 'Cash',
          name: 'Cash (Beschikbare Saldi)',
          shortLabel: 'Cash',
          value: cashVal,
          invested: cashVal,
          count: 1,
          isCash: true,
          subtitle: 'Beschikbaar saldo brokers & overige'
        };
        totalVal += cashVal;
        totalInv += cashVal;
      }
    } else if (donutGroupBy === 'sector') {
      processedHoldings.forEach(h => {
        const meta = getHoldingMeta(h);
        const sector = meta.sector || 'Algemeen';
        if (!groups[sector]) {
          groups[sector] = { key: sector, name: sector, value: 0, invested: 0, count: 0, subtitle: `Posities in ${sector}` };
        }
        groups[sector].value += (h.value || 0);
        groups[sector].invested += (h.total_invested || 0);
        groups[sector].count += 1;
        totalVal += (h.value || 0);
        totalInv += (h.total_invested || 0);
      });

      if (cashVal > 0) {
        groups['Cash'] = {
          key: 'Cash',
          name: 'Cash / Liquiditeiten',
          shortLabel: 'Cash',
          value: cashVal,
          invested: cashVal,
          count: 1,
          isCash: true,
          subtitle: 'Vrij beschikbaar vermogen'
        };
        totalVal += cashVal;
        totalInv += cashVal;
      }
    } else if (donutGroupBy === 'currencies') {
      processedHoldings.forEach(h => {
        const meta = getHoldingMeta(h);
        const curr = meta.currency || 'USD';
        if (!groups[curr]) {
          groups[curr] = { key: curr, name: curr === 'EUR' ? 'EUR (€)' : curr === 'USD' ? 'USD ($)' : curr, value: 0, invested: 0, count: 0, subtitle: `Activa in ${curr}` };
        }
        groups[curr].value += (h.value || 0);
        groups[curr].invested += (h.total_invested || 0);
        groups[curr].count += 1;
        totalVal += (h.value || 0);
        totalInv += (h.total_invested || 0);
      });

      // Cash toewijzen aan EUR
      if (cashVal > 0) {
        if (!groups['EUR']) {
          groups['EUR'] = { key: 'EUR', name: 'EUR (€)', value: 0, invested: 0, count: 0, subtitle: 'Activa & cash in EUR' };
        }
        groups['EUR'].value += cashVal;
        groups['EUR'].invested += cashVal;
        totalVal += cashVal;
        totalInv += cashVal;
      }
    } else if (donutGroupBy === 'strategy') {
      const sps = strategyPortfoliosData?.strategyPortfolios || [];
      sps.forEach(sp => {
        const key = `ENTRY_${sp.activeEntryId}`;
        const val = Number(sp.currentValueEur || 0);
        const inv = Number(sp.investedEur || 0);
        const icon = sp.strategyType === 'ETF' ? '🛡️' : sp.strategyType === 'CRYPTO' ? '🪙' : '💎';
        groups[key] = {
          key,
          name: `${icon} ${sp.name}`,
          shortLabel: sp.name,
          value: val,
          invested: inv,
          count: (sp.holdings || []).length,
          subtitle: `${(sp.holdings || []).length} posities • Prioriteit #${sp.priorityOrder}`
        };
        totalVal += val;
        totalInv += inv;
      });

      if ((strategyPortfoliosData?.otherEtfs?.currentValueEur || 0) > 0) {
        const o = strategyPortfoliosData.otherEtfs;
        groups['OTHER_ETF'] = {
          key: 'OTHER_ETF',
          name: "📦 Overige ETF's",
          shortLabel: "Overige ETF's",
          value: Number(o.currentValueEur || 0),
          invested: Number(o.investedEur || 0),
          count: (o.holdings || []).length,
          subtitle: `${(o.holdings || []).length} posities • Nog toe te wijzen / om te zetten`
        };
        totalVal += Number(o.currentValueEur || 0);
        totalInv += Number(o.investedEur || 0);
      }

      if (cashVal > 0) {
        groups['Cash'] = {
          key: 'Cash',
          name: 'Cash (Beschikbaar Saldo)',
          shortLabel: 'Cash',
          value: cashVal,
          invested: cashVal,
          count: 1,
          isCash: true,
          subtitle: 'Vrij beschikbaar vermogen op rekeningen & brokers'
        };
        totalVal += cashVal;
        totalInv += cashVal;
      }
    }

    return Object.values(groups)
      .map((g, idx) => ({
        ...g,
        color: g.isCash ? '#8B5CF6' : getCatColor(g.shortLabel || g.key || g.name, idx).bg,
        percentage: totalVal > 0 ? (g.value / totalVal) * 100 : 0,
        investedPercentage: totalInv > 0 ? (g.invested / totalInv) * 100 : 0
      }))
      .sort((a, b) => b.value - a.value);
  }, [processedHoldings, donutGroupBy, effectiveCash, strategyPortfoliosData]);

  // Totale vermogenswaarde inclusief cash
  const totalPortfolioValue = useMemo(() => {
    return groupedAllocationData.reduce((sum, item) => sum + item.value, 0);
  }, [groupedAllocationData]);

  const totalHoldingsValue = useMemo(() => {
    return processedHoldings.reduce((sum, h) => sum + (h.value || 0), 0);
  }, [processedHoldings]);

  // Sommen van de huidige selectie voor de Holdings sectie banner (Belegd, Cash, Totaal)
  const selectionSummary = useMemo(() => {
    if (!selectedGroups || selectedGroups.length === 0) {
      const belegd = totalHoldingsValue;
      const cash = effectiveCash;
      return {
        belegd,
        cash,
        totaal: belegd + cash,
        hasFilter: false
      };
    }
    const belegd = effectiveDisplayedHoldings.reduce((acc, h) => acc + (Number(h.value) || 0), 0);
    const cash = isCashSelected ? effectiveCash : 0;
    return {
      belegd,
      cash,
      totaal: belegd + cash,
      hasFilter: true
    };
  }, [selectedGroups, effectiveDisplayedHoldings, totalHoldingsValue, effectiveCash, isCashSelected]);

  // Donut data configuratie: filtert ook de donut wanneer 1 of meerdere groepen aangeduid worden!
  const doughnutData = useMemo(() => {
    const isAnySelected = selectedGroups.length > 0;

    // Wanneer bij Strategie/Doel 1 specifieke strategie (niet Cash) geselecteerd is,
    // toont de donut de verdeling van de holdings binnen dat gekozen doel/strategie!
    if (donutGroupBy === 'strategy' && isAnySelected && !(selectedGroups.length === 1 && isCashSelected)) {
      const sliceItems = effectiveDisplayedHoldings
        .filter(h => Number(h.value || 0) > 0)
        .sort((a, b) => Number(b.value || 0) - Number(a.value || 0));
      const sliceTotal = sliceItems.reduce((s, h) => s + Number(h.value || 0), 0) + (isCashSelected ? effectiveCash : 0);

      const labels = sliceItems.map(h => {
        const pct = sliceTotal > 0 ? (Number(h.value || 0) / sliceTotal) * 100 : 0;
        return `${h.ticker} (${pct.toFixed(1)}%)`;
      });
      const data = sliceItems.map(h => Number(h.value || 0));
      const colors = sliceItems.map((h, idx) => getCatColor(h.ticker, idx).bg);

      if (isCashSelected && effectiveCash > 0) {
        const pct = sliceTotal > 0 ? (effectiveCash / sliceTotal) * 100 : 0;
        labels.push(`Cash (${pct.toFixed(1)}%)`);
        data.push(effectiveCash);
        colors.push('#8B5CF6');
      }

      return {
        labels,
        datasets: [{
          data,
          backgroundColor: colors,
          borderWidth: 3,
          borderColor: '#ffffff',
          borderRadius: 6,
          spacing: 2,
          hoverOffset: 10
        }]
      };
    }

    const activeSlices = isAnySelected
      ? groupedAllocationData.filter(item => selectedGroups.includes(item.key || item.name))
      : groupedAllocationData;
    const sliceTotal = activeSlices.reduce((s, c) => s + Number(c.value || 0), 0);

    return {
      labels: activeSlices.map(c => {
        const pct = sliceTotal > 0 ? (Number(c.value || 0) / sliceTotal) * 100 : 0;
        return `${c.shortLabel || c.name} (${pct.toFixed(1)}%)`;
      }),
      datasets: [{
        data: activeSlices.map(c => c.value),
        backgroundColor: activeSlices.map(c => c.color),
        borderWidth: 3,
        borderColor: '#ffffff',
        borderRadius: 6,
        spacing: 2,
        hoverOffset: 10
      }]
    };
  }, [groupedAllocationData, selectedGroups, donutGroupBy, isCashSelected, effectiveDisplayedHoldings, effectiveCash]);

  const doughnutOptions = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    cutout: '76%',
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0F172A',
        padding: 12,
        cornerRadius: 12,
        titleFont: { family: 'Plus Jakarta Sans, sans-serif', size: 12, weight: 'bold' },
        bodyFont: { family: 'Plus Jakarta Sans, sans-serif', size: 12 },
        callbacks: {
          label: (ctx) => ` ${ctx.label}: ${formatCurrency(ctx.raw)}`
        }
      }
    }
  }), [formatCurrency]);

  // Tijdlijn navigatie functies
  const jumpToStart = () => {
    if (!timeline.length || !setTimelineSliderIdx) return;
    setTimelineSliderIdx(0);
  };

  const jumpToPrevTrade = () => {
    if (!timeline.length || !setTimelineSliderIdx) return;
    const currentIdx = typeof timelineSliderIdx === 'number' ? timelineSliderIdx : timeline.length - 1;
    for (let i = currentIdx - 1; i >= 0; i--) {
      if (timeline[i]?.hadTrade) {
        setTimelineSliderIdx(i);
        return;
      }
    }
    setTimelineSliderIdx(Math.max(0, currentIdx - 1));
  };

  const jumpToNextTrade = () => {
    if (!timeline.length || !setTimelineSliderIdx) return;
    const currentIdx = typeof timelineSliderIdx === 'number' ? timelineSliderIdx : timeline.length - 1;
    for (let i = currentIdx + 1; i < timeline.length; i++) {
      if (timeline[i]?.hadTrade) {
        setTimelineSliderIdx(i);
        return;
      }
    }
    setTimelineSliderIdx(Math.min(timeline.length - 1, currentIdx + 1));
  };

  const jumpToLive = () => {
    if (!timeline.length || !setTimelineSliderIdx) return;
    setTimelineSliderIdx(timeline.length - 1);
  };

  const jumpToYear = (yr) => {
    if (!timeline.length || !setTimelineSliderIdx) return;
    let lastIdx = -1;
    for (let i = 0; i < timeline.length; i++) {
      if (timeline[i]?.date?.startsWith(yr)) {
        lastIdx = i;
      }
    }
    if (lastIdx >= 0) setTimelineSliderIdx(lastIdx);
  };

  const jumpToExactDate = (targetDateStr) => {
    if (!timeline.length || !setTimelineSliderIdx || !targetDateStr) return;
    let bestIdx = timeline.length - 1;
    for (let i = 0; i < timeline.length; i++) {
      if (timeline[i].date >= targetDateStr) {
        bestIdx = i;
        break;
      }
      bestIdx = i;
    }
    setTimelineSliderIdx(bestIdx);
  };

  const hasBaseline2025Date = timeline.length > 0 && timeline[0].date <= '2025-12-31' && timeline[timeline.length - 1].date >= '2025-12-31';

  const groupLabelsMap = {
    holdings: 'Holdings',
    assettype: 'Assettype',
    strategy: 'Strategie / Doel',
    broker: 'Broker',
    sector: 'Sector',
    currencies: 'Currencies'
  };

  // Helper voor duidelijke actieve sorteringskop in de holdings-tabel
  const renderSortHeader = (key, label, align = 'left') => {
    const isSorted = holdingsSort?.key === key;
    const isAsc = holdingsSort?.direction === 'asc';

    return (
      <th
        onClick={() => handleHoldingsSort(key)}
        className={`px-4 py-3 text-xs uppercase tracking-wider cursor-pointer transition-colors select-none ${
          align === 'right' ? 'text-right' : 'text-left'
        } ${
          isSorted
            ? 'font-extrabold text-emerald-700 bg-emerald-50/80 border-b-2 border-emerald-600'
            : 'font-bold text-slate-500 hover:text-slate-900 hover:bg-slate-100/60'
        }`}
      >
        <div className={`flex items-center gap-1.5 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
          <span>{label}</span>
          {isSorted ? (
            <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-emerald-600 text-white text-[10px] font-black shadow-2xs">
              {isAsc ? '▲' : '▼'}
            </span>
          ) : (
            <span className="text-slate-300 opacity-40 text-[10px]">↕</span>
          )}
        </div>
      </th>
    );
  };

  return (
    <div className="space-y-5">
      {/* 🧭 RUSTIGE TOOLBAR (ENKEL VOOR PREMIUM / ADMIN): 1 compacte Groepering-dropdown + 1 inklapbare Tijdmachine-knop */}
      {canUseAdvancedOverview && (
      <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Compacte Groepering Dropdown (1 controle i.p.v. 6 drukke knoppen) */}
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
              <i className="ph-fill ph-squares-four text-emerald-600 text-sm"></i>
              <span>Groeperen op:</span>
            </label>
            <select
              value={donutGroupBy}
              onChange={(e) => {
                setDonutGroupBy(e.target.value);
                setSelectedGroups([]);
              }}
              className="px-3 py-1.5 bg-[#F7F8FA] border border-slate-200 rounded-xl text-xs font-extrabold text-slate-800 focus:bg-white focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none cursor-pointer"
            >
              <option value="holdings">Holdings</option>
              <option value="assettype">Assettype</option>
              <option value="strategy">Strategie / Doel</option>
              <option value="broker">Broker</option>
              <option value="sector">Sector</option>
              <option value="currencies">Valuta</option>
            </select>
            {selectedGroups.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedGroups([])}
                className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold hover:bg-emerald-100"
              >
                Wis filter ({selectedGroups.length})
              </button>
            )}
          </div>

          {/* Inklapbare Tijdmachine Toggle Knop */}
          <div className="flex items-center gap-2">
            {isViewingHistoricalDate && (
              <button
                type="button"
                onClick={jumpToLive}
                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-2xs transition-all"
              >
                ↺ Naar Live
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowTimeMachine(prev => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all ${
                isViewingHistoricalDate
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : showTimeMachine
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              title="Bekijk je portefeuille op een eerdere datum"
            >
              <i className="ph-fill ph-clock-counter-clockwise text-sm text-emerald-600"></i>
              <span className="tabular-nums">
                {isViewingHistoricalDate ? activeTimeMachinePoint?.date : 'Tijdmachine (Live)'}
              </span>
              <i className={`ph-bold ${showTimeMachine ? 'ph-caret-up' : 'ph-caret-down'} text-[11px] text-slate-400`}></i>
            </button>
          </div>
        </div>

        {/* Uitklapbare Tijdmachine (standaard verborgen voor een rustig scherm!) */}
        {showTimeMachine && (
        <div className="pt-3 border-t border-slate-100 space-y-2.5 animate-fade-in">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={jumpToStart}
                className="px-2.5 py-1.5 bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-200"
              >
                ⏮ Start
              </button>
              <button
                type="button"
                onClick={jumpToPrevTrade}
                className="px-2.5 py-1.5 bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-200"
              >
                ◀ Vorige
              </button>
              <button
                type="button"
                onClick={jumpToNextTrade}
                className="px-2.5 py-1.5 bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-200"
              >
                Volgende ▶
              </button>

              {timeline.length > 0 && (
                <input
                  type="date"
                  value={activeTimeMachinePoint?.date || ''}
                  min={timeline[0]?.date || ''}
                  max={timeline[timeline.length - 1]?.date || ''}
                  onChange={(e) => jumpToExactDate(e.target.value)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                  title="Kies elke gewenste kalenderdag"
                />
              )}

              {hasBaseline2025Date && (
                <button
                  type="button"
                  onClick={() => jumpToExactDate('2025-12-31')}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-extrabold transition-all border ${
                    activeTimeMachinePoint?.date === '2025-12-31'
                      ? 'bg-amber-600 text-white border-amber-700'
                      : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                  }`}
                  title="Spring direct naar het Belgische meerwaardebelasting fotomoment (31/12/2025)"
                >
                  📸 31/12/2025
                </button>
              )}
            </div>

            {/* Jaren Snelle Selectie */}
            {availableYears.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {availableYears.map(yr => {
                  const isCurrentYear = activeTimeMachinePoint?.date?.startsWith(yr);
                  return (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => jumpToYear(yr)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border tabular-nums ${
                        isCurrentYear
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 tabular-nums">
              <span>{timeline[0]?.date || 'Start'}</span>
              <span className="font-extrabold text-emerald-900 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200 text-xs">
                {activeTimeMachinePoint?.date || 'Vandaag'}
              </span>
              <span>Heden ({timeline[timeline.length - 1]?.date})</span>
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(0, timeline.length - 1)}
              value={typeof timelineSliderIdx === 'number' ? timelineSliderIdx : Math.max(0, timeline.length - 1)}
              onChange={(e) => setTimelineSliderIdx && setTimelineSliderIdx(Number(e.target.value))}
              className="w-full h-2 bg-emerald-100 rounded-lg appearance-none cursor-pointer accent-emerald-600"
            />
          </div>

          {Array.isArray(activeTimeMachinePoint?.tradesOnDate) && activeTimeMachinePoint.tradesOnDate.length > 0 && (
            <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-2.5 flex items-center gap-2 flex-wrap text-xs">
              <span className="font-bold text-amber-950 shrink-0">⚡ Transacties op {activeTimeMachinePoint.date}:</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {activeTimeMachinePoint.tradesOnDate.map((tr, idx) => (
                  <span
                    key={idx}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${
                      tr.type === 'BUY'
                        ? 'bg-emerald-100 text-emerald-950 border-emerald-300'
                        : tr.type === 'SELL'
                          ? 'bg-rose-100 text-rose-950 border-rose-300'
                          : 'bg-amber-100 text-amber-950 border-amber-300'
                    }`}
                  >
                    {tr.type === 'BUY' ? 'KOOP' : tr.type === 'SELL' ? 'VERKOOP' : 'DIVIDEND'}{' '}
                    {tr.quantity}x {tr.ticker} ({tr.broker_name || 'Broker'})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
        )}
      </div>
      )}

      {/* 📊 MOBIELE ALLOCATIE BALK */}
      <div className="block md:hidden bg-white p-4 rounded-2xl shadow-sm border border-gray-200 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-extrabold text-sm text-gray-900">
            Allocatie ({groupLabelsMap[donutGroupBy]})
          </h4>
          {selectedGroups.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedGroups([])}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              Wis selectie ({selectedGroups.length})
            </button>
          )}
        </div>

        {/* Gesegmenteerde balk */}
        <div className="w-full h-3 rounded-full overflow-hidden flex bg-gray-100 p-0.5 border border-gray-200/80 shadow-2xs">
          {groupedAllocationData.map((item, idx) => {
            const pct = item.percentage || 0;
            if (pct <= 0) return null;
            const isSelected = selectedGroups.includes(item.key || item.name);
            return (
              <div
                key={idx}
                className="h-full first:rounded-l-full last:rounded-r-full transition-all duration-500 cursor-pointer"
                style={{
                  width: `${pct}%`,
                  backgroundColor: item.color,
                  opacity: selectedGroups.length === 0 || isSelected ? 1 : 0.35
                }}
                onClick={() => toggleGroupSelection(item.key || item.name)}
                title={`${item.shortLabel || item.name}: ${pct.toFixed(1)}%`}
              />
            );
          })}
        </div>

        {/* Chips met meervoudige selectie op mobiel */}
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {groupedAllocationData.map((item, idx) => {
            const isSelected = selectedGroups.includes(item.key || item.name);
            return (
              <button
                key={idx}
                type="button"
                onClick={() => toggleGroupSelection(item.key || item.name)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-extrabold transition-all ${
                  isSelected
                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                <span>{item.shortLabel || item.name}</span>
                <span className={isSelected ? 'text-white/80' : 'text-gray-400 font-semibold'}>
                  {item.percentage.toFixed(1)}%
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 🍩 ALLOCATION GRID (DESKTOP: Donut links + Verdeling & Meervoudige Selectie rechts) */}
      <div className="hidden md:grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Links: Donut Chart Card */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 flex flex-col justify-between h-[410px]">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <span>Portfolio Donut</span>
                <span className="text-xs font-semibold px-2 py-0.5 bg-gray-100 text-gray-600 rounded-lg">
                  {groupLabelsMap[donutGroupBy]}
                </span>
              </h3>
              {selectedGroups.length > 0 && (
                <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">
                  {selectedGroups.length} geselecteerd
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              {selectedGroups.length > 0
                ? 'Geselecteerde schijven lichten op. Niet-geselecteerde zijn gedimd.'
                : 'Vink groepen aan in de lijst hiernaast om schijven op te lichten.'}
            </p>
          </div>

          <div className="flex-grow relative min-h-0 flex items-center justify-center mt-2">
            {loading ? (
              <div className="w-20 h-20 rounded-full border-4 border-slate-100 border-t-emerald-600 animate-spin"></div>
            ) : groupedAllocationData.length > 0 ? (
              <div className="w-full h-full relative">
                <Doughnut data={doughnutData} options={doughnutOptions} />
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Totale Waarde (incl. Cash)
                  </span>
                  <span className="text-xl font-extrabold text-slate-900 tracking-tight tabular-nums privacy-blur">
                    {formatCurrency(totalPortfolioValue)}
                  </span>
                  {Number(effectiveCash || 0) > 0 && (
                    <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-1.5 py-0.2 rounded mt-0.5">
                      waarvan {formatCurrency(effectiveCash)} cash
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-sm text-gray-400">Geen posities beschikbaar.</div>
            )}
          </div>
        </div>

        {/* Rechts: Verdeling Tabel met Checkboxes voor Meervoudige Selectie */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 lg:col-span-2 overflow-hidden flex flex-col justify-between h-[410px]">
          <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-2">
            <div>
              <h4 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <span>Verdeling per {groupLabelsMap[donutGroupBy]}</span>
                {selectedGroups.length > 0 && (
                  <span className="text-xs font-extrabold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                    {selectedGroups.length} gefilterd
                  </span>
                )}
              </h4>
              <p className="text-xs text-slate-500">
                Vink een of meerdere groepen aan om ze op te lichten in de donut en de holdingstabel hieronder te filteren.
              </p>
            </div>
            {selectedGroups.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedGroups([])}
                className="px-2.5 py-1 text-xs font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors"
              >
                Wis selectie
              </button>
            )}
          </div>

          <div className="overflow-y-auto flex-grow no-scrollbar">
            {loading ? (
              <div className="animate-pulse space-y-4 py-4">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="flex justify-between items-center py-2.5 border-b border-gray-100">
                    <div className="h-4 bg-gray-100 rounded w-1/3"></div>
                    <div className="h-4 bg-gray-100 rounded w-1/6"></div>
                  </div>
                ))}
              </div>
            ) : groupedAllocationData.length > 0 ? (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className="py-2 text-xs font-bold text-gray-400 uppercase tracking-wider">
                      {groupLabelsMap[donutGroupBy]}
                    </th>
                    <th className="py-2 text-xs font-bold text-gray-400 uppercase tracking-wider text-right">Waarde / Inleg</th>
                    <th className="py-2 text-xs font-bold text-gray-400 uppercase tracking-wider text-right">Winst / Verlies</th>
                    <th className="py-2 text-xs font-bold text-gray-400 uppercase tracking-wider text-right">Weging (%)</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedAllocationData.map((cat) => {
                    const isChecked = selectedGroups.includes(cat.key || cat.name);
                    const profit = cat.value - cat.invested;
                    const profitPercent = cat.invested > 0 ? (profit / cat.invested) * 100 : 0;

                    return (
                      <tr
                        key={cat.key || cat.name}
                        onClick={() => toggleGroupSelection(cat.key || cat.name)}
                        className={`transition-colors border-b border-slate-100 last:border-0 cursor-pointer ${
                          isChecked ? 'bg-emerald-50/70 hover:bg-emerald-50' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-2.5">
                          <div className="flex items-center gap-3">
                            {/* Checkbox */}
                            <div className="flex items-center justify-center shrink-0">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {}} // afgehandeld door onClick van rij
                                className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 cursor-pointer pointer-events-none"
                              />
                            </div>

                            {/* Kleur indicator / Icoon */}
                            <div
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-white font-bold text-xs shrink-0"
                              style={{ backgroundColor: cat.color }}
                            >
                              {cat.isCash ? (
                                <i className="ph-fill ph-wallet text-sm"></i>
                              ) : cat.isBroker ? (
                                <i className="ph-fill ph-bank text-sm"></i>
                              ) : (
                                <i className="ph ph-folder text-sm"></i>
                              )}
                            </div>

                            <div className="min-w-0">
                              <span className={`text-xs font-bold block truncate ${isChecked ? 'text-emerald-900 font-extrabold' : 'text-slate-900'}`}>
                                {cat.name}
                              </span>
                              {/* Smaragd onderlijn bij selectie */}
                              {isChecked ? (
                                <div className="h-0.5 w-14 bg-emerald-600 rounded-full mt-0.5"></div>
                              ) : (
                                <span className="text-[11px] font-medium text-slate-400 block truncate">
                                  {cat.subtitle || `${cat.count} posities`}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-2.5 text-right tabular-nums">
                          <span className="text-xs font-bold text-slate-900 block privacy-blur">{formatCurrency(cat.value)}</span>
                          <span className="text-[11px] font-medium text-slate-400 block privacy-blur">{formatCurrency(cat.invested)}</span>
                        </td>

                        <td className="py-2.5 text-right tabular-nums">
                          {cat.isCash ? (
                            <span className="text-xs font-bold text-slate-400 block">—</span>
                          ) : (
                            <>
                              <span className={`text-xs font-bold block privacy-blur ${profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {profit >= 0 ? '+' : ''}{formatCurrency(profit)}
                              </span>
                              <span className={`text-[10px] font-bold ${profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {profit >= 0 ? '▲' : '▼'} {Math.abs(profitPercent).toFixed(1)}%
                              </span>
                            </>
                          )}
                        </td>

                        <td className="py-2.5 text-right tabular-nums">
                          <span className={`text-xs font-bold block ${isChecked ? 'text-emerald-700 font-extrabold' : 'text-slate-900'}`}>
                            {cat.percentage.toFixed(2)}%
                          </span>
                          <span className="text-[10px] font-medium text-slate-400 block">
                            {cat.investedPercentage.toFixed(1)}% v. inleg
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="text-sm text-gray-400 text-center py-12">Geen data beschikbaar.</div>
            )}
          </div>
        </div>
      </div>

      {/* 📋 HOLDINGS TABEL MET PERMANENT ZICHTBARE VERMOGENSSAMENVATTING (BELEGD, CASH, TOTAAL) */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
        {/* Header van Holdings Sectie */}
        <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="text-base sm:text-lg font-black text-gray-900">
              Holdings {isViewingHistoricalDate ? `op ${activeTimeMachinePoint?.date}` : ''}
            </h3>
            <span className="bg-gray-100 text-gray-700 text-xs font-bold px-2.5 py-1 rounded-full">
              {effectiveDisplayedHoldings.length} {effectiveDisplayedHoldings.length !== processedHoldings.length ? `van ${processedHoldings.length}` : ''} Assets
            </span>

            {/* Actieve Filter Badge als er via de verdeling gefilterd wordt */}
            {selectedGroups.length > 0 && (
              <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-extrabold px-2.5 py-1 rounded-full flex items-center gap-1.5 shadow-2xs">
                <span>🎯 Gefilterd op {groupLabelsMap[donutGroupBy]}: {selectedGroups.map(g => {
                  const found = groupedAllocationData.find(x => (x.key || x.name) === g);
                  return found ? (found.shortLabel || found.name) : g;
                }).join(', ')}</span>
                <button
                  type="button"
                  onClick={() => setSelectedGroups([])}
                  className="hover:text-rose-600 font-black ml-1"
                  title="Filter wissen"
                >
                  ✕
                </button>
              </span>
            )}
          </div>

          {/* PERMANENTE VERMOGENSSAMENVATTING IN DEZE SECTIE: Enkel getallen van Belegd, Cash & Totaal van huidige selectie */}
          <div className="flex items-center gap-4 sm:gap-6 bg-[#F7F8FA] px-4 py-2 rounded-xl border border-slate-200/80 shrink-0 self-start md:self-auto tabular-nums">
            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Belegd</span>
              <span className="text-xs sm:text-sm font-extrabold text-slate-900 privacy-blur block leading-tight">
                {formatCurrency(selectionSummary.belegd)}
              </span>
            </div>
            <div className="h-6 w-px bg-slate-200"></div>
            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Cash</span>
              <span className="text-xs sm:text-sm font-extrabold text-slate-700 privacy-blur block leading-tight">
                {formatCurrency(selectionSummary.cash)}
              </span>
            </div>
            <div className="h-6 w-px bg-slate-200"></div>
            <div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Totaal</span>
              <span className="text-xs sm:text-sm font-extrabold text-emerald-600 privacy-blur block leading-tight">
                {formatCurrency(selectionSummary.totaal)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end md:self-auto">
            {/* Mobile Sorteer Dropdown */}
            <select
              value={mobileSortOption}
              onChange={(e) => setMobileSortOption(e.target.value)}
              className="sm:hidden text-xs font-extrabold bg-[#F7F8FA] border border-slate-200 rounded-xl px-2.5 py-1.5 text-slate-700"
            >
              <option value="pl_desc">Hoogste P/L ▼</option>
              <option value="pl_asc">Laagste P/L ▲</option>
              <option value="val_desc">Hoogste Waarde ▼</option>
              <option value="ticker">Ticker A-Z</option>
            </select>

            {/* Zoekbalk met 1-klik wis-knop */}
            <div className="relative">
              <i className="ph-bold ph-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input
                type="text"
                placeholder="Zoek holding..."
                value={holdingsSearch || ''}
                onChange={(e) => setHoldingsSearch && setHoldingsSearch(e.target.value)}
                className="pl-8 pr-7 py-1.5 bg-[#F7F8FA] border border-slate-200 rounded-xl text-xs font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all w-40 sm:w-48"
              />
              {holdingsSearch && (
                <button
                  type="button"
                  onClick={() => {
                    if (setHoldingsSearch) setHoldingsSearch('');
                    setSelectedGroups([]);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs font-bold"
                  title="Zoekfilter wissen"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Aanpasbare Kolommen Popover (Desktop, zoals Portfolio Dividend Tracker) */}
            <div className="hidden md:block relative">
              {showColumnsMenu && (
                <div className="fixed inset-0 z-30" onClick={() => setShowColumnsMenu(false)} />
              )}
              <button
                type="button"
                onClick={() => setShowColumnsMenu((p) => !p)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${
                  showColumnsMenu
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
                title="Kies zelf welke kolommen zichtbaar zijn in de tabel"
              >
                <i className="ph-bold ph-columns text-sm text-emerald-600"></i>
                <span>Kolommen</span>
              </button>

              {showColumnsMenu && (
                <div className="absolute right-0 mt-2 w-56 bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-40 space-y-2">
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                      Zichtbare kolommen
                    </span>
                    <button
                      type="button"
                      onClick={resetColumnsToDefault}
                      className="text-[10px] font-bold text-emerald-700 hover:underline"
                    >
                      Standaard
                    </button>
                  </div>
                  <div className="space-y-1 max-h-64 overflow-y-auto">
                    {HOLDINGS_COLUMN_OPTIONS.map((col) => (
                      <label
                        key={col.key}
                        className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer text-xs font-semibold text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(visibleCols[col.key])}
                          onChange={() => toggleColumnVisibility(col.key)}
                          className="w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300"
                        />
                        <span>{col.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Tabel (Duidelijke actieve sorteer-indicatoren + aanpasbare kolommen!) */}
        <div className="hidden md:block overflow-x-auto">
          {loading ? (
            <div className="p-8 text-center text-xs font-bold text-slate-400 animate-pulse">
              Holdings bijwerken...
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 bg-[#F7F8FA]">
                  {renderSortHeader('ticker', 'Holding', 'left')}
                  {visibleCols.asset_type && renderSortHeader('asset_type', 'Type', 'left')}
                  {visibleCols.primary_broker && renderSortHeader('primary_broker', 'Broker', 'left')}
                  {visibleCols.quantity && renderSortHeader('quantity', 'Aantal', 'right')}
                  {visibleCols.total_invested && renderSortHeader('total_invested', 'Inleg / GAK', 'right')}
                  {visibleCols.value && renderSortHeader('value', 'Waarde / Koers', 'right')}
                  {visibleCols.cumulative_dividends && renderSortHeader('cumulative_dividends', 'Div. Ontvangen', 'right')}
                  {visibleCols.dividend_yield && renderSortHeader('dividend_yield', 'Div. Yield', 'right')}
                  {visibleCols.dividend_growth && renderSortHeader('dividend_growth', 'Div. Groei', 'right')}
                  {visibleCols.gainLoss && renderSortHeader('gainLoss', 'P/L Rendement', 'right')}
                  {visibleCols.irr && renderSortHeader('irr', 'IRR', 'right')}
                  {visibleCols.weight && renderSortHeader('weight', 'Weging', 'right')}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {effectiveDisplayedHoldings.map((holding) => {
                  const brokersList = Array.isArray(holding.brokers) && holding.brokers.length > 0
                    ? holding.brokers
                    : [{
                      broker_name: holding.broker_name || holding.primary_broker || 'Onbekend',
                      quantity: holding.quantity || 0,
                      value: holding.value || 0
                    }];

                  const weight = totalHoldingsValue > 0 ? (holding.value / totalHoldingsValue) * 100 : 0;
                  const divYield = Number(holding.dividend_yield || 0);
                  const divGrowth = Number(holding.dividend_growth || 0);
                  const irr = Number(holding.irr || 0);

                  return (
                    <tr
                      key={holding.ticker}
                      onClick={() => setSelectedHoldingForModal(holding)}
                      className="hover:bg-emerald-50/40 transition-colors cursor-pointer"
                    >
                      {/* Ticker & Echt Bedrijfs-/ETF-Logo */}
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <StockLogo ticker={holding.ticker} isin={holding.isin} name={holding.name} size="md" />
                          <div>
                            <span className="font-extrabold text-sm text-slate-900 block">{holding.ticker}</span>
                            <span className="text-xs text-slate-400 block truncate max-w-[170px]">{holding.name || holding.ticker}</span>
                          </div>
                        </div>
                      </td>

                      {/* Type Badge */}
                      {visibleCols.asset_type && (
                      <td className="px-4 py-3.5">
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                          String(holding.asset_type).toUpperCase().includes('ETF')
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-teal-50 text-teal-800 border-teal-200'
                        }`}>
                          {String(holding.asset_type).toUpperCase().includes('ETF') ? 'ETF' : 'Aandeel'}
                        </span>
                      </td>
                      )}

                      {/* Broker Badge */}
                      {visibleCols.primary_broker && (
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {brokersList.map(b => {
                            const bLower = String(b.broker_name || '').toLowerCase();
                            const isEtoro = bLower.includes('etoro');
                            const isDegiro = bLower.includes('degiro');
                            return (
                              <span
                                key={b.broker_name}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                  isEtoro
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : isDegiro
                                      ? 'bg-slate-100 text-slate-800 border-slate-200'
                                      : 'bg-slate-50 text-slate-700 border-slate-200'
                                }`}
                              >
                                <span>{b.broker_name}</span>
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      )}

                      {visibleCols.quantity && (
                      <td className="px-4 py-3.5 text-right text-sm font-semibold text-slate-800 tabular-nums privacy-blur">
                        {parseFloat(Number(holding.quantity || 0).toFixed(4))}
                      </td>
                      )}

                      {visibleCols.total_invested && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className="text-sm font-bold text-slate-900 block privacy-blur">{formatCurrency(holding.total_invested)}</span>
                        <span className="text-xs font-medium text-slate-400 block privacy-blur">{formatCurrency(holding.average_price)}</span>
                      </td>
                      )}

                      {visibleCols.value && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className="text-sm font-bold text-slate-900 block privacy-blur">{formatCurrency(holding.value)}</span>
                        <span className="text-xs font-medium text-slate-400 block privacy-blur">{formatCurrency(holding.price)}</span>
                      </td>
                      )}

                      {visibleCols.cumulative_dividends && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className="text-sm font-bold text-slate-900 block privacy-blur">{formatCurrency(holding.cumulative_dividends || 0)}</span>
                      </td>
                      )}

                      {visibleCols.dividend_yield && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className="text-sm font-bold text-slate-800 block">{divYield ? `${divYield.toFixed(2)}%` : '0.00%'}</span>
                      </td>
                      )}

                      {visibleCols.dividend_growth && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className="text-sm font-semibold text-slate-500 block">{divGrowth ? `${divGrowth.toFixed(2)}%` : '0%'}</span>
                      </td>
                      )}

                      {visibleCols.gainLoss && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <div className="flex flex-col items-end">
                          <span className={`text-sm font-extrabold block privacy-blur ${holding.gainLoss >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {holding.gainLoss >= 0 ? '+' : ''}{formatCurrency(holding.gainLoss)}
                          </span>
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full mt-0.5 ${holding.gainLoss >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                            {holding.gainLoss >= 0 ? '▲' : '▼'} {Math.abs(holding.total_invested > 0 ? (holding.gainLoss / holding.total_invested) * 100 : 0).toFixed(1)}%
                          </span>
                        </div>
                      </td>
                      )}

                      {visibleCols.irr && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className={`text-sm font-bold block ${irr >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {irr ? `${(irr >= 0 ? '▲ ' : '▼ ') + Math.abs(irr).toFixed(2)}%` : '0.00%'}
                        </span>
                      </td>
                      )}

                      {visibleCols.weight && (
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <span className="text-sm font-bold text-slate-900 block">{weight.toFixed(2)}%</span>
                      </td>
                      )}
                    </tr>
                  );
                })}

                {/* Cash rijen direct in de Holdings-tabel (geen aparte paarse kaart meer) */}
                {effectiveCash > 0 && (selectedGroups.length === 0 || isCashSelected) && (() => {
                  const degiroCashVal = Number(isViewingHistoricalDate && activeTimeMachinePoint?.degiroCash !== undefined ? activeTimeMachinePoint.degiroCash : (brokerCash?.degiroCashEur || brokerCash?.degiroCash || 0));
                  const etoroCashVal = Number(isViewingHistoricalDate && activeTimeMachinePoint?.etoroCash !== undefined ? activeTimeMachinePoint.etoroCash : (brokerCash?.etoroCashEur || brokerCash?.etoroCash || 0));
                  const cashItems = [];
                  if (degiroCashVal > 0.01) cashItems.push({ id: 'cash-degiro', label: 'DEGIRO Cash', sub: 'Vrije beleggingsruimte', broker: 'DEGIRO', amount: degiroCashVal });
                  if (etoroCashVal > 0.01) cashItems.push({ id: 'cash-etoro', label: 'eToro Cash', sub: 'Beschikbaar op account', broker: 'eToro', amount: etoroCashVal });
                  if (availableBalanceData?.balances) {
                    Object.entries(availableBalanceData.balances)
                      .filter(([k, v]) => Number(v) > 0.01 && !k.toLowerCase().includes('etoro') && !k.toLowerCase().includes('degiro'))
                      .forEach(([name, amount]) => {
                        cashItems.push({ id: `cash-${name}`, label: name, sub: 'Cash rekening', broker: 'Cash', amount: Number(amount) });
                      });
                  }
                  if (cashItems.length === 0) {
                    cashItems.push({ id: 'cash-total', label: 'Vrije Cash', sub: 'Beschikbaar saldo', broker: 'Broker', amount: effectiveCash });
                  }
                  const grandTotal = totalHoldingsValue + effectiveCash;
                  return cashItems.map((c) => {
                    const weight = grandTotal > 0 ? (c.amount / grandTotal) * 100 : 0;
                    return (
                      <tr key={c.id} className="bg-slate-50/60 hover:bg-emerald-50/30 transition-colors">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
                              <i className="ph-fill ph-wallet text-base"></i>
                            </div>
                            <div>
                              <span className="font-extrabold text-sm text-slate-900 block">{c.label}</span>
                              <span className="text-xs text-slate-400 block">{c.sub}</span>
                            </div>
                          </div>
                        </td>
                        {visibleCols.asset_type && (
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold border bg-slate-100 text-slate-700 border-slate-200">
                              Cash
                            </span>
                          </td>
                        )}
                        {visibleCols.primary_broker && (
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-white text-slate-700 border-slate-200">
                              {c.broker}
                            </span>
                          </td>
                        )}
                        {visibleCols.quantity && <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums">—</td>}
                        {visibleCols.total_invested && <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums">—</td>}
                        {visibleCols.value && (
                          <td className="px-4 py-3 text-right tabular-nums">
                            <span className="text-sm font-extrabold text-slate-900 block privacy-blur">{formatCurrency(c.amount)}</span>
                          </td>
                        )}
                        {visibleCols.cumulative_dividends && <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums">—</td>}
                        {visibleCols.dividend_yield && <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums">—</td>}
                        {visibleCols.dividend_growth && <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums">—</td>}
                        {visibleCols.gainLoss && <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums">—</td>}
                        {visibleCols.irr && <td className="px-4 py-3 text-right text-xs text-slate-400 tabular-nums">—</td>}
                        {visibleCols.weight && (
                          <td className="px-4 py-3 text-right tabular-nums">
                            <span className="text-sm font-bold text-slate-700 block">{weight.toFixed(2)}%</span>
                          </td>
                        )}
                      </tr>
                    );
                  });
                })()}

                {effectiveDisplayedHoldings.length === 0 && !(effectiveCash > 0 && isCashSelected) && (
                  <tr>
                    <td colSpan="12" className="px-6 py-8 text-center text-sm text-gray-500">
                      Geen posities gevonden voor de geselecteerde filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Mobiele Compacte Holdings Lijst */}
        <div className="block md:hidden divide-y divide-gray-100">
          <div className="p-3 bg-gray-50/80 flex items-center justify-between text-xs font-bold text-gray-500 border-b border-gray-100">
            <span>Activa ({sortedMobileHoldings.length})</span>
            <span className="text-[11px] text-gray-400 font-semibold">Tik op holding voor details</span>
          </div>

          {loading ? (
            <div className="p-6 text-center text-xs text-gray-400 animate-pulse">Laden van holdings...</div>
          ) : sortedMobileHoldings.length > 0 ? (
            sortedMobileHoldings.map((h) => {
              const isPositive = (h.gainLoss || 0) >= 0;
              const profitVal = Number(h.gainLoss || 0);
              const profitPct = Number(h.gainLossPercent ?? (h.total_invested > 0 ? (profitVal / h.total_invested) * 100 : 0));
              const curPrice = Number(h.current_price || h.price || h.average_price || 0);
              const isEur = h.currency === 'EUR';

              return (
                <div
                  key={h.ticker}
                  onClick={() => setSelectedHoldingForModal(h)}
                  className="p-3.5 hover:bg-gray-50 active:bg-gray-100 transition-colors flex items-center justify-between cursor-pointer gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <StockLogo ticker={h.ticker} isin={h.isin} name={h.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-black text-sm text-gray-900 tracking-tight truncate block">
                          {h.ticker}
                        </span>
                        {h.primary_broker && (
                          <span className={`text-[9px] font-black px-1.5 py-0.2 rounded shrink-0 ${
                            h.primary_broker.toLowerCase().includes('etoro') ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-700'
                          }`}>
                            {h.primary_broker.toLowerCase().includes('etoro') ? 'eToro' : 'DEGIRO'}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-500 font-medium block truncate">
                        {h.name || h.ticker}
                      </span>
                      <span className="text-[11px] text-gray-400 font-semibold block mt-0.5">
                        {isEur ? '€' : '$'}{curPrice.toFixed(2)} × {h.quantity} st.
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-right tabular-nums">
                    <div className="flex flex-col items-end">
                      <span className="font-extrabold text-sm text-slate-900 privacy-blur">
                        {formatCurrency(h.value || 0)}
                      </span>
                      <span className={`inline-flex items-center gap-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full mt-0.5 ${
                        isPositive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                      }`}>
                        {isPositive ? '▲ +' : '▼ '}{formatCurrency(profitVal)} ({profitPct.toFixed(1)}%)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedHoldingForModal(h);
                      }}
                      className="p-1.5 text-gray-400 hover:text-gray-700 active:bg-gray-200 rounded-lg"
                      title="Alle details openen"
                    >
                      <i className="ph-bold ph-dots-three-vertical text-base"></i>
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            !(effectiveCash > 0 && isCashSelected) && (
              <div className="p-8 text-center text-xs font-bold text-gray-400">
                Geen posities gevonden voor de huidige filter.
              </div>
            )
          )}

          {/* Mobiele Cash-rij(en) direct in de lijst */}
          {!loading && effectiveCash > 0 && (selectedGroups.length === 0 || isCashSelected) && (
            <div className="p-3.5 bg-slate-50/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
                  <i className="ph-fill ph-wallet text-base"></i>
                </div>
                <div className="min-w-0">
                  <span className="font-extrabold text-sm text-slate-900 block">Vrije Cash</span>
                  <span className="text-[11px] text-slate-500 block">Beschikbaar op broker(s)</span>
                </div>
              </div>
              <span className="font-extrabold text-sm text-slate-900 tabular-nums privacy-blur">
                {formatCurrency(effectiveCash)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 📱 HOLDING DETAIL MODAL (Gecentreerd, ruim boven mobiele bottom-nav!) */}
      {selectedHoldingForModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs transition-opacity"
            onClick={() => setSelectedHoldingForModal(null)}
          />
          <div className="relative bg-white rounded-3xl w-full max-w-lg max-h-[82vh] overflow-y-auto shadow-2xl border border-slate-200 p-5 space-y-4 z-10">
            {/* Header */}
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                <StockLogo ticker={selectedHoldingForModal.ticker} isin={selectedHoldingForModal.isin} name={selectedHoldingForModal.name} size="lg" />
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                    {selectedHoldingForModal.name || selectedHoldingForModal.ticker}
                  </h3>
                  <span className="text-xs font-bold text-slate-400 uppercase">
                    {selectedHoldingForModal.ticker} • {selectedHoldingForModal.asset_type || 'Aandeel'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedHoldingForModal(null)}
                className="w-8 h-8 rounded-xl bg-slate-100 text-slate-500 hover:text-slate-900 flex items-center justify-center font-bold text-sm"
              >
                ✕
              </button>
            </div>

            {/* Cijfers Grid */}
            <div className="grid grid-cols-2 gap-2.5 text-left tabular-nums">
              <div className="bg-[#F7F8FA] p-3 rounded-xl border border-slate-200/70">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">Huidige Waarde</span>
                <span className="text-base font-extrabold text-slate-900 privacy-blur block">
                  {formatCurrency(selectedHoldingForModal.value || 0)}
                </span>
              </div>
              <div className="bg-[#F7F8FA] p-3 rounded-xl border border-slate-200/70">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">Totale Inleg</span>
                <span className="text-base font-extrabold text-slate-700 privacy-blur block">
                  {formatCurrency(selectedHoldingForModal.total_invested || 0)}
                </span>
              </div>
              <div className="bg-[#F7F8FA] p-3 rounded-xl border border-slate-200/70">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">Winst / Verlies</span>
                <span className={`text-base font-extrabold privacy-blur block ${(selectedHoldingForModal.gainLoss || 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {(selectedHoldingForModal.gainLoss || 0) >= 0 ? '+' : ''}
                  {formatCurrency(selectedHoldingForModal.gainLoss || 0)}
                  {' '}
                  <span className="text-xs">({(selectedHoldingForModal.gainLossPercent ?? 0).toFixed(1)}%)</span>
                </span>
              </div>
              <div className="bg-[#F7F8FA] p-3 rounded-xl border border-slate-200/70">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">Aantal &amp; Gem. Koers</span>
                <span className="text-sm font-bold text-slate-800 block">
                  {selectedHoldingForModal.quantity} st. @ {selectedHoldingForModal.currency === 'EUR' ? '€' : '$'}
                  {(selectedHoldingForModal.average_price || 0).toFixed(2)}
                </span>
              </div>
              <div className="bg-[#F7F8FA] p-3 rounded-xl border border-slate-200/70">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">Ontvangen Dividend</span>
                <span className="text-sm font-bold text-emerald-600 block">
                  +{formatCurrency(selectedHoldingForModal.cumulative_dividends || 0)}
                </span>
              </div>
              <div className="bg-[#F7F8FA] p-3 rounded-xl border border-slate-200/70">
                <span className="text-[10px] font-bold text-slate-400 block uppercase">Portefeuillegewicht</span>
                <span className="text-sm font-bold text-emerald-700 block">
                  {totalHoldingsValue > 0 ? ((selectedHoldingForModal.value / totalHoldingsValue) * 100).toFixed(1) : 0}% van portfolio
                </span>
              </div>
            </div>

            {/* Platform info */}
            <div className="p-3 bg-gray-50 rounded-xl flex items-center justify-between text-xs">
              <span className="text-gray-500 font-bold">Platform / Broker:</span>
              <span className="font-extrabold text-gray-900">
                {selectedHoldingForModal.primary_broker || 'eToro / DEGIRO'}
              </span>
            </div>

            {/* Alle bezittingen van dit aandeel koppelen aan 1 of meerdere strategieën/doelen */}
            {(strategyPortfoliosData?.strategyPortfolios || []).length > 0 && (
              <div className="p-3.5 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-emerald-950">🎯 Koppel alle bezittingen aan Strategie / Doel</span>
                  <span className="text-[11px] font-bold text-emerald-700">
                    Som: {Object.values(stockAllocPcts).reduce((s, v) => s + Number(v || 0), 0)}%
                  </span>
                </div>
                <div className="space-y-1.5">
                  {strategyPortfoliosData.strategyPortfolios.map(sp => (
                    <div key={sp.activeEntryId} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-emerald-200">
                      <span className="font-bold text-gray-800 truncate">#{sp.priorityOrder} {sp.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const onlyThis = {};
                            strategyPortfoliosData.strategyPortfolios.forEach(x => {
                              onlyThis[x.activeEntryId] = x.activeEntryId === sp.activeEntryId ? 100 : 0;
                            });
                            setStockAllocPcts(onlyThis);
                          }}
                          className="px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-[10px] border border-emerald-200"
                        >
                          100%
                        </button>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={stockAllocPcts[sp.activeEntryId] ?? 0}
                          onChange={(e) => setStockAllocPcts(prev => ({
                            ...prev,
                            [sp.activeEntryId]: Number(e.target.value)
                          }))}
                          className="w-14 px-1.5 py-0.5 border border-gray-300 rounded font-bold text-right"
                        />
                        <span className="font-bold text-gray-500">%</span>
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleSaveHoldingStrategyAllocation}
                  disabled={savingStockAlloc}
                  className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs transition-all disabled:opacity-50"
                >
                  {savingStockAlloc ? 'Opslaan...' : 'Verdeling Opslaan voor Alle Bezittingen'}
                </button>
              </div>
            )}

            {/* Actieknoppen (Analyse-knop enkel zichtbaar als gebruiker toegang heeft tot Analyse!) */}
            <div className="pt-2 flex gap-2">
              {canViewAnalysis && (
                <button
                  type="button"
                  onClick={() => {
                    navigate(`/analysis?ticker=${selectedHoldingForModal.ticker}`);
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm flex items-center justify-center gap-2 transition-all"
                >
                  <i className="ph-fill ph-chart-line-up text-base"></i>
                  Bekijk Uitgebreide Analyse
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedHoldingForModal(null)}
                className={`${canViewAnalysis ? '' : 'w-full'} py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-all`}
              >
                Sluiten
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OverviewTab;
