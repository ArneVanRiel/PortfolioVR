import React, { useState, useEffect, useMemo, useRef, Suspense, lazy, startTransition } from 'react';
import http from '../../http-common';
import OverviewTab from './components/OverviewTab';
import StarterTaxStatusCard from './components/StarterTaxStatusCard';
import DiversificationTab from './components/DiversificationTab';
import DividendsTab from './components/DividendsTab';
import TransactionsTab from './components/TransactionsTab';
import GrowthTab from './components/GrowthTab';
import StrategyAdvisorTab from './StrategyAdvisorTab';
import TaxesTab from './TaxesTab';
import { EmptyPortfolioIllustration, BROKER_BADGE_STYLES } from '../../components/ui/BrandVisuals';
import CapReminderModal, { isForeignBroker, readCapDeclaredBrokers, saveCapDeclaredBrokers } from '../../components/ui/CapReminderModal';
import TaxGuideModal from '../../components/ui/TaxGuideModal';

import { useIncognito } from '../../hooks/useIncognito';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  ArcElement,
  Filler,
  BarElement
} from 'chart.js';

ChartJS.register(
  CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, ArcElement, Filler, BarElement
);

// Code-splitting voor zware modals
const TransactionForm = lazy(() => import('./TransactionForm'));
const BrokerSyncModal = lazy(() => import('./BrokerSyncModal'));

const ModalLoadingFallback = () => (
  <div className="flex flex-col items-center justify-center p-8 space-y-3 bg-white rounded-2xl shadow-xl min-h-[200px]">
    <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
    <span className="text-xs font-medium text-gray-500">Venster openen...</span>
  </div>
);

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';
const PortfolioManager = () => {
  const userRole = localStorage.getItem('role') || 'starter';
  const isDemo = userRole === 'demo';
  const uid = localStorage.getItem('userID') || 1;
  const isRealAdmin = Number(uid) === 1 || userRole === 'admin';
  const [previewRole, setPreviewRole] = useState(() => localStorage.getItem('admin_preview_role') || '');
  const isPreviewMode = isRealAdmin && Boolean(previewRole);
  const isAdmin = isRealAdmin && !isPreviewMode;

  const readEffectivePerms = () => {
    if (isRealAdmin && localStorage.getItem('admin_preview_role')) {
      try {
        const p = localStorage.getItem('admin_preview_permissions');
        if (p) return JSON.parse(p);
      } catch { }
      return { canUseStockStrategy: false, canUseEtfStrategy: false, canViewFormulas: false };
    }
    if (isRealAdmin) {
      return { canUseStockStrategy: true, canUseEtfStrategy: true, canViewFormulas: true };
    }
    try {
      const saved = localStorage.getItem('user_permissions');
      return saved ? JSON.parse(saved) : { canUseStockStrategy: false, canUseEtfStrategy: false, canViewFormulas: false };
    } catch {
      return { canUseStockStrategy: false, canUseEtfStrategy: false, canViewFormulas: false };
    }
  };

  const [userPermissions, setUserPermissions] = useState(readEffectivePerms);

  useEffect(() => {
    const syncPerms = () => {
      setPreviewRole(localStorage.getItem('admin_preview_role') || '');
      setUserPermissions(readEffectivePerms());
    };
    window.addEventListener('permissionsUpdated', syncPerms);
    window.addEventListener('adminPreviewChanged', syncPerms);
    return () => {
      window.removeEventListener('permissionsUpdated', syncPerms);
      window.removeEventListener('adminPreviewChanged', syncPerms);
    };
  }, [isRealAdmin]);

  const canUseAdvisor = isAdmin || Boolean(userPermissions.canUseStockStrategy || userPermissions.canUseEtfStrategy);
  const canViewBudget = isAdmin || Boolean(userPermissions.canViewBudget);

  const [rawHoldings, setRawHoldings] = useState([]);
  const [rawTransactions, setRawTransactions] = useState([]);
  const [history, setHistory] = useState([]);
  const [availableAssetTypes, setAvailableAssetTypes] = useState([]);
  const [categoryHistories, setCategoryHistories] = useState({});
  const [selectedTypes, setSelectedTypes] = useState([]); // Empty means "Overview (alles)"
  const [selectedStrategyPortfolio, setSelectedStrategyPortfolio] = useState('ALL'); // 'ALL' | 'ENTRY_<id>' | 'OTHER_ETF'
  const [strategyPortfoliosData, setStrategyPortfoliosData] = useState({ strategyPortfolios: [], otherEtfs: null, totalPortfolioValueEur: 0 });
  const [loading, setLoading] = useState(true);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [transactionToEdit, setTransactionToEdit] = useState(null);
  const fileInputRef = useRef(null);
  const [transactionToDelete, setTransactionToDelete] = useState(null);
  const [showImportReviewModal, setShowImportReviewModal] = useState(false);
  const [importPreviewData, setImportPreviewData] = useState([]);
  const [uploadType, setUploadType] = useState('template'); // 'template', 'etoro', 'degiro'
  const [isBrokerSyncOpen, setIsBrokerSyncOpen] = useState(false);
  const [brokerCash, setBrokerCash] = useState(null);
  const [availableBalanceData, setAvailableBalanceData] = useState({ totalAmount: 0, balances: {} });

  const [chartPeriod, setChartPeriod] = useState('1Y');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [holdingsSearch, setHoldingsSearch] = useState('');
  const [holdingsSort, setHoldingsSort] = useState({ key: 'value', direction: 'desc' });
  const [historyTimelineData, setHistoryTimelineData] = useState({ timeline: [], availableBrokers: [], availableYears: [] });
  const [timelineSliderIdx, setTimelineSliderIdx] = useState(null); // null = Heden (Live)
  const [selectedBrokerFilter, setSelectedBrokerFilter] = useState('ALL'); // 'ALL' | 'Etoro' | 'Degiro' | ...
  const [transSearch, setTransSearch] = useState('');
  const [transSort, setTransSort] = useState({ key: 'purchase_time', direction: 'desc' });
  const [transTypeFilter, setTransTypeFilter] = useState('');
  const [transPlatformFilter, setTransPlatformFilter] = useState('');
  const [dismissedDuplicateIds, setDismissedDuplicateIds] = useState(() => {
    try {
      const saved = localStorage.getItem('dismissedDuplicateIds');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const handleDismissDuplicate = (id) => {
    const updated = [...dismissedDuplicateIds, id];
    setDismissedDuplicateIds(updated);
    localStorage.setItem('dismissedDuplicateIds', JSON.stringify(updated));
  };

  const [transCurrentPage, setTransCurrentPage] = useState(1);
  const transPerPage = 20;
  const [activeTab, setActiveTabState] = useState(() => {
    try {
      return localStorage.getItem('portfolioActiveTab') || 'common';
    } catch {
      return 'common';
    }
  });
  const setActiveTab = (tab) => {
    setActiveTabState(tab);
    try {
      localStorage.setItem('portfolioActiveTab', tab);
    } catch (e) {
      // ignore
    }
    window.dispatchEvent(new CustomEvent('portfolioTabChanged', { detail: tab }));
  };

  useEffect(() => {
    const onSetPortfolioTab = (e) => {
      if (e?.detail) {
        setActiveTabState(e.detail);
      }
    };
    const onFilterByHolding = (e) => {
      const ticker = e?.detail?.ticker;
      if (ticker) {
        setActiveTabState('common');
        setHoldingsSearch(ticker);
      }
    };
    window.addEventListener('setPortfolioTab', onSetPortfolioTab);
    window.addEventListener('filterOverviewByHolding', onFilterByHolding);
    return () => {
      window.removeEventListener('setPortfolioTab', onSetPortfolioTab);
      window.removeEventListener('filterOverviewByHolding', onFilterByHolding);
    };
  }, []);
  const [displayCurrency, setDisplayCurrency] = useState(() => {
    try {
      return localStorage.getItem('preferred_currency') || 'EUR';
    } catch {
      return 'EUR';
    }
  });
  const [isCurrencyLoaded, setIsCurrencyLoaded] = useState(false);
  const [selectedBenchmark, setSelectedBenchmark] = useState('SPY');
  const [benchmarkHistory, setBenchmarkHistory] = useState([]);

  // --- Haal voorkeursvaluta op uit profiel ---
  useEffect(() => {
    const fetchProfileCurrency = async () => {
      const uid = localStorage.getItem('userID') || 1;
      try {
        const res = await http.get(`/auth/profile/${uid}`);
        if (res.data && res.data.default_currency) {
          setDisplayCurrency(res.data.default_currency);
          try {
            localStorage.setItem('preferred_currency', res.data.default_currency);
          } catch (e) {
            // ignore
          }
        }
      } catch (err) {
        console.error("Kon voorkeursvaluta niet laden", err);
      } finally {
        setIsCurrencyLoaded(true);
      }
    };
    fetchProfileCurrency();
  }, []);

  const [proInfoModal, setProInfoModal] = useState(null);
  const [hasFiscusAlert, setHasFiscusAlert] = useState(() => localStorage.getItem('fiscus_has_alert') === 'true');
  const [capReminderBrokers, setCapReminderBrokers] = useState([]);
  const [showCapReminderModal, setShowCapReminderModal] = useState(false);
  const [showTaxGuideModal, setShowTaxGuideModal] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);

  useEffect(() => {
    const onOpenGuide = () => setShowTaxGuideModal(true);
    window.addEventListener('openTaxGuideModal', onOpenGuide);
    return () => window.removeEventListener('openTaxGuideModal', onOpenGuide);
  }, []);

  // Proactieve eenmalige CAP-melding zodra er een buitenlandse broker in de transacties staat die nog niet gemeld is
  useEffect(() => {
    if (isDemo || !Array.isArray(rawTransactions) || rawTransactions.length === 0) return;
    if (sessionStorage.getItem('cap_reminder_snoozed') === 'true') return;
    const declaredMap = readCapDeclaredBrokers();
    const seen = new Map();
    rawTransactions.forEach((t) => {
      const bName = String(t.broker_name || (Number(t.broker_id) === 1 ? 'eToro' : '')).trim();
      if (!bName || !isForeignBroker(bName)) return;
      const key = bName.toLowerCase();
      if (!declaredMap[key] && !seen.has(key)) {
        seen.set(key, bName);
      }
    });
    const undeclared = Array.from(seen.values());
    if (undeclared.length > 0) {
      setCapReminderBrokers(undeclared);
      setShowCapReminderModal(true);
    }
  }, [rawTransactions, isDemo]);

  useEffect(() => {
    const onFiscusAlert = (e) => {
      const next = typeof e?.detail === 'boolean' ? e.detail : localStorage.getItem('fiscus_has_alert') === 'true';
      setHasFiscusAlert(next);
    };
    window.addEventListener('fiscusAlertStateChanged', onFiscusAlert);
    return () => window.removeEventListener('fiscusAlertStateChanged', onFiscusAlert);
  }, []);
  const [recalcProgress, setRecalcProgress] = useState(0);
  const [isRepairing, setIsRepairing] = useState(false);
  const [repairProgress, setRepairProgress] = useState(0);
  const [actionsDropdownOpen, setActionsDropdownOpen] = useState(false);
  const [toolsDropdownOpen, setToolsDropdownOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  useEffect(() => {
    const handleToggleDrawer = () => setMobileDrawerOpen(prev => !prev);
    window.addEventListener('togglePortfolioDrawer', handleToggleDrawer);
    return () => window.removeEventListener('togglePortfolioDrawer', handleToggleDrawer);
  }, []);
  const [logMessages, setLogMessages] = useState([]);
  const [showLogModal, setShowLogModal] = useState(false);
  const [logModalTitle, setLogModalTitle] = useState('');
  const [showTransOnChart, setShowTransOnChart] = useState(false);
  const [chartView, setChartView] = useState('value'); // 'value' of 'rendement'

  // Growth tab specific states
  const [growthShowCostBasis, setGrowthShowCostBasis] = useState(true);
  const [growthShowTrades, setGrowthShowTrades] = useState(false);
  const [growthPerfType, setGrowthPerfType] = useState('value'); // 'value' | 'percent'
  const [growthPerfCalcFor, setGrowthPerfCalcFor] = useState('period'); // 'all_time' | 'period'
  const [growthPerfGroupBySource, setGrowthPerfGroupBySource] = useState(true);
  const [dynamicsPeriod, setDynamicsPeriod] = useState('monthly');
  const [dynamicsDisplay, setDynamicsDisplay] = useState('percent');
  const [dynamicsData, setDynamicsData] = useState([]);
  const [dynamicsLoading, setDynamicsLoading] = useState(false);
  const [dynamicsView, setDynamicsView] = useState('chart');

  // Individuele tijdsframe states per grafiek
  const [valPeriod, setValPeriod] = useState('1Y');
  const [valStart, setValStart] = useState('');
  const [valEnd, setValEnd] = useState('');

  const [perfPeriod, setPerfPeriod] = useState('1Y');
  const [perfStart, setPerfStart] = useState('');
  const [perfEnd, setPerfEnd] = useState('');

  const [dynPeriod, setDynPeriod] = useState('1Y');
  const [dynStart, setDynStart] = useState('');
  const [dynEnd, setDynEnd] = useState('');

  // Dividends tab specifieke states
  const [divGrouping, setDivGrouping] = useState('monthly');
  const [divTimeframe, setDivTimeframe] = useState('1Y');
  const [divStart, setDivStart] = useState('');
  const [divEnd, setDivEnd] = useState('');
  const isIncognito = useIncognito();

  const calculateDatesForPeriod = (period) => {
    let startDate = new Date();
    let endDate = new Date();

    if (period === '1W') {
      startDate.setDate(startDate.getDate() - 7);
    } else if (period === '1M') {
      startDate.setMonth(startDate.getMonth() - 1);
    } else if (period === '3M') {
      startDate.setMonth(startDate.getMonth() - 3);
    } else if (period === '6M') {
      startDate.setMonth(startDate.getMonth() - 6);
    } else if (period === 'YTD') {
      startDate.setMonth(0, 1);
    } else if (period === '1Y') {
      startDate.setFullYear(startDate.getFullYear() - 1);
    } else if (period === '2Y') {
      startDate.setFullYear(startDate.getFullYear() - 2);
    } else if (period === '5Y') {
      startDate.setFullYear(startDate.getFullYear() - 5);
    } else if (period === 'All') {
      startDate.setFullYear(1970);
    } else {
      startDate.setFullYear(startDate.getFullYear() - 1); // default 1Y
    }
    return { start: startDate.toISOString().split('T')[0], end: endDate.toISOString().split('T')[0] };
  };

  const handlePeriodChange = (p) => {
    if (p === 'Custom' && chartPeriod !== 'Custom') {
      const { start, end } = calculateDatesForPeriod(chartPeriod);
      setCustomStartDate(start);
      setCustomEndDate(end);
    }
    setChartPeriod(p);
  };

  const fetchPortfolioData = async () => {
    try {
      setLoading(true);
      const customStartParam = chartPeriod === 'Custom' && customStartDate ? `&customStartDate=${customStartDate}` : '';
      const customEndParam = chartPeriod === 'Custom' && customEndDate ? `&customEndDate=${customEndDate}` : '';
      const currencyParam = `&currency=${displayCurrency}`;
      const [holdingsRes, transactionsRes, typesRes, brokerCashRes, balRes, timelineRes, stratPortRes] = await Promise.all([
        http.get(`/portfolio/holdings?userId=${uid}&period=${chartPeriod}${customStartParam}${customEndParam}${currencyParam}`),
        http.get(`/portfolio/transactions?userId=${uid}&period=All`),
        http.get('/watchlist/asset-types'), // Gebruikt de bestaande route voor categorieën
        http.get('/balance/available/broker-cash').catch(() => ({ data: null })),
        canViewBudget
          ? http.get('/balance/available/latest-balance').catch(() => ({ data: { totalAmount: 0, balances: {} } }))
          : Promise.resolve({ data: { totalAmount: 0, balances: {} } }),
        http.get(`/portfolio/history-timeline?userId=${uid}${currencyParam}`).catch(() => ({ data: { timeline: [], availableBrokers: [], availableYears: [] } })),
        canUseAdvisor
          ? http.get(`/portfolio/strategy-portfolios?userId=${uid}`).catch(() => ({ data: { strategyPortfolios: [], otherEtfs: null, totalPortfolioValueEur: 0 } }))
          : Promise.resolve({ data: { strategyPortfolios: [], otherEtfs: null, totalPortfolioValueEur: 0 } })
      ]);

      if (stratPortRes && stratPortRes.data) {
        setStrategyPortfoliosData(stratPortRes.data);
      }

      if (brokerCashRes && brokerCashRes.data) {
        setBrokerCash(brokerCashRes.data);
      }
      if (balRes && balRes.data) {
        setAvailableBalanceData(balRes.data);
      }
      if (timelineRes && timelineRes.data) {
        setHistoryTimelineData(timelineRes.data);
      }

      // Verwijder onzichtbare spaties uit de database strings met .trim() en valideer brokers
      setRawHoldings((holdingsRes.data || []).map(h => {
        const brokers = Array.isArray(h.brokers) ? h.brokers.map(b => ({
          ...b,
          broker_name: (!b.broker_name || String(b.broker_name).trim().toLowerCase() === 'onbekend')
            ? ((h.currency === 'EUR' || (h.ticker && (h.ticker.endsWith('.DE') || h.ticker.endsWith('.AS') || h.ticker.endsWith('.BR')))) ? 'Degiro' : 'Etoro')
            : String(b.broker_name).trim()
        })) : [];
        const primaryBroker = brokers.length > 0
          ? brokers.map(b => b.broker_name).join(' + ')
          : ((!h.primary_broker || String(h.primary_broker).trim().toLowerCase() === 'onbekend')
            ? ((h.currency === 'EUR' || (h.ticker && (h.ticker.endsWith('.DE') || h.ticker.endsWith('.AS') || h.ticker.endsWith('.BR')))) ? 'Degiro' : 'Etoro')
            : String(h.primary_broker).trim());

        const rawType = String(h.asset_type || '').toUpperCase().trim();
        const normAssetType = (rawType.includes('ETF') || rawType.includes('FUND')) ? 'ETF' : 'Stocks';

        return {
          ...h,
          asset_type: normAssetType,
          primary_broker: primaryBroker,
          broker_name: brokers.length === 1 ? brokers[0].broker_name : primaryBroker,
          brokers,
          todayChange: 0
        };
      }));
      setRawTransactions(transactionsRes.data.map(t => {
        const rawTransType = String(t.asset_type || '').toUpperCase().trim();
        const normTransAssetType = (rawTransType.includes('ETF') || rawTransType.includes('FUND')) ? 'ETF' : 'Stocks';
        return {
          ...t,
          asset_type: normTransAssetType
        };
      }));
      const trimmedTypes = typesRes.data.map(t => t.type_name ? String(t.type_name).trim() : 'Onbekend');
      setAvailableAssetTypes([...new Set(trimmedTypes)]); // Set verwijdert eventuele duplicaten
      window.dispatchEvent(new Event('portfolioDataUpdated'));
    } catch (error) {
      console.error("Fout bij het ophalen van portfolio data:", error);
    } finally {
      setLoading(false);
    }
  };

  const isGrowthTab = activeTab === 'growth';

  // Haalt de historische data specifiek voor de geselecteerde filters op
  const fetchHistoryData = async () => {
    const typesParam = selectedTypes.length > 0 ? `&assetTypes=${selectedTypes.join(',')}` : '';
    const periodToFetch = isGrowthTab ? 'All' : chartPeriod;
    const customStartParam = periodToFetch === 'Custom' && customStartDate ? `&customStartDate=${customStartDate}` : '';
    const customEndParam = periodToFetch === 'Custom' && customEndDate ? `&customEndDate=${customEndDate}` : '';
    const currencyParam = `&currency=${displayCurrency}`;
    try {
      const res = await http.get(`/portfolio/calculatePortfolioValues?userId=${uid}&period=${periodToFetch}${typesParam}${customStartParam}${customEndParam}${currencyParam}`);
      setHistory(res.data);
    } catch (e) {
      console.error("Fout bij ophalen van historische grafiek:", e);
    }
  };

  // Haal categorie-historie alleen op wanneer de Growth-tab daadwerkelijk actief is
  useEffect(() => {
    if (!isCurrencyLoaded || !isGrowthTab || availableAssetTypes.length === 0) return;
    const currencyParam = `&currency=${displayCurrency}`;
    const catPromises = availableAssetTypes.map(cat =>
      http.get(`/portfolio/calculatePortfolioValues?userId=${uid}&period=All&assetTypes=${cat}${currencyParam}`)
        .then(r => ({ cat, data: r.data }))
        .catch(err => {
          console.error(`Fout bij ophalen geschiedenis voor ${cat}:`, err);
          return { cat, data: [] };
        })
    );
    Promise.all(catPromises).then(catResults => {
      const catMap = {};
      catResults.forEach(r => {
        catMap[r.cat] = r.data;
      });
      setCategoryHistories(catMap);
    });
  }, [isCurrencyLoaded, isGrowthTab, displayCurrency, availableAssetTypes.join(','), uid]);

  const fetchDynamicsData = async () => {
    // Wacht met fetchen als er Custom is gekozen maar de datums nog niet volledig of geldig zijn
    if (dynPeriod === 'Custom') {
      if (!dynStart || !dynEnd) return;
      if (new Date(dynStart) > new Date(dynEnd)) return;
    }
    setDynamicsLoading(true);
    try {
      const params = new URLSearchParams({
        userId: uid,
        period: dynPeriod,
        currency: displayCurrency,
        periodGrouping: dynamicsPeriod
      });
      if (dynPeriod === 'Custom' && dynStart && dynEnd) {
        params.append('customStartDate', dynStart);
        params.append('customEndDate', dynEnd);
      }
      const res = await http.get(`/portfolio/returns-dynamics?${params.toString()}`);
      setDynamicsData(res.data);
    } catch (e) {
      console.error("Error fetching dynamics data:", e);
      setDynamicsData([]);
    } finally {
      setDynamicsLoading(false);
    }
  };
  // Reset paginatie als filters wijzigen
  useEffect(() => {
    setTransCurrentPage(1);
  }, [transSearch, transTypeFilter, transSort, selectedTypes, chartPeriod]);

  // Haal basis portefeuilledata (holdings, transacties, cash) op zonder te herladen bij tab-wissel of categorie-filter
  useEffect(() => {
    if (!isCurrencyLoaded) return;
    if (chartPeriod === 'Custom') {
      if (!customStartDate || !customEndDate) return;
      if (customStartDate.length !== 10 || customEndDate.length !== 10) return;
      const d1 = new Date(customStartDate);
      const d2 = new Date(customEndDate);
      if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return;
      if (d1 > d2) return;
    }
    fetchPortfolioData();
  }, [isCurrencyLoaded, chartPeriod, customStartDate, customEndDate, displayCurrency]);

  // Haal grafiekhistorie op wanneer relevante grafiekfilters wijzigen
  useEffect(() => {
    if (!isCurrencyLoaded) return;
    if (chartPeriod === 'Custom' && !isGrowthTab) {
      if (!customStartDate || !customEndDate) return;
      if (customStartDate.length !== 10 || customEndDate.length !== 10) return;
      const d1 = new Date(customStartDate);
      const d2 = new Date(customEndDate);
      if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return;
      if (d1 > d2) return;
    }
    fetchHistoryData();
  }, [isCurrencyLoaded, selectedTypes, chartPeriod, customStartDate, customEndDate, displayCurrency, isGrowthTab]);

  const fetchBenchmarkData = async () => {
    try {
      const currencyParam = `&displayCurrency=${displayCurrency}`;
      const res = await http.get(`/portfolio/benchmark-history?userId=${uid}&ticker=${selectedBenchmark}${currencyParam}`);
      setBenchmarkHistory(res.data);
    } catch (e) {
      console.error("Fout bij ophalen van benchmark geschiedenis:", e);
    }
  };

  // Haal benchmark (Yahoo Finance SPY) alleen op wanneer de Growth-tab geopend is
  useEffect(() => {
    if (!isCurrencyLoaded || !isGrowthTab) return;
    fetchBenchmarkData();
  }, [isCurrencyLoaded, isGrowthTab, selectedBenchmark, displayCurrency]);

  // Aparte useEffect voor Dynamics Data zodat deze direct herlaadt als enkel de Dynamics filters wijzigen
  useEffect(() => {
    if (isCurrencyLoaded && isGrowthTab) {
      fetchDynamicsData();
    }
  }, [isCurrencyLoaded, dynPeriod, dynStart, dynEnd, displayCurrency, dynamicsPeriod, isGrowthTab]);

  // Functie om de historische waarden en rendementen opnieuw te berekenen en op te slaan
  const handleRecalculateHistory = async (isBackground = false, fromDate = null) => {
    const isBg = isBackground === true; // Voorkom event object errors vanuit onClick
    setIsRecalculating(true);
    setRecalcProgress(0);

    if (!isBg) {
      setLogMessages([]);
      setLogModalTitle('Voortgang Herberekenen Historie');
      setShowLogModal(true);
    }

    try {
      const payload = { userId: uid };
      if (fromDate && typeof fromDate === 'string') {
        payload.fromDate = fromDate;
      }

      const response = await fetch(`${API_URL}/portfolio/recalculateAndStorePortfolioHistory`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ message: 'Onbekende serverfout.' }));
        throw new Error(errorData.message || `Serverfout: ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // Bewaar het laatste onvolledige stukje

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const data = JSON.parse(line);
            if (data.type === 'progress') {
              setRecalcProgress(data.progress);
            }
            // Voeg alleen toe aan het logboek als we niet in achtergrondmodus zijn
            if (!isBg) {
              setLogMessages(prev => [...prev, { type: data.type || 'info', message: data.message }]);
            }
          } catch (e) {
            console.error("Fout bij parsen van progress stream:", e, "Line:", line);
          }
        }
      }
      await fetchHistoryData(); // Herlaad de data na succesvolle herberekening
      await fetchPortfolioData(); // Herlaad holdings en transacties
    } catch (error) {
      console.error("Fout bij herberekenen historie:", error);
      if (!isBg) {
        setLogMessages(prev => [...prev, { type: 'error', message: `Fout bij herberekenen: ${error.message}` }]);
      } else {
        alert(`Er is een fout opgetreden bij de automatische herberekening: ${error.message}`);
      }
    } finally {
      setIsRecalculating(false);
      if (isBg) setRecalcProgress(0);
    }
  };

  const handleCheckAndRepairPrices = async () => {
    setIsRepairing(true);
    setRepairProgress(0);
    setLogMessages([]);
    setLogModalTitle('Voortgang Prijsdata Reparatie');
    setShowLogModal(true);

    try {
      const response = await fetch(`${API_URL}/portfolio/checkAndRepairPriceData`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ userId: uid })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ message: 'Onbekende serverfout.' }));
        throw new Error(errorData.message || `Serverfout: ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      let repairedDate = null;
      let count = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const data = JSON.parse(line);
            setLogMessages(prev => [...prev, { type: data.type || 'info', message: data.message }]);
            if (data.type === 'progress') {
              setRepairProgress(data.progress);
            }
            if (data.type === 'complete') {
              repairedDate = data.earliestRepairedDate;
              count = data.repairedCount;
            }
          } catch (e) {
            console.error("Fout bij parsen van progress stream:", e, "Line:", line);
          }
        }
      }

      if (count > 0 && repairedDate) {
        setLogMessages(prev => [...prev, { type: 'info', message: `Automatische herberekening starten vanaf ${repairedDate}...` }]);
        setTimeout(() => handleRecalculateHistory(true, repairedDate), 1500);
      }
    } catch (error) {
      console.error("Fout bij controleren/repareren prijsdata:", error);
      setLogMessages(prev => [...prev, { type: 'error', message: `Fout bij reparatie: ${error.message}` }]);
    } finally {
      setIsRepairing(false);
    }
  };

  const handleUpdateExchangeRates = async () => {
    setIsRecalculating(true);
    setRecalcProgress(0);
    setLogMessages([]);
    setLogModalTitle('EUR/USD Historie Ophalen');
    setShowLogModal(true);

    try {
      const response = await fetch(`${API_URL}/portfolio/force-update-exchange-rates`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });

      if (!response.ok) throw new Error('Serverfout');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const data = JSON.parse(line);
            if (data.type === 'progress') setRecalcProgress(data.progress);
            setLogMessages(prev => [...prev, { type: data.type || 'info', message: data.message }]);
          } catch (e) { }
        }
      }
      fetchHistoryData();
    } catch (error) {
      setLogMessages(prev => [...prev, { type: 'error', message: `Fout: ${error.message}` }]);
    } finally {
      setIsRecalculating(false);
    }
  };

  // --- Filter Logica ---
  const toggleType = (type) => {
    if (selectedTypes.includes(type)) {
      setSelectedTypes(selectedTypes.filter(t => t !== type));
    } else {
      setSelectedTypes([...selectedTypes, type]);
    }
  };

  // Historische Portfolio Tijdmachine: actieve snapshot & holdings op de gekozen dag
  const timelinePoints = useMemo(() => historyTimelineData?.timeline || [], [historyTimelineData]);
  const effectiveSliderIdx = useMemo(() => {
    if (timelinePoints.length === 0) return 0;
    if (timelineSliderIdx === null || timelineSliderIdx >= timelinePoints.length) {
      return timelinePoints.length - 1;
    }
    return Math.max(0, timelineSliderIdx);
  }, [timelinePoints, timelineSliderIdx]);

  const activeTimeMachinePoint = useMemo(() => {
    if (timelinePoints.length === 0) return null;
    return timelinePoints[effectiveSliderIdx] || timelinePoints[timelinePoints.length - 1];
  }, [timelinePoints, effectiveSliderIdx]);

  const isViewingHistoricalDate = useMemo(() => {
    if (timelinePoints.length === 0 || timelineSliderIdx === null) return false;
    return effectiveSliderIdx < timelinePoints.length - 1;
  }, [timelinePoints, timelineSliderIdx, effectiveSliderIdx]);

  // Base holdings (Heden = rawHoldings of laatste snapshot, Historisch = snapshot op gekozen datum)
  const baseHoldingsForDate = useMemo(() => {
    if (isViewingHistoricalDate && activeTimeMachinePoint?.holdings) {
      return activeTimeMachinePoint.holdings;
    }
    return rawHoldings;
  }, [isViewingHistoricalDate, activeTimeMachinePoint, rawHoldings]);

  const matchesAssetType = (holdingType, selected) => {
    if (!selected || selected.length === 0) return true;
    const hUpper = String(holdingType || '').toUpperCase().trim();
    return selected.some(st => {
      const sUpper = String(st).toUpperCase().trim();
      if (sUpper === 'STOCK' || sUpper === 'STOCKS' || sUpper === 'AANDELEN') {
        return hUpper === 'STOCKS' || hUpper === 'STOCK' || (!hUpper.includes('ETF') && !hUpper.includes('FUND'));
      }
      if (sUpper === 'ETF' || sUpper === 'ETFS') {
        return hUpper.includes('ETF') || hUpper.includes('FUND');
      }
      return hUpper === sUpper;
    });
  };

  const matchesStrategyPortfolio = (item) => {
    if (!selectedStrategyPortfolio || selectedStrategyPortfolio === 'ALL') return true;
    const ticker = String(item?.ticker || item?.ticker_symbol || '').toUpperCase().trim();
    const isin = String(item?.isin || '').toUpperCase().trim();
    const aType = String(item?.asset_type || '').toUpperCase().trim();
    const isWebn = ticker === 'WEBN' || ticker === 'WEBN.DE' || isin === 'IE0003XJA0J9';
    const isCrypto = aType.includes('CRYPTO') || ticker.endsWith('-EUR') || ticker.endsWith('-USD');
    const isEtf = aType.includes('ETF') || aType.includes('FUND');

    if (selectedStrategyPortfolio === 'PENSION') return isWebn;
    if (selectedStrategyPortfolio === 'OTHER_ETF') return isEtf && !isWebn;
    if (selectedStrategyPortfolio === 'CRYPTO') return isCrypto;
    if (selectedStrategyPortfolio === 'STOCKS') return !isEtf && !isCrypto;
    return true;
  };

  // Overzicht van totalen per Broker op de huidige/gekozen datum (voor de Broker-filter knoppen & Donut)
  const brokerTotals = useMemo(() => {
    const map = new Map();
    let totalAll = 0;

    baseHoldingsForDate.forEach(h => {
      if (!matchesAssetType(h.asset_type, selectedTypes) || !matchesStrategyPortfolio(h)) {
        return;
      }
      const brokersList = Array.isArray(h.brokers) && h.brokers.length > 0
        ? h.brokers
        : [{
          broker_name: h.broker_name || h.primary_broker || 'Onbekend',
          quantity: h.quantity || 0,
          value: h.value || 0,
          total_invested: h.total_invested || 0,
          gainLoss: h.gainLoss || 0
        }];

      brokersList.forEach(b => {
        let bName = String(b.broker_name || '').trim();
        if (!bName || bName.toLowerCase() === 'onbekend') {
          bName = (h.currency === 'EUR' || (h.ticker && (h.ticker.endsWith('.DE') || h.ticker.endsWith('.AS') || h.ticker.endsWith('.BR')))) ? 'Degiro' : 'Etoro';
        }
        if (!map.has(bName)) {
          map.set(bName, { broker_name: bName, value: 0, invested: 0, gainLoss: 0, count: 0 });
        }
        const entry = map.get(bName);
        entry.value += Number(b.value || 0);
        entry.invested += Number(b.total_invested || 0);
        entry.gainLoss += Number(b.gainLoss || 0);
        entry.count += 1;
        totalAll += Number(b.value || 0);
      });
    });

    return Array.from(map.values())
      .filter(b => b.broker_name && b.broker_name.toLowerCase() !== 'onbekend')
      .map(b => ({
        ...b,
        weightPct: totalAll > 0 ? Number(((b.value / totalAll) * 100).toFixed(2)) : 0,
        gainLossPercent: b.invested > 0 ? Number(((b.gainLoss / b.invested) * 100).toFixed(2)) : 0
      }))
      .sort((a, b) => b.value - a.value);
  }, [baseHoldingsForDate, selectedTypes]);

  // Maak de filter logica ongevoelig voor hoofdletters/kleine letters én pas de Broker-filter en Strategie Sub-Portfolio toe
  const filteredHoldings = useMemo(() => {
    let baseList = baseHoldingsForDate;

    // Indien een specifiek virtueel strategie-portfolio ('ENTRY_<id>') gekozen is,
    // gebruik dan de exacte toegewezen aandelen/stuks van die strategie (ook bij gedeelde ETF's zoals WEBN!)
    if (selectedStrategyPortfolio && selectedStrategyPortfolio.startsWith('ENTRY_')) {
      const targetEntryId = Number(selectedStrategyPortfolio.replace('ENTRY_', ''));
      const subPort = (strategyPortfoliosData?.strategyPortfolios || []).find(p => Number(p.activeEntryId) === targetEntryId);
      if (subPort) {
        const subMap = new Map((subPort.holdings || []).map(sh => [Number(sh.stockId), sh]));
        const totalSubVal = Number(subPort.currentValueEur || 0);
        baseList = baseHoldingsForDate
          .filter(h => subMap.has(Number(h.aandeel_id || h.stock_id)))
          .map(h => {
            const sh = subMap.get(Number(h.aandeel_id || h.stock_id));
            return {
              ...h,
              quantity: sh.quantity,
              value: sh.valueEur,
              total_invested: sh.investedEur,
              gainLoss: sh.gainLossEur,
              gainLossPercent: sh.gainLossPct,
              irr: sh.gainLossPct,
              weight: totalSubVal > 0 ? (sh.valueEur / totalSubVal) * 100 : 0
            };
          });
      }
    }

    const typeFiltered = baseList.filter(h =>
      matchesAssetType(h.asset_type, selectedTypes) &&
      (selectedStrategyPortfolio.startsWith('ENTRY_') ? true : matchesStrategyPortfolio(h))
    );

    if (!selectedBrokerFilter || selectedBrokerFilter === 'ALL') {
      const totalVal = typeFiltered.reduce((acc, h) => acc + Number(h.value || 0), 0);
      return typeFiltered.map(h => {
        const val = Number(h.value || 0);
        const inv = Number(h.total_invested || 0);
        const gain = Number(h.gainLoss || 0);
        const irr = h.gainLossPercent !== undefined ? Number(h.gainLossPercent) : (inv > 0 ? (gain / inv) * 100 : 0);
        return {
          ...h,
          irr,
          weight: totalVal > 0 ? (val / totalVal) * 100 : 0
        };
      });
    }

    // Filter op specifieke broker (bv. 'Etoro' of 'Degiro') en toon exact de aantallen/waarde bij die broker
    const targetBrokerLower = selectedBrokerFilter.toLowerCase();
    const projected = [];

    typeFiltered.forEach(h => {
      if (Array.isArray(h.brokers) && h.brokers.length > 0) {
        const match = h.brokers.find(b => String(b.broker_name || '').trim().toLowerCase() === targetBrokerLower);
        if (match && Number(match.quantity) > 0.0001) {
          projected.push({
            ...h,
            quantity: match.quantity,
            value: match.value,
            total_invested: match.total_invested,
            average_price: match.average_price,
            cumulative_dividends: match.cumulative_dividends ?? h.cumulative_dividends ?? 0,
            gainLoss: match.gainLoss,
            gainLossPercent: match.gainLossPercent,
            irr: match.gainLossPercent,
            primary_broker: match.broker_name,
            broker_name: match.broker_name,
            brokers: [match]
          });
        }
      } else if (String(h.broker_name || h.primary_broker || '').toLowerCase().includes(targetBrokerLower)) {
        projected.push(h);
      }
    });

    const totalBrokerVal = projected.reduce((acc, h) => acc + Number(h.value || 0), 0);
    return projected.map(h => ({
      ...h,
      weight: totalBrokerVal > 0 ? (Number(h.value || 0) / totalBrokerVal) * 100 : 0
    }));
  }, [baseHoldingsForDate, selectedTypes, selectedBrokerFilter, selectedStrategyPortfolio, strategyPortfoliosData]);

  const filteredTransactions = useMemo(() => {
    let result = rawTransactions;
    if (selectedTypes.length > 0) {
      result = result.filter(t => matchesAssetType(t.asset_type, selectedTypes));
    }
    if (selectedStrategyPortfolio !== 'ALL') {
      result = result.filter(t => matchesStrategyPortfolio(t));
    }

    if (chartPeriod !== 'All') {
      let startDateStr = '';
      let endDateStr = new Date().toISOString().split('T')[0];

      if (chartPeriod === 'Custom') {
        if (customStartDate && customEndDate && customStartDate.length === 10 && customEndDate.length === 10) {
          startDateStr = customStartDate;
          endDateStr = customEndDate;
        } else {
          return result;
        }
      } else {
        const { start, end } = calculateDatesForPeriod(chartPeriod);
        startDateStr = start;
        endDateStr = end;
      }

      result = result.filter(t => {
        const tDate = new Date(t.purchase_time).toISOString().split('T')[0];
        return tDate >= startDateStr && tDate <= endDateStr;
      });
    }

    return result;
  }, [rawTransactions, selectedTypes, chartPeriod, customStartDate, customEndDate]);

  // Bereken hoe vers de data in het portfolio is (laatste transactiedatum en laatste importtijdstip)
  const portfolioFreshness = useMemo(() => {
    if (!rawTransactions || rawTransactions.length === 0) return null;
    let latestTrade = null;
    let latestImport = null;

    for (const t of rawTransactions) {
      if (t.purchase_time) {
        const d = new Date(t.purchase_time);
        if (!isNaN(d.getTime())) {
          if (!latestTrade || d > latestTrade) latestTrade = d;
        }
      }
      if (t.created_at) {
        const c = new Date(t.created_at);
        if (!isNaN(c.getTime())) {
          if (!latestImport || c > latestImport) latestImport = c;
        }
      }
    }

    if (!latestTrade) return null;

    const now = new Date();
    const tradeAgeDays = Math.floor((now - latestTrade) / (1000 * 60 * 60 * 24));

    const formatAgo = (date) => {
      if (!date) return '-';
      const diffMs = now - date;
      const mins = Math.floor(diffMs / (1000 * 60));
      if (mins < 60) return `${Math.max(1, mins)}m geleden`;
      const hours = Math.floor(mins / 60);
      if (hours < 24) return `${hours}u geleden`;
      const days = Math.floor(hours / 24);
      if (days === 1) return 'gisteren';
      if (days < 30) return `${days}d geleden`;
      return date.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' });
    };

    return {
      latestTrade,
      latestImport,
      tradeDateFormatted: latestTrade.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' }),
      latestTradeStr: latestTrade.toLocaleDateString('nl-BE'),
      latestImportStr: latestImport ? latestImport.toLocaleString('nl-BE') : 'Onbekend',
      importAgoFormatted: latestImport ? formatAgo(latestImport) : 'Onbekend',
      tradeAgeDays,
      isRecent: tradeAgeDays <= 7,
    };
  }, [rawTransactions]);

  // --- Sorteer Logica ---
  const handleHoldingsSort = (key) => {
    let direction = 'asc';
    if (holdingsSort.key === key && holdingsSort.direction === 'asc') direction = 'desc';
    setHoldingsSort({ key, direction });
  };

  const handleTransSort = (key) => {
    let direction = 'asc';
    if (transSort.key === key && transSort.direction === 'asc') direction = 'desc';
    setTransSort({ key, direction });
  };

  const getSortIcon = (sortConfig, key) => {
    if (sortConfig.key === key) return sortConfig.direction === 'asc' ? ' ▲' : ' ▼';
    return '';
  };

  // --- Zoek en Sorteer Applicatie (ondersteunt alle kolommen van Holdings) ---
  const processedHoldings = useMemo(() => {
    let result = [...filteredHoldings];
    if (holdingsSearch) {
      const lower = holdingsSearch.toLowerCase();
      result = result.filter(h =>
        h.ticker?.toLowerCase().includes(lower) ||
        h.name?.toLowerCase().includes(lower) ||
        h.primary_broker?.toLowerCase().includes(lower) ||
        h.broker_name?.toLowerCase().includes(lower)
      );
    }
    if (holdingsSort.key) {
      const key = holdingsSort.key;
      const dir = holdingsSort.direction === 'asc' ? 1 : -1;
      result.sort((a, b) => {
        if (key === 'ticker' || key === 'name') {
          const strA = String(a.ticker || a.name || '').toLowerCase();
          const strB = String(b.ticker || b.name || '').toLowerCase();
          return strA.localeCompare(strB) * dir;
        }
        if (key === 'broker_name' || key === 'primary_broker') {
          const strA = String(a.primary_broker || a.broker_name || '').toLowerCase();
          const strB = String(b.primary_broker || b.broker_name || '').toLowerCase();
          return strA.localeCompare(strB) * dir;
        }
        const numA = Number(a[key] ?? 0);
        const numB = Number(b[key] ?? 0);
        if (numA < numB) return -1 * dir;
        if (numA > numB) return 1 * dir;
        return 0;
      });
    }
    return result;
  }, [filteredHoldings, holdingsSearch, holdingsSort]);

  const availablePlatforms = useMemo(() => {
    const names = rawTransactions.map(t => t.broker_name ? String(t.broker_name).trim() : 'Onbekend');
    return [...new Set(names)].filter(name => name !== 'Onbekend' && name !== '');
  }, [rawTransactions]);

  const processedTransactions = useMemo(() => {
    let result = [...rawTransactions];
    if (selectedTypes.length > 0) {
      result = result.filter(t => matchesAssetType(t.asset_type, selectedTypes));
    }
    if (selectedStrategyPortfolio !== 'ALL') {
      result = result.filter(t => matchesStrategyPortfolio(t));
    }
    if (transTypeFilter) {
      result = result.filter(t => t.transaction_type === transTypeFilter);
    }
    if (transPlatformFilter) {
      result = result.filter(t => (t.broker_name || 'Onbekend') === transPlatformFilter);
    }
    if (transSearch) {
      const lower = transSearch.toLowerCase();
      result = result.filter(t =>
        t.ticker_symbol?.toLowerCase().includes(lower) ||
        t.transaction_type?.toLowerCase().includes(lower) ||
        t.stock_name?.toLowerCase().includes(lower) ||
        t.broker_name?.toLowerCase().includes(lower)
      );
    }
    if (transSort.key) {
      result.sort((a, b) => {
        let valA = a[transSort.key];
        let valB = b[transSort.key];
        if (transSort.key === 'purchase_time') {
          valA = new Date(valA).getTime();
          valB = new Date(valB).getTime();
        } else if (transSort.key === 'total_value') {
          valA = a.quantity * a.price;
          valB = b.quantity * b.price;
        }
        if (valA < valB) return transSort.direction === 'asc' ? -1 : 1;
        if (valA > valB) return transSort.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }
    return result;
  }, [rawTransactions, selectedTypes, selectedStrategyPortfolio, transTypeFilter, transPlatformFilter, transSearch, transSort]);

  // Paginatie logica
  const totalTransPages = Math.ceil(processedTransactions.length / transPerPage) || 1;
  const currentTransactions = processedTransactions.slice(
    (transCurrentPage - 1) * transPerPage,
    transCurrentPage * transPerPage
  );

  // --- Zoek Mogelijke Duplicaten ---
  const potentialDuplicates = useMemo(() => {
    const groups = {};
    rawTransactions.forEach(t => {
      if (dismissedDuplicateIds.includes(t.id)) return;
      if (t.transaction_type !== 'BUY' && t.transaction_type !== 'SELL') return;

      const tDate = new Date(t.purchase_time).toISOString().split('T')[0];
      const tAsset = t.ticker_symbol || t.aandeel_id || 'CASH';
      const tTotalValue = (parseFloat(t.quantity || 0) * parseFloat(t.price || 0)).toFixed(1);
      const key = `${tDate}_${t.transaction_type}_${tAsset}_${tTotalValue}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(t);
    });
    const duplicates = [];
    Object.values(groups).forEach(group => {
      if (group.length > 1) {
        const prices = group.map(t => parseFloat(t.price || 0));
        const qtys = group.map(t => parseFloat(t.quantity || 0));
        const maxPrice = Math.max(...prices);
        const minPrice = Math.min(...prices);
        const priceVariance = maxPrice - minPrice;
        const hasVariance = priceVariance > 0.015;

        const isPossibleSplit = hasVariance && (Math.max(...qtys) / (Math.min(...qtys) || 1)) > 1.5;

        group.forEach(t => {
          duplicates.push({ ...t, _hasVariance: hasVariance, _varianceAmount: priceVariance, _isPossibleSplit: isPossibleSplit });
        });
      }
    });
    return duplicates.sort((a, b) => new Date(b.purchase_time) - new Date(a.purchase_time));
  }, [rawTransactions, dismissedDuplicateIds]);

  // --- Verwijder Transactie ---
  const confirmDeleteTransaction = async () => {
    if (!transactionToDelete) return;
    try {
      const delDate = transactionToDelete.purchase_time;
      await http.delete(`/portfolio/transactions/${transactionToDelete.id}`);
      setTransactionToDelete(null);
      fetchPortfolioData();
      handleRecalculateHistory(true, delDate);
    } catch (error) {
      console.error("Fout bij verwijderen transactie:", error);
      alert("Er is een fout opgetreden bij het verwijderen van de transactie.");
    }
  };

  // --- Summary Calculator ---
  const summary = useMemo(() => {
    let totalVal = 0;
    let totalInv = 0;
    filteredHoldings.forEach(h => {
      totalVal += h.value || 0;
      totalInv += h.total_invested || 0;
    });
    const gainLoss = totalVal - totalInv;
    return {
      totalValue: totalVal,
      totalInvested: totalInv,
      overallGainLoss: gainLoss,
      overallGainLossPercentage: totalInv > 0 ? (gainLoss / totalInv) * 100 : 0,
      todayChange: 0,
      todayChangePercentage: 0
    };
  }, [filteredHoldings]);

  // Haal de meest recente portfolio data op voor de summary cards
  const latestPortfolioData = useMemo(() => {
    if (history && history.length > 0) {
      return history[history.length - 1];
    }
    return null;
  }, [history]);

  const dailyChange = useMemo(() => {
    if (!history || history.length < 2) return { value: 0, percent: 0 };
    const latest = history[history.length - 1];
    const prev = history[history.length - 2];

    const isEur = displayCurrency === 'EUR';
    const latestVal = isEur ? (latest.total_value_eur ?? latest.total_value) : (latest.total_value ?? 0);
    const prevVal = isEur ? (prev.total_value_eur ?? prev.total_value) : (prev.total_value ?? 0);

    const diff = latestVal - prevVal;
    const pct = prevVal > 0 ? (diff / prevVal) * 100 : 0;
    return { value: diff, percent: pct };
  }, [history, displayCurrency]);

  const totalProfit = useMemo(() => {
    const isEur = displayCurrency === 'EUR';
    const val = latestPortfolioData
      ? (isEur ? (latestPortfolioData.total_value_eur ?? latestPortfolioData.total_value) : (latestPortfolioData.total_value ?? 0))
      : summary.totalValue;
    const inv = latestPortfolioData
      ? (isEur ? (latestPortfolioData.net_invested_eur ?? latestPortfolioData.net_invested) : (latestPortfolioData.net_invested ?? 0))
      : summary.totalInvested;
    const diff = val - inv;
    const pct = inv > 0 ? (diff / inv) * 100 : 0;
    return { value: diff, percent: pct };
  }, [latestPortfolioData, summary, displayCurrency]);

  const passiveIncome = useMemo(() => {
    let totalAnn = 0;
    let totalVal = 0;
    rawHoldings.forEach(h => {
      const yieldPct = h.dividend_yield || 0;
      totalAnn += (h.value || 0) * (yieldPct / 100);
      totalVal += h.value || 0;
    });

    if (totalAnn === 0) {
      const isEur = displayCurrency === 'EUR';
      const cumDivs = isEur ? (latestPortfolioData?.cumulative_dividends_eur ?? latestPortfolioData?.cumulative_dividends ?? 0) : (latestPortfolioData?.cumulative_dividends ?? 0);
      totalAnn = cumDivs > 0 ? cumDivs : (totalVal * 0.021);
    }

    const yieldPct = totalVal > 0 ? (totalAnn / totalVal) * 100 : 2.1;
    return { annual: totalAnn, yield: yieldPct };
  }, [rawHoldings, latestPortfolioData, displayCurrency]);

  // --- Periode Statistieken ---
  const periodStats = useMemo(() => {
    const totalTrans = filteredTransactions.length;
    const buys = filteredTransactions.filter(t => t.transaction_type === 'BUY').length;
    const sells = filteredTransactions.filter(t => t.transaction_type === 'SELL').length;

    let startValue = history.length > 0 ? history[0].total_value : 0;
    let endValue = history.length > 0 ? history[history.length - 1].total_value : 0;

    let netAssetInflow = 0;
    filteredTransactions.forEach(t => {
      let val = (t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0);
      if (t.transaction_type === 'SELL') {
        val = ((t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0));
      } else if (t.transaction_type === 'DIVIDEND') {
        val = ((t.quantity * t.price) - (t.taxes || 0));
      }

      // Converteer naar de weergavevaluta op basis van de historische wisselkoers
      const rate = t.historical_exchange_rate || 1;
      if (displayCurrency === 'EUR') {
        if (t.currency !== 'EUR') {
          val = val / rate;
        }
      } else {
        if (t.currency === 'EUR') {
          val = val * rate;
        }
      }

      if (t.transaction_type === 'BUY') {
        netAssetInflow += val;
      } else if (t.transaction_type === 'SELL') {
        netAssetInflow -= val;
      } else if (t.transaction_type === 'DIVIDEND') {
        netAssetInflow -= val;
      }
    });

    // Periode winst: Eindwaarde - Startwaarde - Netto geïnvesteerd bedrag in deze periode
    const periodProfit = endValue - startValue - netAssetInflow;

    return { totalTrans, buys, sells, periodProfit };
  }, [filteredTransactions, history, displayCurrency]);


  const formatCurrency = (val, overrideCurrency = null) => {
    const curr = overrideCurrency || displayCurrency;
    if (isIncognito) return curr === 'EUR' ? '€ ••••••' : '$ ••••••';
    return new Intl.NumberFormat(curr === 'EUR' ? 'nl-BE' : 'en-US', { style: 'currency', currency: curr }).format(val || 0);
  };
  const formatPercentage = (val) => isIncognito ? '••• %' : `${(val > 0 ? '+' : '')}${(val || 0).toFixed(2)}%`;

  // --- Helpers voor Custom Excel Imports ---
  const parseNumber = (val) => {
    if (typeof val === 'number') return val;
    if (!val) return 0;
    const str = String(val).trim();
    // Als het getal zowel een punt als een komma heeft (bijv 1.234,56 of 1,234.56)
    if (str.includes('.') && str.includes(',')) {
      if (str.lastIndexOf('.') < str.lastIndexOf(',')) {
        return parseFloat(str.replace(/\./g, '').replace(',', '.')); // EU formaat
      } else {
        return parseFloat(str.replace(/,/g, '')); // US formaat
      }
    }
    // Alleen een komma aanwezig (EU formaat)
    if (str.includes(',')) return parseFloat(str.replace(',', '.'));
    // Alleen een punt of geen decimalen (US formaat)
    return parseFloat(str);
  };

  const parseDeGiroDate = (dateStr, timeStr) => {
    try {
      const [day, month, year] = String(dateStr).split('-');
      return `${year}-${month}-${day}T${timeStr}:00.000Z`;
    } catch (e) { return new Date().toISOString(); }
  };

  const parseEtoroDate = (dateTimeStr) => {
    try {
      // Formaat: 02/03/2026 14:43:52
      const parts = String(dateTimeStr).split(' ');
      const [day, month, year] = parts[0].split('/');
      const time = parts[1] || '00:00:00';
      return `${year}-${month}-${day}T${time}.000Z`;
    } catch (e) { return new Date().toISOString(); }
  };

  // --- Download Excel Template ---
  const handleDownloadTemplate = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.json_to_sheet([
      { Ticker: 'AAPL', Type: 'BUY', Date: '2025-01-15 10:30', Broker: 'Etoro', Quantity: 10, Price: 150.50, Fees: 1.50, Taxes: 0.00, Currency: 'USD', 'Exchange Rate': 1 },
      { Ticker: 'MSFT', Type: 'SELL', Date: '2025-01-20 15:45', Broker: 'Degiro', Quantity: 5, Price: 310.20, Fees: 0.50, Taxes: 0.10, Currency: 'USD', 'Exchange Rate': 0.92 },
      { Ticker: 'NVDA', Type: 'DIVIDEND', Date: '2025-02-01', Broker: 'Bolero', Quantity: 20, Price: 0.15, Fees: 0, Taxes: 0.90, Currency: 'USD', 'Exchange Rate': 1 }
    ]);
    // Maak kolommen iets breder voor de leesbaarheid
    ws['!cols'] = [{ wch: 10 }, { wch: 10 }, { wch: 20 }, { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 15 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Transactions");
    XLSX.writeFile(wb, "Portfolio_Import_Template.xlsx");
  };

  const triggerUpload = (type) => {
    setUploadType(type);
    fileInputRef.current.click();
  };

  // --- Excel Bulk Import ---
  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const XLSX = await import('xlsx');
        const bstr = evt.target.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);

        let parsedTransactions = [];

        // === PARSING LOGICA OP MAAT ===
        if (uploadType === 'degiro') {
          const grouped = {};
          data.forEach(row => {
            // Zoek de Order Id kolom (soms met spaties achteraan)
            const orderIdRaw = Object.keys(row).find(k => k.trim().toLowerCase() === 'order id');
            const orderId = orderIdRaw ? row[orderIdRaw] : null;
            if (!orderId) return; // Sla momenteel losse dividenden over (alleen BUYS/SELLS verwerkt per request)

            if (!grouped[orderId]) grouped[orderId] = { fees: 0, taxes: 0, main: null };

            const desc = String(row['Omschrijving'] || '').toLowerCase();
            const mutatieKolom = Object.keys(row).find(k => k.trim().toLowerCase() === 'mutatie');
            const mutatie = parseNumber(row[mutatieKolom]);

            if (desc.startsWith('koop') || desc.startsWith('verkoop')) {
              grouped[orderId].main = row;
              grouped[orderId].type = desc.startsWith('koop') ? 'BUY' : 'SELL';
              // Haal de Qty en Price uit de tekst "Koop 4 @ 147,54 EUR"
              const match = desc.match(/(koop|verkoop)\s+([\d,.]+)\s+@\s+([\d,.]+)/i);
              if (match) {
                grouped[orderId].qty = parseNumber(match[2]);
                grouped[orderId].price = parseNumber(match[3]);
              }
            } else if (desc.includes('belasting')) {
              grouped[orderId].taxes += Math.abs(mutatie);
            } else if (desc.includes('kosten')) {
              grouped[orderId].fees += Math.abs(mutatie);
            }
          });

          parsedTransactions = Object.values(grouped).filter(g => g.main).map(g => {
            const row = g.main;
            return {
              ticker: row['Product'] || row['Product '],
              isin: String(row['ISIN'] || '').trim(),
              transaction_type: g.type,
              broker_id: 2, // DeGiro ID
              quantity: g.qty,
              price: g.price,
              purchase_time: parseDeGiroDate(row['Datum'], row['Tijd']),
              fees: g.fees,
              taxes: g.taxes,
              currency: row['FX'] || 'EUR',
              exchange_rate: 1,
              _brokerName: 'Degiro'
            };
          });

        } else if (uploadType === 'etoro') {
          const sheetName = wb.SheetNames.find(n => n.toLowerCase().includes('accountactiviteit') || n.toLowerCase().includes('account activity'));
          if (!sheetName) throw new Error("Kon tabblad 'Accountactiviteit' niet vinden in eToro Excel.");
          const etoroData = XLSX.utils.sheet_to_json(wb.Sheets[sheetName]);

          const grouped = {};
          etoroData.forEach(row => {
            const posId = row['Positie-ID'] || row['Position ID'];
            if (!posId) return;
            if (!grouped[posId]) grouped[posId] = { fees: 0, transactions: [] };

            const typeRaw = String(row['Type'] || '').toLowerCase();
            const details = String(row['Details'] || '');
            const amount = parseNumber(row['Bedrag'] || row['Amount']);
            const units = parseNumber(row['Eenheden'] || row['Units']);

            // Fallback voor dividenden (soms geen units vermeld in eToro)
            const actualQty = units > 0 ? units : 1;
            const actualPrice = units > 0 ? Math.abs(amount) / units : Math.abs(amount);

            if (typeRaw.includes('openen') || typeRaw.includes('open position')) {
              grouped[posId].transactions.push({
                type: 'BUY',
                ticker: details.split('/')[0].trim(),
                qty: actualQty,
                price: actualPrice,
                date: row['Datum'] || row['Date']
              });
            } else if (typeRaw.includes('winst/verlies') || typeRaw.includes('profit/loss') || typeRaw.includes('sluiten')) {
              grouped[posId].transactions.push({
                type: 'SELL',
                ticker: details.split('/')[0].trim(),
                qty: actualQty,
                price: actualPrice,
                date: row['Datum'] || row['Date']
              });
            } else if (typeRaw.includes('commissie') || typeRaw.includes('commission') || typeRaw.includes('rollover')) {
              grouped[posId].fees += Math.abs(amount);
            } else if (typeRaw.includes('dividend')) {
              grouped[posId].transactions.push({
                type: 'DIVIDEND',
                ticker: details.split('/')[0].trim(),
                qty: actualQty,
                price: actualPrice,
                date: row['Datum'] || row['Date']
              });
            }
          });

          parsedTransactions = [];
          Object.values(grouped).forEach(g => {
            g.transactions.forEach((t, index) => {
              parsedTransactions.push({
                ticker: t.ticker,
                isin: null,
                transaction_type: t.type,
                broker_id: 1, // eToro ID
                quantity: t.qty,
                price: t.price,
                purchase_time: parseEtoroDate(t.date),
                fees: index === 0 ? g.fees : 0, // Kosten enkel aan het 1ste record van deze positie toewijzen
                taxes: 0,
                currency: 'USD',
                exchange_rate: 1,
                import_source: 'etoro_statement',
                _brokerName: 'Etoro'
              });
            });
          });

        } else {
          // Standaard Template Parsing
          parsedTransactions = data.map(row => {
            const rawBroker = row['Broker'] || row['Platform'] || 'Etoro';
            let broker_id = 1;
            if (String(rawBroker).toLowerCase().includes('degiro')) broker_id = 2;
            else if (String(rawBroker).toLowerCase().includes('saxo')) broker_id = 3;
            else if (String(rawBroker).toLowerCase().includes('bolero')) broker_id = 4;

            return {
              ticker: row['Ticker'] || row['Symbol'] || row['Aandeel'],
              isin: row['ISIN'],
              transaction_type: (row['Type'] || row['Action'] || row['Actie'])?.toUpperCase(),
              broker_id: broker_id,
              quantity: parseFloat(row['Quantity'] || row['Shares'] || row['Aantal']),
              price: parseFloat(row['Price'] || row['Cost Per Share'] || row['Prijs']),
              purchase_time: convertExcelDate(row['Date'] || row['Datum']),
              fees: parseFloat(row['Fees'] || row['Commissions'] || row['Kosten']) || 0,
              taxes: parseFloat(row['Taxes'] || row['Belasting'] || row['Belastingen']) || 0,
              currency: row['Currency'] || row['Valuta'] || 'USD',
              exchange_rate: parseFloat(row['Exchange Rate'] || row['FX Rate'] || row['Wisselkoers']) || 1,
              _brokerName: rawBroker
            };
          });
        }

        // Haal álle transacties van de gebruiker op, ongeacht het geselecteerde tijdsframe in de UI,
        // om een 100% accurate duplicaat check te garanderen.
        let allTransactionsForCheck = rawTransactions;
        try {
          const allTransRes = await http.get(`/portfolio/transactions?userId=${uid}&period=All`);
          allTransactionsForCheck = allTransRes.data;
        } catch (err) {
          console.warn("Kon niet alle transacties ophalen voor duplicaat check", err);
        }

        // === DUPLICAAT CHECK OP DE GEPARSEDE DATA ===
        const mappedTransactions = parsedTransactions.filter(t => (t.ticker || t.isin) && t.transaction_type && !isNaN(t.quantity) && !isNaN(t.price)).map(row => {
          // Lokale Duplicaat Check (Vergelijkt met alle transacties in de database)
          const rowDate = new Date(row.purchase_time).toISOString().split('T')[0];

          // Zoek ALLE transacties op dezelfde dag voor dit aandeel
          const dayTransactions = allTransactionsForCheck.filter(t => {
            const tDate = new Date(t.purchase_time).toISOString().split('T')[0];
            // Controleer op ISIN indien beschikbaar, anders Ticker
            const isSameAsset = row.isin ? t.isin === row.isin : t.ticker_symbol === row.ticker;
            return isSameAsset && tDate === rowDate;
          });

          // Exacte/Mogelijke match (zelfde type, qty en ongeveer zelfde prijs)
          const matchedTransaction = dayTransactions.find(t =>
            t.transaction_type === row.transaction_type &&
            Math.abs(t.quantity - row.quantity) < 0.0001 &&
            Math.abs(t.price - row.price) <= 0.015
          );

          return {
            ...row,
            user_id: Number(uid) || 1,
            _isDuplicate: !!matchedTransaction, // Interne flag voor weergave
            _duplicateMatch: matchedTransaction, // Bewaar de originele transactie
            _dayReferences: dayTransactions, // Bewaar referentietransacties van die dag
            _selected: !matchedTransaction    // Vink standaard af als het een duplicaat is
          };
        });

        // Toon het review scherm in plaats van direct door te sturen
        setImportPreviewData(mappedTransactions);
        setShowImportReviewModal(true);

      } catch (error) {
        console.error(error);
        alert("Fout bij het inlezen van Excel bestand. Controleer de kolomnamen.");
      }
      fileInputRef.current.value = ""; // Reset de input
    };
    reader.readAsBinaryString(file);
  };

  const convertExcelDate = (excelDate) => {
    if (!excelDate) return new Date().toISOString();
    // Als Excel datum een numerieke format (serial) is
    if (typeof excelDate === 'number') return new Date(Math.round((excelDate - 25569) * 86400 * 1000)).toISOString();
    // Anders JS dit laten proberen te converteren
    return new Date(excelDate).toISOString();
  };

  const toggleImportRow = (index) => {
    const newData = [...importPreviewData];
    newData[index]._selected = !newData[index]._selected;
    setImportPreviewData(newData);
  };

  const confirmImport = async () => {
    const dataToImport = importPreviewData.filter(t => t._selected);
    if (dataToImport.length === 0) {
      alert("Geen transacties geselecteerd om te importeren.");
      return;
    }

    const earliestDate = dataToImport.reduce((min, t) => {
      const d = new Date(t.purchase_time);
      return d < min ? d : min;
    }, new Date());

    const res = await http.post('/portfolio/addMultipleTransactions', { transactions: dataToImport });
    alert(res.data.message);
    setShowImportReviewModal(false);
    fetchPortfolioData();
    handleRecalculateHistory(true, earliestDate.toISOString().split('T')[0]); // Automatische herberekening op de achtergrond starten
  };

  // --- Configuratie Donut Chart (Asset Allocation) ---
  const sortedForDonut = [...filteredHoldings].sort((a, b) => b.value - a.value);
  const donutData = {
    labels: sortedForDonut.map(h => h.ticker),
    datasets: [
      {
        data: sortedForDonut.map(h => h.value),
        backgroundColor: ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#4f46e5', '#0d9488', '#ea580c', '#0891b2', '#0284c7', '#475569'],
        borderWidth: 2,
        borderColor: '#ffffff',
        hoverOffset: 10,
      },
    ],
  };

  const donutOptions = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '80%', // Iets dunnere donut voor modernere look
    plugins: {
      legend: { display: false }, // Verbergen we om zelf een strakkere lijst ernaast te kunnen maken, of we laten hem weg voor clean look
      tooltip: {
        backgroundColor: 'rgba(17, 24, 39, 0.95)',
        padding: 12,
        cornerRadius: 8,
        callbacks: {
          label: (context) => {
            if (isIncognito) return ' ••••••';
            const value = context.raw;
            return ` ${formatCurrency(value)}`;
          }
        }
      }
    },
  };

  // --- Configuratie Lijngrafiek (Portfolio Performance) ---
  const lineData = useMemo(() => {
    const labels = history.map(h => new Date(h.date).toLocaleDateString('nl-BE'));
    const datasets = [];

    if (chartView === 'value') {
      datasets.push({
        label: 'Portfolio Value',
        data: history.map(h => h.total_value),
        borderColor: '#2563eb', // Dieper blauw zoals Snowball
        backgroundColor: 'rgba(37, 99, 235, 0.05)',
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 6,
        fill: true,
        tension: 0.1 // Minder curve, strakkere "finance" look
      });
    } else { // chartView === 'rendement'
      datasets.push({
        label: 'Asset XIRR',
        data: history.map(h => (isFinite(h.asset_xirr) ? h.asset_xirr * 100 : null)),
        borderColor: '#059669',
        backgroundColor: 'rgba(5, 150, 105, 0.05)',
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        fill: false,
        tension: 0.1
      });
      datasets.push({
        label: 'Account XIRR',
        data: history.map(h => (isFinite(h.account_xirr) ? h.account_xirr * 100 : null)),
        borderColor: '#d97706',
        backgroundColor: 'rgba(245, 158, 11, 0.1)',
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        fill: false,
        tension: 0.1
      });
    }

    if (showTransOnChart) {
      const transData = history.map(h => {
        const tDateStr = new Date(h.date).toLocaleDateString('nl-BE');
        const dayTrans = filteredTransactions.filter(t => new Date(t.purchase_time).toLocaleDateString('nl-BE') === tDateStr && ['BUY', 'SELL', 'DIVIDEND'].includes(t.transaction_type));

        if (dayTrans.length > 0) {
          return chartView === 'value' ? h.total_value : (h.asset_xirr * 100);
        }
        return null;
      });

      datasets.push({
        type: 'line',
        label: 'Transactions',
        data: transData,
        showLine: false,
        pointBackgroundColor: history.map(h => {
          const tDateStr = new Date(h.date).toLocaleDateString('nl-BE');
          const dayTrans = filteredTransactions.filter(t => new Date(t.purchase_time).toLocaleDateString('nl-BE') === tDateStr && ['BUY', 'SELL', 'DIVIDEND'].includes(t.transaction_type));
          if (dayTrans.length > 0) {
            if (dayTrans.some(t => t.transaction_type === 'BUY')) return '#10B981'; // Groen voor Buy
            if (dayTrans.some(t => t.transaction_type === 'SELL')) return '#EF4444'; // Rood voor Sell
            return '#3B82F6'; // Blauw voor dividend
          }
          return 'transparent';
        }),
        pointBorderColor: '#fff',
        pointBorderWidth: 2,
        pointRadius: 6,
        pointHoverRadius: 8,
        pointHitRadius: 10
      });
    }

    return { labels, datasets };
  }, [history, chartView, showTransOnChart, filteredTransactions]);

  const lineOptions = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    onClick: (event, elements) => {
      if (elements.length > 0) {
        const dataIndex = elements[0].index;
        const clickedRawDate = history[dataIndex].date;
        const endDate = new Date(clickedRawDate);
        const startDate = new Date(endDate);
        startDate.setFullYear(startDate.getFullYear() - 1);

        setCustomEndDate(endDate.toISOString().split('T')[0]);
        setCustomStartDate(startDate.toISOString().split('T')[0]);
        setChartPeriod('Custom');
      }
    },
    plugins: {
      legend: { display: false }, // Snowball verbergt standaard de chart.js legend voor clean look
      tooltip: {
        backgroundColor: 'rgba(17, 24, 39, 0.95)',
        titleFont: { size: 13, family: 'Inter, sans-serif', weight: 'normal', color: '#9CA3AF' },
        bodyFont: { size: 14, family: 'Inter, sans-serif', weight: 'bold' },
        padding: 12,
        cornerRadius: 8,
        displayColors: false,
        mode: 'index',
        intersect: false,
        callbacks: {
          title: (items) => { return items[0].label; },
          label: (context) => {
            if (isIncognito) return '••••••';
            if (context.dataset.label === 'Transactions') {
              const h = history[context.dataIndex];
              const tDateStr = new Date(h.date).toLocaleDateString('nl-BE');
              const dayTrans = filteredTransactions.filter(t => new Date(t.purchase_time).toLocaleDateString('nl-BE') === tDateStr && ['BUY', 'SELL', 'DIVIDEND'].includes(t.transaction_type));
              if (dayTrans.length === 0) return null;

              const grouped = {};
              dayTrans.forEach(t => {
                const key = `${t.transaction_type}_${t.ticker_symbol || 'Asset'}`;
                if (!grouped[key]) {
                  grouped[key] = { type: t.transaction_type, ticker: t.ticker_symbol || 'Asset', totalValue: 0, totalQty: 0 };
                }
                grouped[key].totalValue += (t.quantity * t.price);
                grouped[key].totalQty += t.quantity;
              });

              return Object.values(grouped).map(g => `${g.type} ${g.ticker}: ${formatCurrency(g.totalValue)}`);
            }
            return chartView === 'value'
              ? `${formatCurrency(context.raw)}`
              : `${context.raw?.toFixed(2)}%`;
          }
        }
      }
    },
    scales: {
      x: { grid: { display: false }, border: { display: false }, ticks: { maxTicksLimit: 8, font: { family: 'Inter, sans-serif' }, color: '#9CA3AF' } },
      y: { grid: { color: '#F3F4F6' }, border: { display: false }, ticks: { font: { family: 'Inter, sans-serif' }, color: '#9CA3AF', callback: (value) => isIncognito ? '•••' : (chartView === 'value' ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 3, notation: "compact", compactDisplay: "short" }).format(value) : `${value}%`) } }
    },
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    hover: { mode: 'nearest', intersect: true }
  }), [chartView, history, showTransOnChart, filteredTransactions]);

  const isFiscusBeta = !isAdmin && (userRole === 'free' || userRole === 'fiscus_beta' || previewRole === 'free' || previewRole === 'fiscus_beta');

  // Granulaire tab-rechten (GeoDynamics-stijl: elk vinkje bij Rollen & Rechten werkt direct door)
  const canTab = (key, fallback = true) => {
    if (isAdmin) return true;
    if (userPermissions && userPermissions[key] !== undefined) return Boolean(userPermissions[key]);
    return isFiscusBeta ? false : fallback;
  };

  // --- Tab Configuratie (100% gestuurd door rol-privileges) ---
  const TABS = [
    ...(canTab('canViewPortfolioOverview', true) ? [{ id: 'common', label: isFiscusBeta ? 'Overzicht' : 'Common', icon: 'ph-chart-pie' }] : []),
    ...(canUseAdvisor ? [{ id: 'advisor', label: 'Strategie Assistent', icon: 'ph-sparkle' }] : []),
    ...(canTab('canViewPortfolioDiversification', true) ? [{ id: 'diversification', label: 'Diversification', icon: 'ph-chart-polar' }] : []),
    ...(canTab('canViewPortfolioDividends', true) ? [{ id: 'dividends', label: 'Dividends', icon: 'ph-money' }] : []),
    ...(canTab('canViewPortfolioGrowth', true) ? [{ id: 'growth', label: 'Growth', icon: 'ph-trend-up' }] : []),
    ...(canTab('canViewPortfolioMetrics', true) ? [{ id: 'metrics', label: 'Metrics', icon: 'ph-sliders' }] : []),
    ...(canTab('canViewPortfolioTransactions', true) ? [{ id: 'transactions', label: isFiscusBeta ? 'Transacties' : 'Transactions', icon: 'ph-list-dashes' }] : []),
    ...(canTab('canViewPortfolioIncome', true) ? [{ id: 'income', label: 'Income', icon: 'ph-wallet' }] : []),
    ...(canTab('canViewPortfolioTaxes', true) ? [{ id: 'taxes', label: 'Belastingen', icon: 'ph-receipt' }] : [])
  ];

  // Zorg dat gebruiker altijd op een toegestane tab staat (ook na rol-wijziging of abonnement-downgrade)
  useEffect(() => {
    const allowedIds = TABS.map(t => t.id);
    if (allowedIds.length > 0 && !allowedIds.includes(activeTab)) {
      setActiveTab(allowedIds[0]);
    }
    if (!canUseAdvisor && selectedStrategyPortfolio !== 'ALL') {
      setSelectedStrategyPortfolio('ALL');
    }
    if (!canViewBudget && availableBalanceData?.totalAmount) {
      setAvailableBalanceData({ totalAmount: 0, balances: {} });
    }
  }, [activeTab, canUseAdvisor, selectedStrategyPortfolio, canViewBudget, TABS.length]);

  // Lokale filter logica voor de timeframes op de Growth tab (zonder API calls)
  const filterHistoryLocally = (hist, period, start, end) => {
    if (!hist || hist.length === 0) return [];
    if (period === 'All') return hist;

    // Bepaal de meest recente datum in de beschikbare historie
    const latestDateStr = typeof hist[hist.length - 1].date === 'string'
      ? hist[hist.length - 1].date.substring(0, 10)
      : new Date(hist[hist.length - 1].date).toISOString().split('T')[0];
    const latestDate = new Date(latestDateStr);

    let startDateStr = '';
    let endDateStr = latestDateStr;

    if (period === 'Custom') {
      if (start && end && start.length === 10 && end.length === 10 && new Date(start) <= new Date(end)) {
        startDateStr = start;
        endDateStr = end;
      } else {
        return []; // Toon geen data totdat de custom dates correct zijn ingevuld
      }
    } else {
      const startDate = new Date(latestDate);
      const upperPeriod = String(period).toUpperCase();
      if (upperPeriod === '1W' || upperPeriod === '7D') {
        startDate.setDate(startDate.getDate() - 7);
      } else if (upperPeriod === '1M') {
        startDate.setMonth(startDate.getMonth() - 1);
      } else if (upperPeriod === '3M') {
        startDate.setMonth(startDate.getMonth() - 3);
      } else if (upperPeriod === '6M') {
        startDate.setMonth(startDate.getMonth() - 6);
      } else if (upperPeriod === 'YTD') {
        startDate.setMonth(0, 1);
      } else if (upperPeriod === '1Y') {
        startDate.setFullYear(startDate.getFullYear() - 1);
      } else if (upperPeriod === '2Y') {
        startDate.setFullYear(startDate.getFullYear() - 2);
      } else if (upperPeriod === '3Y') {
        startDate.setFullYear(startDate.getFullYear() - 3);
      } else if (upperPeriod === '5Y') {
        startDate.setFullYear(startDate.getFullYear() - 5);
      } else if (upperPeriod === 'ALL') {
        startDate.setFullYear(1970);
      } else {
        startDate.setFullYear(startDate.getFullYear() - 1);
      }
      startDateStr = startDate.toISOString().split('T')[0];
    }
    return hist.filter(h => {
      const hDateStr = typeof h.date === 'string' ? h.date.substring(0, 10) : new Date(h.date).toISOString().split('T')[0];
      return hDateStr >= startDateStr && hDateStr <= endDateStr;
    });
  };

  const filteredHistVal = useMemo(() => filterHistoryLocally(history, valPeriod, valStart, valEnd), [history, valPeriod, valStart, valEnd]);
  const filteredHistPerf = useMemo(() => filterHistoryLocally(history, perfPeriod, perfStart, perfEnd), [history, perfPeriod, perfStart, perfEnd]);

  // Reusable Timeframe Selector per Grafiek
  const renderTimeframeSelector = (period, setPeriod, customStart, setCustomStart, customEnd, setCustomEnd) => (
    <div className="flex bg-gray-100 p-0.5 rounded-lg border border-gray-200">
      {['1W', '1M', '3M', '6M', 'YTD', '1Y', '2Y', '5Y', 'All', 'Custom'].map(p => (
        <button
          key={p}
          onClick={() => {
            if (p === 'Custom' && period !== 'Custom') {
              const { start, end } = calculateDatesForPeriod(period === 'Custom' ? '1Y' : period);
              setCustomStart(start);
              setCustomEnd(end);
            }
            setPeriod(p);
          }}
          className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${period === p ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
        >
          {p}
        </button>
      ))}
      {period === 'Custom' && (
        <div className="flex items-center bg-white border border-gray-300 rounded-md overflow-hidden ml-1 h-[28px]">
          <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="px-2 py-1 text-xs font-semibold border-none outline-none focus:ring-0 bg-transparent text-gray-700 cursor-pointer" />
          <span className="text-gray-300 font-medium px-1">→</span>
          <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="px-2 py-1 text-xs font-semibold border-none outline-none focus:ring-0 bg-transparent text-gray-700 cursor-pointer" />
        </div>
      )}
    </div>
  );

  // --- Growth Tab Chart Logica ---
  const growthChart1Data = useMemo(() => {
    const labels = filteredHistVal.map(h => new Date(h.date).toLocaleDateString('nl-BE'));
    const datasets = [];

    datasets.push({
      label: 'Portfolio Value',
      data: filteredHistVal.map(h => h.total_value),
      borderColor: '#2563eb',
      backgroundColor: 'rgba(37, 99, 235, 0.1)',
      borderWidth: 2,
      fill: true,
      pointRadius: 0,
      pointHoverRadius: 4,
      tension: 0.1
    });

    if (growthShowCostBasis) {
      datasets.push({
        label: 'Cost Basis',
        data: filteredHistVal.map(h => h.net_invested),
        borderColor: '#9CA3AF',
        borderWidth: 2,
        borderDash: [5, 5],
        fill: false,
        pointRadius: 0,
        pointHoverRadius: 4,
        tension: 0.1
      });
    }

    if (growthShowTrades) {
      const transData = filteredHistVal.map(h => {
        const tDateStr = new Date(h.date).toLocaleDateString('nl-BE');
        const dayTrans = filteredTransactions.filter(t => new Date(t.purchase_time).toLocaleDateString('nl-BE') === tDateStr && ['BUY', 'SELL', 'DIVIDEND'].includes(t.transaction_type));
        return dayTrans.length > 0 ? h.total_value : null;
      });

      datasets.push({
        type: 'line',
        label: 'Trades',
        data: transData,
        showLine: false,
        pointBackgroundColor: filteredHistVal.map(h => {
          const tDateStr = new Date(h.date).toLocaleDateString('nl-BE');
          const dayTrans = filteredTransactions.filter(t => new Date(t.purchase_time).toLocaleDateString('nl-BE') === tDateStr && ['BUY', 'SELL', 'DIVIDEND'].includes(t.transaction_type));
          if (dayTrans.length > 0) {
            if (dayTrans.some(t => t.transaction_type === 'BUY')) return '#10B981';
            if (dayTrans.some(t => t.transaction_type === 'SELL')) return '#EF4444';
            return '#3B82F6';
          }
          return 'transparent';
        }),
        pointBorderColor: '#fff',
        pointBorderWidth: 2,
        pointRadius: 6,
        pointHoverRadius: 8
      });
    }

    return { labels, datasets };
  }, [filteredHistVal, growthShowCostBasis, growthShowTrades, filteredTransactions]);

  const growthChart1Options = useMemo(() => ({
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (ctx) => isIncognito ? '••••••' : `${ctx.dataset.label}: ${formatCurrency(ctx.raw)}` } }
    },
    scales: {
      x: { grid: { display: false }, ticks: { maxTicksLimit: 8, font: { family: 'Inter, sans-serif' }, color: '#9CA3AF' }, border: { display: false } },
      y: { grid: { color: '#F3F4F6' }, border: { display: false }, ticks: { font: { family: 'Inter, sans-serif' }, color: '#9CA3AF', callback: (val) => isIncognito ? '•••' : new Intl.NumberFormat('en-US', { style: 'currency', currency: displayCurrency, maximumSignificantDigits: 3, notation: "compact", compactDisplay: "short" }).format(val) } }
    }
  }), [displayCurrency]);

  const growthChart2Data = useMemo(() => {
    const labels = filteredHistPerf.map(h => new Date(h.date).toLocaleDateString('nl-BE'));
    const datasets = [];

    const baselineGain = filteredHistPerf.length > 0 ? (filteredHistPerf[0].total_value - filteredHistPerf[0].net_invested) : 0;
    const baselineDivs = filteredHistPerf.length > 0 ? filteredHistPerf[0].cumulative_dividends : 0;
    const baselineValue = filteredHistPerf.length > 0 ? (filteredHistPerf[0].total_value || 1) : 1;

    const perfData = filteredHistPerf.map((h) => {
      const capitalGainAllTime = h.total_value - h.net_invested;
      const dividendsAllTime = h.cumulative_dividends;

      let cg = capitalGainAllTime;
      let div = dividendsAllTime;

      if (growthPerfCalcFor === 'period') {
        cg = capitalGainAllTime - baselineGain;
        div = dividendsAllTime - baselineDivs;
      }

      if (growthPerfType === 'percent') {
        const invested = h.net_invested || 1;
        cg = (cg / invested) * 100;
        div = (div / invested) * 100;
      }

      return { capitalGain: cg, dividends: div, totalProfit: cg + div };
    });

    if (growthPerfGroupBySource) {
      datasets.push({ label: 'Capital Gain', data: perfData.map(d => d.capitalGain), borderColor: '#10B981', backgroundColor: 'rgba(16, 185, 129, 0.1)', borderWidth: 2, fill: true, pointRadius: 0, pointHoverRadius: 4, tension: 0.1 });
      datasets.push({ label: 'Dividends', data: perfData.map(d => d.dividends), borderColor: '#8B5CF6', backgroundColor: 'rgba(139, 92, 246, 0.1)', borderWidth: 2, fill: true, pointRadius: 0, pointHoverRadius: 4, tension: 0.1 });
    } else {
      datasets.push({ label: 'Total Profit', data: perfData.map(d => d.totalProfit), borderColor: '#3B82F6', backgroundColor: 'rgba(59, 130, 246, 0.1)', borderWidth: 2, fill: true, pointRadius: 0, pointHoverRadius: 4, tension: 0.1 });
    }

    return { labels, datasets };
  }, [filteredHistPerf, growthPerfCalcFor, growthPerfType, growthPerfGroupBySource]);

  const growthChart2Options = useMemo(() => ({
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { position: 'top', align: 'end', labels: { usePointStyle: true, boxWidth: 8 } }, tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${growthPerfType === 'value' ? formatCurrency(ctx.raw) : ctx.raw.toFixed(2) + '%'}` } } },
    scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8, font: { family: 'Inter, sans-serif' }, color: '#9CA3AF' }, border: { display: false } }, y: { grid: { color: '#F3F4F6' }, border: { display: false }, ticks: { font: { family: 'Inter, sans-serif' }, color: '#9CA3AF', callback: (val) => growthPerfType === 'value' ? new Intl.NumberFormat('en-US', { style: 'currency', currency: displayCurrency, maximumSignificantDigits: 3, notation: "compact", compactDisplay: "short" }).format(val) : `${val}%` } } }
  }), [growthPerfType, displayCurrency]);

  const dynamicsChartData = useMemo(() => {
    const labels = dynamicsData.map(d => d.period);
    const data = dynamicsData.map(d => dynamicsDisplay === 'percent' ? d.returnPercent : d.returnValue);

    return {
      labels,
      datasets: [{
        label: 'Return',
        data,
        backgroundColor: data.map(v => v >= 0 ? 'rgba(16, 185, 129, 0.6)' : 'rgba(239, 68, 68, 0.6)'),
        borderColor: data.map(v => v >= 0 ? 'rgb(16, 185, 129)' : 'rgb(239, 68, 68)'),
        borderWidth: 1,
      }]
    };
  }, [dynamicsData, dynamicsDisplay]);

  const dynamicsChartOptions = useMemo(() => ({
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx) => {
            const value = ctx.raw;
            return dynamicsDisplay === 'percent' ? `${value.toFixed(2)}%` : formatCurrency(value);
          }
        }
      }
    },
    scales: {
      x: { grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 12 } },
      y: {
        grid: { color: '#F3F4F6' },
        ticks: {
          callback: (val) => dynamicsDisplay === 'percent' ? `${val.toFixed(0)}%` : new Intl.NumberFormat('en-US', { style: 'currency', currency: displayCurrency, notation: "compact", compactDisplay: "short" }).format(val)
        }
      }
    }
  }), [dynamicsDisplay, displayCurrency]);

  // --- Dividends Tab Logica ---
  const dividendTransactions = useMemo(() => {
    return filteredTransactions.filter(t => t.transaction_type === 'DIVIDEND');
  }, [filteredTransactions]);

  const filteredDivs = useMemo(() => {
    if (!dividendTransactions || dividendTransactions.length === 0) return [];
    if (divTimeframe === 'All') return dividendTransactions;

    let startDateStr = '';
    let endDateStr = new Date().toISOString().split('T')[0];

    if (divTimeframe === 'Custom') {
      if (divStart && divEnd && divStart.length === 10 && divEnd.length === 10 && new Date(divStart) <= new Date(divEnd)) {
        startDateStr = divStart;
        endDateStr = divEnd;
      } else {
        return [];
      }
    } else {
      const { start: s, end: e } = calculateDatesForPeriod(divTimeframe);
      startDateStr = s;
      endDateStr = e;
    }
    return dividendTransactions.filter(d => {
      const dDate = new Date(d.purchase_time).toISOString().split('T')[0];
      return dDate >= startDateStr && dDate <= endDateStr;
    });
  }, [dividendTransactions, divTimeframe, divStart, divEnd]);

  const divChartData = useMemo(() => {
    const grouped = {};
    filteredDivs.forEach(d => {
      const date = new Date(d.purchase_time);
      let key = '';
      if (divGrouping === 'monthly') {
        key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      } else if (divGrouping === 'annually') {
        key = `${date.getFullYear()}`;
      } else if (divGrouping === 'quarterly') {
        const q = Math.floor(date.getMonth() / 3) + 1;
        key = `${date.getFullYear()}-Q${q}`;
      }

      if (!grouped[key]) grouped[key] = 0;
      grouped[key] += (d.quantity * d.price) - (d.taxes || 0); // Netto dividend
    });

    const sortedKeys = Object.keys(grouped).sort();
    const data = sortedKeys.map(k => grouped[k]);

    return {
      labels: sortedKeys,
      datasets: [{ label: 'Net Dividends', data: data, backgroundColor: 'rgba(139, 92, 246, 0.8)', borderColor: 'rgb(139, 92, 246)', borderWidth: 1, borderRadius: 4 }]
    };
  }, [filteredDivs, divGrouping]);

  const divChartOptions = useMemo(() => ({
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => `Netto Dividend: ${formatCurrency(ctx.raw)}` } } },
    scales: { x: { grid: { display: false }, ticks: { font: { family: 'Inter, sans-serif' }, color: '#9CA3AF' } }, y: { grid: { color: '#F3F4F6' }, border: { display: false }, ticks: { font: { family: 'Inter, sans-serif' }, color: '#9CA3AF', callback: (val) => new Intl.NumberFormat('en-US', { style: 'currency', currency: displayCurrency, notation: "compact", compactDisplay: "short" }).format(val) } } }
  }), [displayCurrency]);

  const totalDivsPeriod = useMemo(() => filteredDivs.reduce((sum, d) => sum + ((d.quantity * d.price) - (d.taxes || 0)), 0), [filteredDivs]);
  const divByAssetData = useMemo(() => {
    const grouped = {};
    filteredDivs.forEach(d => {
      const ticker = d.ticker_symbol || `ID: ${d.aandeel_id}`;
      if (!grouped[ticker]) grouped[ticker] = { ticker, totalGross: 0, totalNet: 0, totalTaxes: 0, count: 0 };
      const gross = d.quantity * d.price;
      const tax = d.taxes || 0;
      grouped[ticker].totalGross += gross;
      grouped[ticker].totalTaxes += tax;
      grouped[ticker].totalNet += (gross - tax);
      grouped[ticker].count += 1;
    });
    return Object.values(grouped).sort((a, b) => b.totalNet - a.totalNet);
  }, [filteredDivs]);

  const otherCashSum = useMemo(() => {
    let sum = 0;
    if (availableBalanceData?.balances) {
      Object.entries(availableBalanceData.balances).forEach(([name, amount]) => {
        const lower = name.toLowerCase();
        if (!lower.includes('etoro') && !lower.includes('degiro')) {
          sum += (Number(amount) || 0);
        }
      });
    }
    return sum;
  }, [availableBalanceData]);

  const totalCashDisplay = useMemo(() => {
    return (availableBalanceData?.totalAmount > 0)
      ? availableBalanceData.totalAmount
      : ((brokerCash?.totalCashEur || 0) + otherCashSum);
  }, [availableBalanceData, brokerCash, otherCashSum]);

  // Global loading screen removed to keep layout stable and tab items interactive

  return (
    <div className="font-sans text-gray-900 w-full">
      {/* Verborgen file input voor imports */}
      <input type="file" accept=".xlsx, .xls, .csv" className="hidden" ref={fileInputRef} onChange={handleFileUpload} />

      {/* Twee-koloms indeling op Desktop (Links deeltabs, Rechts inhoud) */}
      <div className="flex flex-col md:flex-row items-start gap-4 lg:gap-5 w-full -mt-1">
        {/* Linkse deel: Deeltabs Navigatie (Desktop) - Zonder kader, op achtergrond, sticky en intern scrollbaar */}
        <aside className="hidden md:flex flex-col w-52 lg:w-56 shrink-0 sticky top-14 h-[calc(100vh-4.8rem)] max-h-[calc(100vh-4.8rem)] justify-between -ml-1 lg:-ml-2 pb-1">
          {/* Scrollbare lijst met deeltabs - min-h-0 is essentieel zodat de lijst intern scrollt en de onderkant altijd in beeld blijft */}
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-0.5 pr-1">
            <div className="px-3 py-1 text-[11px] font-black uppercase tracking-wider text-gray-400">
              Navigatie
            </div>
            {TABS.map(tab => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => startTransition(() => setActiveTab(tab.id))}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm transition-all text-left ${isActive
                    ? 'font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/70 shadow-2xs'
                    : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                    }`}
                >
                  <i className={`ph-fill ${tab.icon} text-lg ${isActive ? 'text-emerald-600' : 'text-slate-400'}`}></i>
                  <span className="flex-1 truncate">{tab.label}</span>
                  {tab.id === 'taxes' && hasFiscusAlert && (
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" title="Openstaande TOB of maandelijkse CSV-check"></span>
                  )}
                </button>
              );
            })}

            {/* Subtiele lichtgrijze Premium deeltabs: enkel voor deeltabs die in Niveau 1 (app_catalog) én in een ACTIEVE hogere rol (pro_features) AAN staan, maar in deze rol UIT */}
            {!isAdmin && (() => {
              let catalog = null;
              let activePro = null;
              try {
                const rawCat = localStorage.getItem('app_catalog');
                if (rawCat) catalog = JSON.parse(rawCat);
                const rawPro = localStorage.getItem('pro_features');
                if (rawPro) activePro = JSON.parse(rawPro);
              } catch {}
              const lockedProSubtabs = [
                { id: 'diversification', permKey: 'canViewPortfolioDiversification', label: 'Spreiding', icon: 'ph-chart-polar', desc: 'Zie in één oogopslag je verdeling per sector, regio, valuta en assetklasse zodat je portefeuille in balans blijft.' },
                { id: 'dividends', permKey: 'canViewPortfolioDividends', label: 'Dividenden Kalender', icon: 'ph-money', desc: 'Maandelijkse dividendkalender, verwachte uitkeringen en historisch dividendrendement per aandeel.' },
                { id: 'growth', permKey: 'canViewPortfolioGrowth', label: 'Groei & XIRR', icon: 'ph-trend-up', desc: 'Bereken je echte tijdgewogen en geldgewogen rendement (XIRR) en vergelijk met de S&P 500 of MSCI World.' },
                { id: 'metrics', permKey: 'canViewPortfolioMetrics', label: 'Metrics', icon: 'ph-sliders', desc: 'Geavanceerde portefeuille-statistieken en risicokengetallen.' },
                { id: 'income', permKey: 'canViewPortfolioIncome', label: 'Income', icon: 'ph-coins', desc: 'Passief inkomen projecties op basis van je huidige portefeuille.' },
              ].filter(pt =>
                Boolean(activePro && activePro[pt.permKey]) &&
                (!catalog || catalog[pt.permKey] !== false) &&
                !canTab(pt.permKey, true)
              );

              if (lockedProSubtabs.length === 0) return null;
              return (
                <div className="pt-3 mt-2 border-t border-slate-200/70 space-y-0.5">
                  <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    Premium Deeltabs
                  </div>
                  {lockedProSubtabs.map(pt => (
                    <button
                      key={pt.id}
                      type="button"
                      onClick={() => setProInfoModal(pt)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-400 hover:text-slate-600 hover:bg-slate-100/60 transition-all text-left"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <i className={`ph-fill ${pt.icon} text-base text-slate-300`}></i>
                        <span className="truncate">{pt.label}</span>
                      </div>
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] font-extrabold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                        PRO
                      </span>
                    </button>
                  ))}
                </div>
              );
            })()}

            {/* Strategie als apart portfolio / Totaalbeeld (enkel zichtbaar als gebruiker toegang heeft tot Strategie/Doelen) */}
            {canUseAdvisor && activeTab !== 'advisor' && (
              <div className="pt-3 mt-2 border-t border-gray-200/80 space-y-0.5">
                <div className="px-3 py-1 text-[11px] font-black uppercase tracking-wider text-gray-400">
                  Portefeuille View
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedStrategyPortfolio('ALL')}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs transition-all text-left ${selectedStrategyPortfolio === 'ALL'
                    ? 'font-black text-emerald-700 bg-emerald-50/90 border border-emerald-200 shadow-2xs'
                    : 'font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100/70'
                    }`}
                >
                  <span className="truncate">🌐 Totaalbeeld</span>
                  <span className="text-[10px] font-bold text-gray-400 shrink-0 privacy-blur">
                    {isIncognito ? '•••' : `€${Math.round(strategyPortfoliosData?.totalPortfolioValueEur || 0).toLocaleString('nl-BE')}`}
                  </span>
                </button>

                {(strategyPortfoliosData?.strategyPortfolios || []).map(sp => {
                  const optId = `ENTRY_${sp.activeEntryId}`;
                  const isSel = selectedStrategyPortfolio === optId;
                  const icon = sp.strategyType === 'ETF' ? '🛡️' : sp.strategyType === 'CRYPTO' ? '🪙' : '💎';
                  return (
                    <button
                      key={optId}
                      type="button"
                      onClick={() => setSelectedStrategyPortfolio(optId)}
                      className={`w-full flex items-center justify-between gap-1.5 px-3 py-1.5 rounded-xl text-xs transition-all text-left ${isSel
                        ? 'font-black text-emerald-700 bg-emerald-50/90 border border-emerald-200 shadow-2xs'
                        : 'font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100/70'
                        }`}
                      title={`${sp.name} — Waarde: €${Number(sp.currentValueEur || 0).toFixed(2)}`}
                    >
                      <span className="truncate">{icon} {sp.name}</span>
                      <span className={`text-[10px] font-black shrink-0 privacy-blur ${isSel ? 'text-emerald-700' : 'text-gray-400'}`}>
                        {isIncognito ? '•••' : `€${Math.round(sp.currentValueEur || 0).toLocaleString('nl-BE')}`}
                      </span>
                    </button>
                  );
                })}

                {strategyPortfoliosData?.otherEtfs?.currentValueEur > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedStrategyPortfolio('OTHER_ETF')}
                    className={`w-full flex items-center justify-between gap-1.5 px-3 py-1.5 rounded-xl text-xs transition-all text-left ${selectedStrategyPortfolio === 'OTHER_ETF'
                      ? 'font-black text-emerald-700 bg-emerald-50/90 border border-emerald-200 shadow-2xs'
                      : 'font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100/70'
                      }`}
                  >
                    <span className="truncate">📦 Overige ETF&apos;s</span>
                    <span className="text-[10px] font-black text-gray-400 shrink-0 privacy-blur">
                      {isIncognito ? '•••' : `€${Math.round(strategyPortfoliosData.otherEtfs.currentValueEur).toLocaleString('nl-BE')}`}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Onderste vaste sectie: Gids + Valuta + Synchroniseer + Brokers (Altijd direct zichtbaar in viewport!) */}
          <div className="shrink-0 mt-auto pt-2 border-t border-slate-200/80 space-y-1.5 pb-1">
            {/* Algemene Belgische Belastinggids knop (exact zoals ? Hoe werkt Budget?) */}
            <button
              type="button"
              onClick={() => setShowTaxGuideModal(true)}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-bold text-emerald-700 hover:bg-emerald-50 transition-colors text-left"
            >
              <i className="ph-fill ph-question text-base text-emerald-600 shrink-0"></i>
              <span className="truncate">Hoe werken belastingen?</span>
            </button>

            {/* Valuta Keuze Desktop */}
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Valuta</span>
              <div className="inline-flex rounded-lg p-0.5 bg-gray-100 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setDisplayCurrency('EUR')}
                  className={`px-2 py-0.5 rounded-md transition-all ${displayCurrency === 'EUR' ? 'bg-white text-gray-900 shadow-2xs font-black' : 'text-gray-500'}`}
                >
                  EUR (€)
                </button>
                <button
                  type="button"
                  onClick={() => setDisplayCurrency('USD')}
                  className={`px-2 py-0.5 rounded-md transition-all ${displayCurrency === 'USD' ? 'bg-white text-gray-900 shadow-2xs font-black' : 'text-gray-500'}`}
                >
                  USD ($)
                </button>
              </div>
            </div>

            {/* Synchroniseer (enkel voor Admin of rollen met live Broker API-koppeling) */}
            {(isAdmin || Boolean(userPermissions.canUseBrokerApiSync)) ? (
              <>
                <button
                  type="button"
                  onClick={() => fetchPortfolioData()}
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                  title="Data en Synchronisatie Status vernieuwen"
                >
                  <i className={`ph-bold ph-arrows-clockwise text-base ${loading ? 'animate-spin' : ''}`}></i>
                  <span>Synchroniseer</span>
                </button>

                {/* Platform / Broker Koppelingen */}
                <button
                  type="button"
                  onClick={() => setIsBrokerSyncOpen(true)}
                  className="w-full flex items-center justify-center gap-1.5 py-1 text-[11px] text-slate-500 hover:text-emerald-700 font-semibold transition-colors"
                  title="Brokers beheren en bestanden importeren"
                >
                  <i className="ph-fill ph-plug-charging text-amber-500"></i>
                  <span>Brokers &amp; Koppelingen</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setIsBrokerSyncOpen(true)}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
                title="Importeer eToro, DEGIRO of het universele Excel-template"
              >
                <i className="ph-bold ph-upload-simple text-sm"></i>
                <span>CSV / Template Importeren</span>
              </button>
            )}

            {portfolioFreshness && (
              <div className="text-[10px] text-gray-400 text-center font-medium">
                Data: <strong className="text-gray-600">{portfolioFreshness.tradeDateFormatted}</strong>
              </div>
            )}
          </div>
        </aside>

        {/* Mobiele Deeltabs Drawer (als ☰ geklikt is) - onder de header en boven de onderste tabs */}
        {mobileDrawerOpen && (
          <div className="md:hidden fixed top-14 bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 z-40 flex">
            {/* Drawer Links */}
            <div className="w-72 max-w-[85vw] bg-white h-full shadow-2xl flex flex-col p-4 z-40 animate-slide-in overflow-y-auto min-h-0 border-r border-gray-200">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-3 shrink-0">
                <span className="font-black text-gray-900 text-base">Portfolio</span>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                  title="Sluit menu"
                >
                  <i className="ph-bold ph-x text-lg"></i>
                </button>
              </div>

              <div className="space-y-1 shrink-0">
                {TABS.map(tab => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        startTransition(() => setActiveTab(tab.id));
                        setMobileDrawerOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm transition-all text-left ${isActive
                        ? 'font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/70 shadow-2xs'
                        : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                        }`}
                    >
                      <i className={`ph-fill ${tab.icon} text-lg ${isActive ? 'text-emerald-600' : 'text-slate-400'}`}></i>
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Valuta Keuze Mobiel */}
              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between px-1 shrink-0">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Valuta</span>
                <div className="inline-flex rounded-lg p-0.5 bg-slate-100 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setDisplayCurrency('EUR')}
                    className={`px-2.5 py-1 rounded-md transition-all ${displayCurrency === 'EUR' ? 'bg-white text-slate-900 shadow-2xs font-extrabold' : 'text-slate-500'}`}
                  >
                    EUR (€)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayCurrency('USD')}
                    className={`px-2.5 py-1 rounded-md transition-all ${displayCurrency === 'USD' ? 'bg-white text-slate-900 shadow-2xs font-extrabold' : 'text-slate-500'}`}
                  >
                    USD ($)
                  </button>
                </div>
              </div>

              {/* Onderaan in mobiel menu: Belastinggids + CSV Importeren (of Synchroniseer voor Premium/Admin) */}
              <div className="pt-3 border-t border-slate-100 space-y-2 mt-2 shrink-0 pb-6">
                <button
                  type="button"
                  onClick={() => {
                    setShowTaxGuideModal(true);
                    setMobileDrawerOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70 rounded-xl transition-colors"
                >
                  <i className="ph-fill ph-question text-base text-emerald-600"></i>
                  <span>Hoe werken belastingen?</span>
                </button>
                {(isAdmin || Boolean(userPermissions.canUseBrokerApiSync)) ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        fetchPortfolioData();
                        setMobileDrawerOpen(false);
                      }}
                      disabled={loading}
                      className="w-full flex items-center justify-center gap-2 px-3 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm active:opacity-90"
                    >
                      <i className={`ph-bold ph-arrows-clockwise text-base ${loading ? 'animate-spin' : ''}`}></i>
                      <span>Synchroniseer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsBrokerSyncOpen(true);
                        setMobileDrawerOpen(false);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 py-1 text-[11px] text-slate-500 hover:text-emerald-700 font-semibold"
                    >
                      <i className="ph-fill ph-plug-charging text-amber-500"></i>
                      <span>Brokers &amp; Koppelingen</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsBrokerSyncOpen(true);
                      setMobileDrawerOpen(false);
                    }}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm active:opacity-90"
                  >
                    <i className="ph-bold ph-upload-simple text-base"></i>
                    <span>CSV / Template Importeren</span>
                  </button>
                )}
              </div>
            </div>

            {/* Rechts: Wazige achtergrond over de pagina (klik om te sluiten) */}
            <div
              className="flex-1 bg-black/40 backdrop-blur-xs cursor-pointer"
              onClick={() => setMobileDrawerOpen(false)}
            />
          </div>
        )}

        {/* Rechtse deel: Inhoud van de pagina */}
        <div className="flex-1 min-w-0 w-full space-y-5">
          {/* Sub-portfolio Indicator wanneer een specifieke strategie-portefeuille gekozen is */}
          {canUseAdvisor && selectedStrategyPortfolio !== 'ALL' && activeTab !== 'advisor' && (() => {
            const matchedSub = selectedStrategyPortfolio.startsWith('ENTRY_')
              ? (strategyPortfoliosData?.strategyPortfolios || []).find(p => `ENTRY_${p.activeEntryId}` === selectedStrategyPortfolio)
              : null;
            return (
              <div className="bg-emerald-50/90 border border-emerald-200 px-4 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 font-bold text-emerald-950">
                  <span>
                    Je bekijkt nu het aparte strategie-portfolio:{' '}
                    <strong className="font-black">
                      {matchedSub
                        ? `${matchedSub.strategyType === 'ETF' ? '🛡️' : matchedSub.strategyType === 'CRYPTO' ? '🪙' : '💎'} ${matchedSub.name} (${formatCurrency(matchedSub.currentValueEur)})`
                        : selectedStrategyPortfolio === 'OTHER_ETF'
                          ? "📦 Overige ETF's (Om te zetten naar WEBN)"
                          : selectedStrategyPortfolio}
                    </strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedStrategyPortfolio('ALL')}
                  className="px-3 py-1 bg-white hover:bg-emerald-100 text-emerald-900 font-black rounded-xl border border-emerald-300 transition-colors shrink-0"
                >
                  🌐 Terug naar Totaalbeeld
                </button>
              </div>
            );
          })()}

          {/* Actiebalk voor dividends (transactions heeft al een eigen rustige headerbalk!) */}
          {activeTab === 'dividends' && (
            <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <i className="ph-fill ph-list-dashes text-emerald-600 text-base"></i>
                <span>Transactie Beheer</span>
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(true)}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5"
                >
                  <i className="ph-bold ph-plus text-sm"></i>
                  <span>Transactie toevoegen</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsBrokerSyncOpen(true)}
                  className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5"
                >
                  <i className="ph-fill ph-file-csv text-sm text-emerald-600"></i>
                  <span>Import / Brokers</span>
                </button>
              </div>
            </div>
          )}

          {/* Mobiele paginatitel (enkel titel bovenaan; geen dubbele tab-knoppen!) */}
          {(() => {
            const activeTabObj = TABS.find(t => t.id === activeTab) || TABS[0];
            if (!activeTabObj) return null;
            return (
              <div className="md:hidden flex items-center justify-between px-1 pb-2">
                <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
                  <i className={`ph-fill ${activeTabObj.icon} text-emerald-600 text-xl`}></i>
                  <span>{activeTabObj.label}</span>
                </h1>
              </div>
            );
          })()}

          {/* --- TAB CONTENT: COMMON --- */}
          {activeTab === 'common' && !loading && rawTransactions.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 sm:p-10 max-w-3xl mx-auto my-4 text-center space-y-6">
              <EmptyPortfolioIllustration />
              <div className="space-y-2">
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                  Start binnen 30 seconden
                </h2>
                <p className="text-sm text-slate-500 max-w-xl mx-auto leading-relaxed">
                  Upload een CSV- of Excel-export (of koppel je broker-API) en zie direct je portefeuille, je tweemaandelijkse TOB, je dividenden en je Belgische meerwaardebelasting 2026.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
                  {Object.entries(BROKER_BADGE_STYLES).map(([k, b]) => (
                    <span key={k} className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${b.bg}`}>
                      {b.label}
                    </span>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left pt-2">
                <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200/70 space-y-1">
                  <div className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider">Stap 1</div>
                  <div className="text-sm font-bold text-slate-900">Importeer of koppel</div>
                  <p className="text-xs text-slate-500">Kies voor een veilige CSV-upload of automatische broker-API sync.</p>
                </div>
                <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200/70 space-y-1">
                  <div className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider">Stap 2</div>
                  <div className="text-sm font-bold text-slate-900">Zuiver grootboek</div>
                  <p className="text-xs text-slate-500">Dubbele transacties worden automatisch herkend en voorkomen.</p>
                </div>
                <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200/70 space-y-1">
                  <div className="text-xs font-extrabold text-emerald-700 uppercase tracking-wider">Stap 3</div>
                  <div className="text-sm font-bold text-slate-900">Belgische Fiscus</div>
                  <p className="text-xs text-slate-500">Direct overzicht van TOB, dividenden en FIFO meerwaarde 2026.</p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsBrokerSyncOpen(true)}
                  className="w-full sm:w-auto px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2 text-sm"
                >
                  <i className="ph-bold ph-upload-simple text-lg"></i>
                  <span>Upload je eerste broker-CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(true)}
                  className="w-full sm:w-auto px-5 py-3 bg-white hover:bg-slate-50 text-slate-700 font-bold rounded-xl border border-slate-200 transition-all flex items-center justify-center gap-2 text-sm"
                >
                  <i className="ph-bold ph-plus text-base"></i>
                  <span>Handmatig toevoegen</span>
                </button>
              </div>
            </div>
          ) : activeTab === 'common' && (
            <div className="space-y-4">
              {!isAdmin && (
                <StarterTaxStatusCard
                  rawTransactions={rawTransactions}
                  rawHoldings={rawHoldings}
                  displayCurrency={displayCurrency}
                  formatCurrency={formatCurrency}
                  isIncognito={isIncognito}
                  onOpenTaxesTab={() => startTransition(() => setActiveTab('taxes'))}
                  onOpenTaxGuide={() => setShowTaxGuideModal(true)}
                />
              )}
              <OverviewTab
              history={history}
              lineData={lineData}
              lineOptions={lineOptions}
              processedHoldings={processedHoldings}
              baseHoldingsForDate={baseHoldingsForDate}
              holdingsSort={holdingsSort}
              handleHoldingsSort={handleHoldingsSort}
              getSortIcon={getSortIcon}
              formatCurrency={formatCurrency}
              formatPercentage={formatPercentage}
              isIncognito={isIncognito}
              chartView={chartView}
              showTransOnChart={showTransOnChart}
              setShowTransOnChart={setShowTransOnChart}
              holdingsSearch={holdingsSearch}
              setHoldingsSearch={setHoldingsSearch}
              loading={loading}
              canUseAdvancedOverview={isAdmin || Boolean(userPermissions.canUsePortfolioTimeline)}
              canViewAnalysis={isAdmin || Boolean(userPermissions.canViewAnalysis)}
              historyTimelineData={historyTimelineData}
              timelineSliderIdx={effectiveSliderIdx}
              setTimelineSliderIdx={setTimelineSliderIdx}
              activeTimeMachinePoint={activeTimeMachinePoint}
              isViewingHistoricalDate={isViewingHistoricalDate}
              selectedBrokerFilter={selectedBrokerFilter}
              setSelectedBrokerFilter={setSelectedBrokerFilter}
              selectedTypes={selectedTypes}
              setSelectedTypes={setSelectedTypes}
              brokerCash={brokerCash}
              totalCashDisplay={totalCashDisplay}
              otherCashSum={otherCashSum}
              availableBalanceData={availableBalanceData}
              brokerTotals={brokerTotals}
              setIsBrokerSyncOpen={setIsBrokerSyncOpen}
              strategyPortfoliosData={strategyPortfoliosData}
              onRefreshStrategyPortfolios={fetchPortfolioData}
            />
            </div>
          )}

          {/* --- TAB CONTENT: DIVERSIFICATION --- */}
          {activeTab === 'diversification' && (
            <DiversificationTab
              filteredHoldings={filteredHoldings}
              baseHoldingsForDate={baseHoldingsForDate}
              donutData={donutData}
              donutOptions={donutOptions}
              isIncognito={isIncognito}
              formatCurrency={formatCurrency}
              loading={loading}
              historyTimelineData={historyTimelineData}
              timelineSliderIdx={effectiveSliderIdx}
              setTimelineSliderIdx={setTimelineSliderIdx}
              activeTimeMachinePoint={activeTimeMachinePoint}
              isViewingHistoricalDate={isViewingHistoricalDate}
              selectedBrokerFilter={selectedBrokerFilter}
              setSelectedBrokerFilter={setSelectedBrokerFilter}
              selectedTypes={selectedTypes}
              setSelectedTypes={setSelectedTypes}
              brokerTotals={brokerTotals}
            />
          )}

          {/* --- TAB CONTENT: TRANSACTIONS --- */}
          {activeTab === 'transactions' && (
            <TransactionsTab
              transTypeFilter={transTypeFilter}
              setTransTypeFilter={setTransTypeFilter}
              transPlatformFilter={transPlatformFilter}
              setTransPlatformFilter={setTransPlatformFilter}
              availablePlatforms={availablePlatforms}
              transSearch={transSearch}
              setTransSearch={setTransSearch}
              transSort={transSort}
              handleTransSort={handleTransSort}
              getSortIcon={getSortIcon}
              currentTransactions={currentTransactions}
              processedTransactions={processedTransactions}
              transCurrentPage={transCurrentPage}
              setTransCurrentPage={setTransCurrentPage}
              totalTransPages={totalTransPages}
              transPerPage={transPerPage}
              potentialDuplicates={potentialDuplicates}
              handleDismissDuplicate={handleDismissDuplicate}
              setTransactionToDelete={setTransactionToDelete}
              setTransactionToEdit={setTransactionToEdit}
              setIsEditModalOpen={setIsEditModalOpen}
              isIncognito={isIncognito}
              formatCurrency={formatCurrency}
              displayCurrency={displayCurrency}
              isDemo={isDemo}
              loading={loading}
              onOpenBrokerSync={() => setIsBrokerSyncOpen(true)}
              onOpenAddModal={() => setIsAddModalOpen(true)}
            />
          )}

          {/* --- TAB CONTENT: GROWTH --- */}
          {activeTab === 'growth' && (
            <GrowthTab
              history={history}
              categoryHistories={categoryHistories}
              availableAssetTypes={availableAssetTypes}
              selectedBenchmark={selectedBenchmark}
              setSelectedBenchmark={setSelectedBenchmark}
              benchmarkHistory={benchmarkHistory}
              selectedTypes={selectedTypes}
              setSelectedTypes={setSelectedTypes}
              toggleType={toggleType}
              displayCurrency={displayCurrency}
              setDisplayCurrency={setDisplayCurrency}
              filteredHistVal={filteredHistVal}
              filteredHistPerf={filteredHistPerf}
              growthChart1Data={growthChart1Data}
              growthChart1Options={growthChart1Options}
              growthShowCostBasis={growthShowCostBasis}
              setGrowthShowCostBasis={setGrowthShowCostBasis}
              growthShowTrades={growthShowTrades}
              setGrowthShowTrades={setGrowthShowTrades}
              valPeriod={valPeriod}
              setValPeriod={setValPeriod}
              valStart={valStart}
              setValStart={setValStart}
              valEnd={valEnd}
              setValEnd={setValEnd}
              perfPeriod={perfPeriod}
              setPerfPeriod={setPerfPeriod}
              perfStart={perfStart}
              setPerfStart={setPerfStart}
              perfEnd={perfEnd}
              setPerfEnd={setPerfEnd}
              growthPerfType={growthPerfType}
              setGrowthPerfType={setGrowthPerfType}
              growthPerfCalcFor={growthPerfCalcFor}
              setGrowthPerfCalcFor={setGrowthPerfCalcFor}
              growthPerfGroupBySource={growthPerfGroupBySource}
              setGrowthPerfGroupBySource={setGrowthPerfGroupBySource}
              growthChart2Data={growthChart2Data}
              growthChart2Options={growthChart2Options}
              dynamicsPeriod={dynamicsPeriod}
              setDynamicsPeriod={setDynamicsPeriod}
              dynamicsDisplay={dynamicsDisplay}
              setDynamicsDisplay={setDynamicsDisplay}
              dynamicsData={dynamicsData}
              dynamicsLoading={dynamicsLoading}
              dynamicsView={dynamicsView}
              setDynamicsView={setDynamicsView}
              dynamicsChartData={dynamicsChartData}
              dynamicsChartOptions={dynamicsChartOptions}
              dynPeriod={dynPeriod}
              setDynPeriod={setDynPeriod}
              dynStart={dynStart}
              setDynStart={setDynStart}
              dynEnd={dynEnd}
              setDynEnd={setDynEnd}
              renderTimeframeSelector={renderTimeframeSelector}
              formatCurrency={formatCurrency}
              isIncognito={isIncognito}
              processedHoldings={processedHoldings}
              rawTransactions={rawTransactions}
              handleHoldingsSort={handleHoldingsSort}
              getSortIcon={getSortIcon}
              holdingsSort={holdingsSort}
              formatPercentage={formatPercentage}
              loading={loading}
              historyTimelineData={historyTimelineData}
              timelineSliderIdx={effectiveSliderIdx}
              setTimelineSliderIdx={setTimelineSliderIdx}
              activeTimeMachinePoint={activeTimeMachinePoint}
              isViewingHistoricalDate={isViewingHistoricalDate}
              selectedBrokerFilter={selectedBrokerFilter}
              setSelectedBrokerFilter={setSelectedBrokerFilter}
              brokerTotals={brokerTotals}
              onRecalculateHistory={handleRecalculateHistory}
              onCheckAndRepairPrices={handleCheckAndRepairPrices}
              onUpdateExchangeRates={handleUpdateExchangeRates}
              isRecalculating={isRecalculating}
              recalcProgress={recalcProgress}
              isRepairing={isRepairing}
              repairProgress={repairProgress}
            />
          )}

          {/* --- TAB CONTENT: DIVIDENDS --- */}
          {activeTab === 'dividends' && (
            <DividendsTab
              divTimeframe={divTimeframe}
              setDivTimeframe={setDivTimeframe}
              divStart={divStart}
              setDivStart={setDivStart}
              divEnd={divEnd}
              setDivEnd={setDivEnd}
              divGrouping={divGrouping}
              setDivGrouping={setDivGrouping}
              filteredDivs={filteredDivs}
              divChartData={divChartData}
              divChartOptions={divChartOptions}
              divByAssetData={divByAssetData}
              totalDivsPeriod={totalDivsPeriod}
              renderTimeframeSelector={renderTimeframeSelector}
              formatCurrency={formatCurrency}
              isIncognito={isIncognito}
              loading={loading}
              processedHoldings={processedHoldings}
              displayCurrency={displayCurrency}
              historyTimelineData={historyTimelineData}
              timelineSliderIdx={effectiveSliderIdx}
              setTimelineSliderIdx={setTimelineSliderIdx}
              activeTimeMachinePoint={activeTimeMachinePoint}
              isViewingHistoricalDate={isViewingHistoricalDate}
              selectedBrokerFilter={selectedBrokerFilter}
              setSelectedBrokerFilter={setSelectedBrokerFilter}
              selectedTypes={selectedTypes}
              setSelectedTypes={setSelectedTypes}
              brokerTotals={brokerTotals}
              rawTransactions={rawTransactions}
              totalCashDisplay={totalCashDisplay}
            />
          )}

          {/* --- TAB CONTENT: UNDER CONSTRUCTION (Metrics, Income) --- */}
          {['metrics', 'income'].includes(activeTab) && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-16 flex flex-col items-center justify-center text-center">
              <i className={`ph-fill ${TABS.find(t => t.id === activeTab)?.icon} text-6xl text-gray-200 mb-4`}></i>
              <h3 className="text-2xl font-bold text-gray-800 mb-2">In Ontwikkeling</h3>
              <p className="text-gray-500 max-w-md">De functionaliteit voor '{TABS.find(t => t.id === activeTab)?.label}' wordt momenteel gebouwd. Kijk binnenkort nog eens!</p>
            </div>
          )}

          {activeTab === 'advisor' && canUseAdvisor && (
            <StrategyAdvisorTab />
          )}

          {activeTab === 'taxes' && (
            <TaxesTab
              transactions={rawTransactions}
              rawHoldings={rawHoldings}
              displayCurrency={displayCurrency}
              onUpdate={fetchPortfolioData}
              canExportTaxReports={isAdmin || userPermissions.canExportTaxReports !== false}
            />
          )}
        </div>
      </div>

      <Suspense fallback={<ModalLoadingFallback />}>
        {/* Modal Overlay voor Add Transaction */}
        {isAddModalOpen && (
          <div className="fixed inset-0 bg-gray-900 bg-opacity-60 overflow-y-auto h-full w-full z-[9999] flex items-center justify-center p-4">
            <div className="bg-white p-6 rounded-xl shadow-2xl w-full max-w-2xl">
              <h3 className="text-2xl font-bold mb-2 text-gray-800">Nieuwe Transactie</h3>
              <TransactionForm
                onSuccess={(txDate) => { setIsAddModalOpen(false); fetchPortfolioData(); handleRecalculateHistory(true, txDate); }}
                onCancel={() => setIsAddModalOpen(false)}
              />
            </div>
          </div>
        )}

        {/* Modal Overlay voor Edit Transaction */}
        {isEditModalOpen && transactionToEdit && (
          <div className="fixed inset-0 bg-gray-900 bg-opacity-60 overflow-y-auto h-full w-full z-[9999] flex items-center justify-center p-4">
            <div className="bg-white p-6 rounded-xl shadow-2xl w-full max-w-2xl">
              <h3 className="text-2xl font-bold mb-2 text-gray-800">Transactie Bewerken</h3>
              <TransactionForm
                transactionToEdit={transactionToEdit}
                onSuccess={(txDate) => {
                  setIsEditModalOpen(false);
                  const earliestDate = new Date(Math.min(new Date(txDate), new Date(transactionToEdit.purchase_time))).toISOString().split('T')[0];
                  setTransactionToEdit(null);
                  fetchPortfolioData();
                  handleRecalculateHistory(true, earliestDate);
                }}
                onCancel={() => { setIsEditModalOpen(false); setTransactionToEdit(null); }}
              />
            </div>
          </div>
        )}

        {/* Broker Synchronisatie & Import Modal (De Belegger stijl) */}
        <BrokerSyncModal
          isOpen={isBrokerSyncOpen}
          onClose={() => setIsBrokerSyncOpen(false)}
          onImportSuccess={() => {
            fetchPortfolioData();
            handleRecalculateHistory(true, '1970-01-01');
          }}
          allExistingTransactions={rawTransactions}
        />
      </Suspense>

      {/* Voortgang & Logboek Modal voor Herberekenen Historie / Prijsdata Reparatie */}
      {showLogModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[9999] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 w-full max-w-xl overflow-hidden flex flex-col max-h-[82vh]">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <span className="p-2 rounded-xl bg-blue-100 text-blue-700 text-sm font-black">🔄</span>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-gray-900">{logModalTitle || 'Voortgang Herberekening'}</h3>
                  <p className="text-[11px] text-gray-500">
                    {(isRecalculating || isRepairing) ? 'Bezig met verwerken...' : 'Verwerking voltooid'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                disabled={isRecalculating || isRepairing}
                className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 text-xs font-bold disabled:opacity-40"
              >
                ✕ Sluiten
              </button>
            </div>

            {(isRecalculating || isRepairing) && (
              <div className="px-5 pt-3.5 pb-2 bg-blue-50/40 border-b border-blue-100">
                <div className="flex items-center justify-between text-xs font-extrabold text-blue-900 mb-1">
                  <span>Voortgang</span>
                  <span>{isRecalculating ? recalcProgress : repairProgress}%</span>
                </div>
                <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full transition-all duration-200"
                    style={{ width: `${Math.max(5, Number(isRecalculating ? recalcProgress : repairProgress) || 5)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="p-4 overflow-y-auto flex-1 space-y-1.5 font-mono text-xs bg-slate-950 text-slate-200 min-h-[200px]">
              {logMessages.filter(m => m.type !== 'debug').map((msg, idx) => (
                <div
                  key={idx}
                  className={`py-0.5 ${msg.type === 'error'
                    ? 'text-rose-400 font-bold'
                    : msg.type === 'warn'
                      ? 'text-amber-300'
                      : msg.type === 'complete'
                        ? 'text-emerald-400 font-bold'
                        : 'text-slate-300'
                    }`}
                >
                  {msg.message}
                </div>
              ))}
              {logMessages.length === 0 && (
                <div className="text-slate-400 italic">Verbinding maken met server...</div>
              )}
            </div>

            <div className="p-3.5 border-t border-gray-100 bg-white flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                disabled={isRecalculating || isRepairing}
                className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black disabled:opacity-40"
              >
                {(isRecalculating || isRepairing) ? 'Even geduld...' : 'Klaar & Sluiten'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Uitleg-popup voor Premium deeltab */}
      {proInfoModal && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4" onClick={() => setProInfoModal(null)}>
          <div className="bg-white rounded-3xl max-w-md w-full p-6 border border-slate-200 shadow-2xl space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-xl">
                  <i className={`ph-fill ${proInfoModal.icon}`}></i>
                </div>
                <div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">
                    🔒 PREMIUM DEELTAB
                  </span>
                  <h3 className="text-lg font-extrabold text-slate-900 mt-1">{proInfoModal.label}</h3>
                </div>
              </div>
              <button type="button" onClick={() => setProInfoModal(null)} className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100">
                <i className="ph-bold ph-x text-base"></i>
              </button>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{proInfoModal.desc}</p>
            <div className="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200 text-xs text-emerald-900">
              In de <strong>Gratis versie</strong> werken Overzicht, Transacties (CSV/handmatig) en je volledige Belgische Fiscus &amp; TOB al 100% zelfstandig.
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setProInfoModal(null)}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm"
              >
                Begrepen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Proactieve eenmalige CAP-melding bij buitenlandse broker */}
      <CapReminderModal
        isOpen={showCapReminderModal}
        brokers={capReminderBrokers}
        onMarkDeclared={(brokersList) => {
          const current = readCapDeclaredBrokers();
          brokersList.forEach((b) => {
            current[String(b).trim().toLowerCase()] = true;
          });
          saveCapDeclaredBrokers(current);
          setShowCapReminderModal(false);
        }}
        onRemindLater={() => {
          sessionStorage.setItem('cap_reminder_snoozed', 'true');
          setShowCapReminderModal(false);
        }}
      />

      {/* Algemene Belgische Belastinggids Popup (zoals ? Hoe werkt Budget?) */}
      <TaxGuideModal
        isOpen={showTaxGuideModal}
        onClose={() => setShowTaxGuideModal(false)}
      />
    </div>
  );
};

export default PortfolioManager;