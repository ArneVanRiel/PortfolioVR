import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Line, Doughnut, Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
} from 'chart.js';
import http from '../../http-common';
import toast from 'react-hot-toast';
import { useIncognito } from '../../hooks/useIncognito';
import DataStatusIndicator from '../../components/ui/DataStatusIndicator';
import BudgetAccountsTab from './BudgetAccountsTab';
import BudgetOnboardingWizard from './BudgetOnboardingWizard';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, ArcElement, Title, Tooltip, Legend, Filler);

const MONTH_NAMES_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MONTH_NAMES_FULL = ['Januari', 'Februari', 'Maart', 'April', 'Mei', 'Juni', 'Juli', 'Augustus', 'September', 'Oktober', 'November', 'December'];

const PURPOSE_META = {
  DAILY_EXPENSES: { label: 'Zichtrekening', color: '#F59E0B', badge: 'bg-amber-50 text-amber-900 border-amber-200' },
  EMERGENCY_BUFFER: { label: 'Spaarrekening', color: '#10B981', badge: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  SAVINGS_GOAL: { label: 'Spaarrekening', color: '#10B981', badge: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  INVESTING: { label: 'Beleggingsplatform', color: '#2563EB', badge: 'bg-blue-50 text-blue-800 border-blue-200' },
  CASH: { label: 'Cash (Contant)', color: '#8B5CF6', badge: 'bg-purple-50 text-purple-800 border-purple-200' },
  OTHER: { label: 'Anders', color: '#64748B', badge: 'bg-slate-100 text-slate-700 border-slate-200' }
};

const PALETTE = ['#2563EB', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#06B6D4', '#F97316', '#6366F1'];

const FREQUENCY_LABELS = {
  MONTHLY: 'Maandelijks',
  QUARTERLY: 'Per kwartaal (4×/jr)',
  SEMI_ANNUAL: 'Halfjaarlijks (2×/jr)',
  ANNUAL: 'Jaarlijks (1×/jr)'
};

const formatEur = (val) => {
  const num = Number(val || 0);
  return new Intl.NumberFormat('nl-BE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(num);
};

function doesItemOccurOnDate(item, dateObj) {
  const daysInMonth = new Date(dateObj.getFullYear(), dateObj.getMonth() + 1, 0).getDate();
  const targetDay = Math.min(Number(item.day_of_month || 1), daysInMonth);
  if (dateObj.getDate() !== targetDay) return false;

  const freq = item.frequency || 'MONTHLY';
  if (freq === 'MONTHLY') return true;

  const month1To12 = dateObj.getMonth() + 1;
  const bMonth = Number(item.billing_month || 1);
  const diff = ((month1To12 - bMonth) % 12 + 12) % 12;

  if (freq === 'QUARTERLY') return diff % 3 === 0;
  if (freq === 'SEMI_ANNUAL') return diff % 6 === 0;
  if (freq === 'ANNUAL') return diff === 0;
  return true;
}

// Bepaal of een item voor een specifieke rekening inkomend (+1) of uitgaand (-1) is
function getSignedEffectForAccount(item, accountId) {
  const amt = Math.abs(Number(item.amount || 0));
  if (item.item_type === 'TRANSFER') {
    if (Number(item.target_account_id) === Number(accountId)) return +amt;
    if (Number(item.account_id) === Number(accountId)) return -amt;
    return 0;
  }
  if (Number(item.account_id) !== Number(accountId)) return 0;
  return item.item_type === 'INCOME' ? +amt : -amt;
}

function getMonthlyReserveForItem(item, accountId) {
  if (!item.is_active) return 0;
  const signed = getSignedEffectForAccount(item, accountId);
  if (signed >= 0) return 0;
  const amt = Math.abs(signed);
  if (item.frequency === 'QUARTERLY') return amt / 3;
  if (item.frequency === 'SEMI_ANNUAL') return amt / 6;
  if (item.frequency === 'ANNUAL') return amt / 12;
  return 0;
}

// Controleer welke vaste posten vervallen zijn sinds de laatste saldocontrole van een rekening
function getDueItemsSinceLastUpdate(account, accItems, todayObj) {
  const activeItems = (accItems || []).filter(it => it.is_active && getSignedEffectForAccount(it, account.account_id) !== 0);
  if (activeItems.length === 0 || !account.balance_updated_at) return [];

  const lastUpd = new Date(account.balance_updated_at);
  if (isNaN(lastUpd.getTime())) return [];

  const startDay = new Date(lastUpd.getFullYear(), lastUpd.getMonth(), lastUpd.getDate() + 1);
  const endDay = new Date(todayObj.getFullYear(), todayObj.getMonth(), todayObj.getDate());
  if (startDay > endDay) return [];

  const maxLookback = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - 31);
  const iterStart = startDay < maxLookback ? maxLookback : startDay;

  const due = [];
  for (let d = new Date(iterStart); d <= endDay; d.setDate(d.getDate() + 1)) {
    activeItems.forEach(it => {
      if (doesItemOccurOnDate(it, d)) {
        due.push({
          description: it.description,
          dateLabel: `${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]}`,
          signed: getSignedEffectForAccount(it, account.account_id)
        });
      }
    });
  }
  return due;
}

function compute62DayHorizonForAccount({ accountId, startDateObj, currentBalance, safetyBuffer, items }) {
  const startBal = Number(currentBalance || 0);
  const buf = Math.max(0, Number(safetyBuffer || 0));
  const activeItems = (items || []).filter(it => it.is_active && getSignedEffectForAccount(it, accountId) !== 0);

  let monthlyIncomeAvg = 0;
  let monthlyExpenseAvg = 0;
  let nonMonthlyReservePerMonth = 0;

  activeItems.forEach(it => {
    const signed = getSignedEffectForAccount(it, accountId);
    const divisor = it.frequency === 'QUARTERLY' ? 3 : it.frequency === 'SEMI_ANNUAL' ? 6 : it.frequency === 'ANNUAL' ? 12 : 1;
    if (signed > 0) {
      monthlyIncomeAvg += signed / divisor;
    } else {
      monthlyExpenseAvg += Math.abs(signed) / divisor;
      if (divisor > 1) nonMonthlyReservePerMonth += Math.abs(signed) / divisor;
    }
  });

  // 62 dagen horizon voor minRequired als er terugkerende inkomsten zijn, en 31 dagen zonder inkomsten.
  // We genereren altijd 62 dagen prognose zodat de gebruiker in de grafiek kan schakelen tussen 31d en 62d.
  const HORIZON = monthlyIncomeAvg > 0 ? 62 : 31;
  const MAX_SIM_DAYS = 62;
  const rows = [];
  const upcomingEvents = [];

  for (let t = 0; t <= MAX_SIM_DAYS; t++) {
    const d = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate() + t);
    const matching = t === 0 ? [] : activeItems.filter(it => doesItemOccurOnDate(it, d));

    let expenses = 0;
    let income = 0;
    let transferIn = 0;
    let transferOut = 0;
    const labels = [];
    const dateLabel = `${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]}`;

    matching.forEach(it => {
      const signed = getSignedEffectForAccount(it, accountId);
      if (it.item_type === 'TRANSFER') {
        if (signed > 0) transferIn += signed;
        else transferOut += signed;
      } else {
        if (signed > 0) income += signed;
        else expenses += signed;
      }

      const freqTag = it.frequency !== 'MONTHLY' ? ` [${FREQUENCY_LABELS[it.frequency]?.split(' ')[0]}]` : '';
      if (it.item_type === 'TRANSFER') {
        const dirLabel = signed > 0
          ? `↙ Van ${it.source_account_name || 'andere rekening'}`
          : `↗ Naar ${it.target_account_name || 'andere rekening'}`;
        labels.push(`${dirLabel} (${it.description})${freqTag}`);
      } else {
        labels.push(`${it.description}${freqTag}`);
      }

      if (t >= 1 && t <= 30) {
        upcomingEvents.push({
          t,
          item_id: it.item_id,
          dayOfMonth: d.getDate(),
          dateLabel,
          description: it.description,
          signed,
          item_type: it.item_type,
          source_account_name: it.source_account_name,
          target_account_name: it.target_account_name,
          frequency: it.frequency
        });
      }
    });

    const netFlow = +(income + expenses + transferIn + transferOut).toFixed(2);
    const expectedBalance = t === 0
      ? +startBal.toFixed(2)
      : +(rows[t - 1].expectedBalance + netFlow).toFixed(2);

    rows.push({
      t,
      dateObj: d,
      dateLabel,
      dayOfMonth: d.getDate(),
      periodLabel: t === 0 ? 'Vandaag (startpunt)' : labels.join(', '),
      matchingItems: matching.map(it => ({
        description: it.description,
        signed: getSignedEffectForAccount(it, accountId),
        item_type: it.item_type
      })),
      expenses: +expenses.toFixed(2),
      income: +income.toFixed(2),
      transferIn: +transferIn.toFixed(2),
      transferOut: +transferOut.toFixed(2),
      netFlow,
      expectedBalance,
      minRequired: buf,
      safeToSpend: 0,
      status: 'Veilig'
    });
  }

  for (let t = MAX_SIM_DAYS; t > HORIZON; t--) {
    rows[t].minRequired = +buf.toFixed(2);
  }
  rows[HORIZON].minRequired = +buf.toFixed(2);
  for (let t = HORIZON - 1; t >= 0; t--) {
    rows[t].minRequired = +Math.max(buf, rows[t + 1].minRequired - rows[t + 1].netFlow).toFixed(2);
  }

  for (let t = 0; t <= MAX_SIM_DAYS; t++) {
    rows[t].safeToSpend = +(rows[t].expectedBalance - rows[t].minRequired).toFixed(2);
    if (rows[t].expectedBalance < buf) {
      rows[t].status = 'Onder buffer!';
    } else if (rows[t].safeToSpend < 0) {
      rows[t].status = 'Tekort voor volgende loon';
    } else {
      rows[t].status = 'Veilig';
    }
  }

  const visibleRows = rows.slice(0, 32);
  const todayRow = visibleRows[0];
  let lowestRow = visibleRows[0];
  visibleRows.forEach(r => {
    if (r.expectedBalance < lowestRow.expectedBalance) lowestRow = r;
  });
  let lowestRow62 = rows[0];
  rows.forEach(r => {
    if (r.expectedBalance < lowestRow62.expectedBalance) lowestRow62 = r;
  });

  return {
    allRows: rows,
    visibleRows,
    upcomingEvents,
    todayRow,
    lowestRow,
    lowestRow62,
    monthlyIncomeAvg: +monthlyIncomeAvg.toFixed(2),
    monthlyExpenseAvg: +monthlyExpenseAvg.toFixed(2),
    monthlyNetCashflow: +(monthlyIncomeAvg - monthlyExpenseAvg).toFixed(2),
    nonMonthlyReservePerMonth: +nonMonthlyReservePerMonth.toFixed(2)
  };
}

function InfoTooltip({ text }) {
  return (
    <span className="relative inline-flex items-center group ml-1 align-middle" onClick={(e) => e.stopPropagation()}>
      <span
        tabIndex={0}
        className="w-3.5 h-3.5 rounded-full bg-gray-200/90 text-gray-600 group-hover:bg-blue-600 group-hover:text-white inline-flex items-center justify-center text-[9px] font-black cursor-help transition-colors select-none"
        aria-label={text}
      >
        ?
      </span>
      <span className="pointer-events-none opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible transition-all duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-60 p-2.5 rounded-xl bg-slate-900 text-white text-[11px] font-medium normal-case tracking-normal leading-snug shadow-xl z-40 text-left">
        {text}
      </span>
    </span>
  );
}

const CashflowBudgetPage = () => {
  const isIncognito = useIncognito();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState(() => {
    const t = searchParams.get('tab');
    return ['overview', 'cashflow', 'accounts'].includes(t) ? t : 'overview';
  });

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && ['overview', 'cashflow', 'accounts'].includes(t) && t !== activeTab) {
      setActiveTab(t);
    }
  }, [searchParams, activeTab]);

  const handleSelectTab = (tabId) => {
    setActiveTab(tabId);
    setSearchParams(tabId === 'overview' ? {} : { tab: tabId }, { replace: true });
  };
  const [overviewGroupBy, setOverviewGroupBy] = useState('account');

  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [items, setItems] = useState([]);
  const [pendingInvitations, setPendingInvitations] = useState([]);
  const [expandedAccountId, setExpandedAccountId] = useState(null);

  // Per-rekening live invoer
  const [simDateStr, setSimDateStr] = useState(() => new Date().toISOString().split('T')[0]);
  const [balanceDraft, setBalanceDraft] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Detail subtab binnen opengeklikte rekening ('chart' | 'pattern' | 'forecast' | 'sharing')
  const [detailSubTab, setDetailSubTab] = useState('chart');

  // Mobiele zijmenu drawer (zoals op Portfolio via ☰ in header) + Popups voor Saldo, Post & Vergelijken
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [showBalanceModal, setShowBalanceModal] = useState(false);
  const [showAddItemModal, setShowAddItemModal] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [chartHorizonDays, setChartHorizonDays] = useState(31);
  const [overviewFlowFilter, setOverviewFlowFilter] = useState('ALL');

  useEffect(() => {
    const handleToggleDrawer = () => setMobileDrawerOpen(prev => !prev);
    window.addEventListener('togglePortfolioDrawer', handleToggleDrawer);
    return () => window.removeEventListener('togglePortfolioDrawer', handleToggleDrawer);
  }, []);

  // Nieuw item / overschrijving formulier
  const [newDay, setNewDay] = useState('1');
  const [newType, setNewType] = useState('EXPENSE'); // 'EXPENSE' | 'INCOME' | 'TRANSFER'
  const [newTargetAccountId, setNewTargetAccountId] = useState('');
  const [newFreq, setNewFreq] = useState('MONTHLY');
  const [newBillingMonth, setNewBillingMonth] = useState(() => String(new Date().getMonth() + 1));
  const [newDesc, setNewDesc] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [addingItem, setAddingItem] = useState(false);

  // Inline bewerken
  const [editingItemId, setEditingItemId] = useState(null);
  const [editDraft, setEditDraft] = useState({});

  // Partner uitnodigen op bestaande rekening
  const [invitePartnerInput, setInvitePartnerInput] = useState('');
  const [invitingPartner, setInvitingPartner] = useState(false);

  const currentUserId = localStorage.getItem('userID') || '0';
  const effectiveRole = localStorage.getItem('admin_preview_role') || localStorage.getItem('role') || 'starter';
  const isBudgetOnlyUser = effectiveRole === 'budget_only';
  const visibleStorageKey = `budget_visible_accounts_v1_${currentUserId}`;
  const onboardingStorageKey = `budget_onboarding_dismissed_v1_${currentUserId}`;

  // UX: Vastgepinde / zichtbare hoofdrekeningen (per gebruiker opgeslagen!)
  const [customVisibleIds, setCustomVisibleIds] = useState(() => {
    try {
      const raw = localStorage.getItem(visibleStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(Number) : null;
    } catch {
      return null;
    }
  });
  const [onboardingDismissed, setOnboardingDismissed] = useState(() => {
    try {
      return localStorage.getItem(onboardingStorageKey) === '1';
    } catch {
      return false;
    }
  });
  const [showGuideManually, setShowGuideManually] = useState(false);

  const fetchCashflowData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await http.get('/cashflow');
      if (res.data) {
        const accs = res.data.accounts || [];
        setAccounts(accs);
        setItems(res.data.items || []);
        setPendingInvitations(res.data.pendingInvitations || []);
        setExpandedAccountId(prev => {
          if (prev && accs.some(a => a.account_id === prev)) return prev;
          return res.data.linkedAccount?.account_id || accs[0]?.account_id || null;
        });
      }
    } catch (err) {
      console.error('Fout bij laden budget/cashflow:', err);
      toast.error('Kon budget & cashflow data niet laden.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCashflowData();
  }, [fetchCashflowData]);

  useEffect(() => {
    if (!expandedAccountId) return;
    const acc = accounts.find(a => a.account_id === expandedAccountId);
    if (acc) {
      setBalanceDraft(String(acc.amount ?? 0));
      const otherAcc = accounts.find(a => a.account_id !== expandedAccountId);
      setNewTargetAccountId(otherAcc ? String(otherAcc.account_id) : '');
    }
  }, [expandedAccountId, accounts]);

  const startDateObj = useMemo(() => {
    const parsed = new Date(simDateStr);
    return isNaN(parsed.getTime()) ? new Date() : parsed;
  }, [simDateStr]);

  const accountModels = useMemo(() => {
    return accounts.map(acc => {
      const isExpanded = acc.account_id === expandedAccountId;
      // Inclusief uitgaande ÉN inkomende overschrijvingen op deze rekening!
      const accItems = items.filter(it =>
        Number(it.account_id) === acc.account_id ||
        (it.item_type === 'TRANSFER' && Number(it.target_account_id) === acc.account_id)
      );
      const effBalance = isExpanded && balanceDraft !== '' ? parseFloat(balanceDraft) || 0 : acc.amount;
      const effBuffer = acc.safety_buffer;
      const model = compute62DayHorizonForAccount({
        accountId: acc.account_id,
        startDateObj,
        currentBalance: effBalance,
        safetyBuffer: effBuffer,
        items: accItems
      });
      const dueSinceUpdate = getDueItemsSinceLastUpdate(acc, accItems, new Date());
      return {
        account: acc,
        items: accItems,
        effBalance,
        effBuffer,
        model,
        dueSinceUpdate
      };
    });
  }, [accounts, items, expandedAccountId, balanceDraft, startDateObj]);

  const selectedAccountModel = useMemo(
    () => accountModels.find(m => m.account.account_id === expandedAccountId) || accountModels[0] || null,
    [accountModels, expandedAccountId]
  );

  const accountsNeedingBalanceCheck = useMemo(
    () => accountModels.filter(m => m.dueSinceUpdate && m.dueSinceUpdate.length > 0),
    [accountModels]
  );

  // Splits rekeningen in "Hoofdrekeningen (altijd zichtbaar)" en "Overige rekeningen (dichtgeklapt)"
  const isAccountPinned = useCallback((m) => {
    if (customVisibleIds !== null) {
      return customVisibleIds.includes(m.account.account_id);
    }
    return (
      m.items.length > 0 ||
      m.account.purpose === 'DAILY_EXPENSES' ||
      m.account.purpose === 'EMERGENCY_BUFFER' ||
      m.account.is_shared
    );
  }, [customVisibleIds]);

  const { pinnedModels, otherModels } = useMemo(() => {
    const pinned = [];
    const other = [];
    accountModels.forEach(m => {
      if (isAccountPinned(m)) pinned.push(m);
      else other.push(m);
    });
    // Als gebruiker alles uitvinkt of smart default leeg is, toon toch alles
    if (pinned.length === 0 && other.length > 0 && customVisibleIds === null) {
      return { pinnedModels: other, otherModels: [] };
    }
    return { pinnedModels: pinned, otherModels: other };
  }, [accountModels, isAccountPinned, customVisibleIds]);

  const toggleAccountPinned = (accountId) => {
    const currentIds = customVisibleIds !== null
      ? customVisibleIds
      : pinnedModels.map(m => m.account.account_id);
    const exists = currentIds.includes(accountId);
    const nextIds = exists
      ? currentIds.filter(id => id !== accountId)
      : [...currentIds, accountId];
    setCustomVisibleIds(nextIds);
    try {
      localStorage.setItem(visibleStorageKey, JSON.stringify(nextIds));
    } catch {
      // negeer storage errors
    }
  };

  const dismissOnboarding = () => {
    setOnboardingDismissed(true);
    setShowGuideManually(false);
    try {
      localStorage.setItem(onboardingStorageKey, '1');
    } catch {
      // negeer
    }
  };

  const showOnboardingCard = showGuideManually || (!onboardingDismissed && (accounts.length === 0 || items.length === 0));

  const overviewStats = useMemo(() => {
    const totalCash = +(accountModels.reduce((s, m) => s + Number(m.effBalance || 0), 0)).toFixed(2);
    const totalBuffers = +(accountModels.reduce((s, m) => s + Number(m.effBuffer || 0), 0)).toFixed(2);
    const totalMinRequiredAll = +(accountModels.reduce((s, m) => s + Number(m.model.todayRow?.minRequired || 0), 0)).toFixed(2);
    const totalMonthlyReserve = +(accountModels.reduce((s, m) => s + Number(m.model.nonMonthlyReservePerMonth || 0), 0)).toFixed(2);

    // Nieuwe rekenregel 1: Vrij besteedbaar over ALLE rekeningen = SUM(saldo) - SUM(nuMinNodig)
    const totalFreeToSpend = +(totalCash - totalMinRequiredAll).toFixed(2);

    // Nieuwe rekenregel 2: Belegbaar overschot = SUM(belegbaar.saldo) - SUM(belegbaar.nuMinNodig)
    const investableModels = accountModels.filter(m => Boolean(m.account.include_in_investable));
    const investableSaldoSum = investableModels.reduce((s, m) => s + Number(m.effBalance || 0), 0);
    const investableMinReqSum = investableModels.reduce((s, m) => s + Number(m.model.todayRow?.minRequired || 0), 0);
    const investableOverschotRaw = +(investableSaldoSum - investableMinReqSum).toFixed(2);
    const investableOverschot = Math.max(0, investableOverschotRaw);
    const investableShortfall = Math.max(0, +(-investableOverschotRaw).toFixed(2));

    let slices = [];
    if (overviewGroupBy === 'account') {
      slices = accounts
        .filter(a => Number(a.amount || 0) > 0)
        .map((a, idx) => ({
          key: String(a.account_id),
          label: a.is_shared ? `👥 ${a.name}` : a.name,
          value: Number(a.amount || 0),
          color: PALETTE[idx % PALETTE.length],
          purposeLabel: PURPOSE_META[a.purpose]?.label || a.purpose
        }))
        .sort((a, b) => b.value - a.value);
    } else {
      const byPurpose = {};
      accounts.forEach(a => {
        const p = a.purpose || 'INVESTING';
        if (!byPurpose[p]) {
          byPurpose[p] = {
            key: p,
            label: PURPOSE_META[p]?.label || p,
            value: 0,
            color: PURPOSE_META[p]?.color || '#64748B'
          };
        }
        byPurpose[p].value += Number(a.amount || 0);
      });
      slices = Object.values(byPurpose).filter(s => s.value > 0).sort((a, b) => b.value - a.value);
    }

    return {
      totalCash,
      totalBuffers,
      totalMinRequiredAll,
      totalMonthlyReserve,
      totalFreeToSpend,
      investableOverschotRaw,
      investableOverschot,
      investableShortfall,
      slices
    };
  }, [accounts, accountModels, overviewGroupBy]);

  // Overzicht grafiek 1: Inkomsten vs. Uitgaven (30d) — gegroepeerd staafdiagram (zonder interne overboekingen als inkomst/uitgave!)
  const overviewIncomeExpenseStats = useMemo(() => {
    const labels = [];
    const incomeSeries = [];
    const expenseSeries = [];
    let totalIncome = 0;
    let totalExpense = 0;
    let totalTransfers = 0;

    const filterAccId = overviewFlowFilter === 'ALL' ? null : Number(overviewFlowFilter);
    const activeItems = (items || []).filter(it => it.is_active && Number(it.amount) > 0);

    for (let t = 1; t <= 30; t++) {
      const d = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate() + t);
      labels.push(`${d.getDate()}`);
      let dayInc = 0;
      let dayExp = 0;

      activeItems.forEach(it => {
        if (!doesItemOccurOnDate(it, d)) return;
        // Interne overdrachten tussen eigen rekeningen zijn NOOIT een inkomst of uitgave
        if (it.item_type === 'TRANSFER') {
          if (filterAccId !== null) {
            const signed = getSignedEffectForAccount(it, filterAccId);
            if (signed !== 0) totalTransfers += Math.abs(signed);
          }
          return;
        }
        if (filterAccId === null) {
          const amt = Math.abs(Number(it.amount || 0));
          if (it.item_type === 'INCOME') dayInc += amt;
          else dayExp += amt;
        } else {
          const signed = getSignedEffectForAccount(it, filterAccId);
          if (signed > 0) dayInc += signed;
          else if (signed < 0) dayExp += Math.abs(signed);
        }
      });

      totalIncome += dayInc;
      totalExpense += dayExp;
      incomeSeries.push(+dayInc.toFixed(2));
      expenseSeries.push(+dayExp.toFixed(2));
    }

    return {
      totalIncome: +totalIncome.toFixed(2),
      totalExpense: +totalExpense.toFixed(2),
      totalTransfers: +totalTransfers.toFixed(2),
      chartData: {
        labels,
        datasets: [
          {
            label: 'Inkomsten',
            data: incomeSeries,
            backgroundColor: '#10B981',
            borderRadius: 4,
            barPercentage: 0.85,
            categoryPercentage: 0.78
          },
          {
            label: 'Uitgaven',
            data: expenseSeries,
            backgroundColor: '#F87171',
            borderRadius: 4,
            barPercentage: 0.85,
            categoryPercentage: 0.78
          }
        ]
      }
    };
  }, [items, overviewFlowFilter, startDateObj]);

  // Overzicht grafiek 2: Totale Cashflow-prognose (30d) vs. totale Veiligheidsbuffer
  // Interne overdrachten (TRANSFER) tussen eigen rekeningen worden bewust uitgesloten zodat ze NOOIT het totale vermogen kunstmatig verhogen of verlagen.
  const overviewForecastStats = useMemo(() => {
    const labels = [];
    const totals = [];
    let minBal = Infinity;
    let runningTotal = overviewStats.totalCash;
    const externalItems = (items || []).filter(
      it => it.is_active && Number(it.amount) > 0 && it.item_type !== 'TRANSFER'
    );

    for (let t = 0; t <= 30; t++) {
      const d = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate() + t);
      labels.push(`${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]}`);

      if (t > 0) {
        externalItems.forEach(it => {
          if (!doesItemOccurOnDate(it, d)) return;
          const amt = Math.abs(Number(it.amount || 0));
          runningTotal += it.item_type === 'INCOME' ? amt : -amt;
        });
      }

      const rounded = +runningTotal.toFixed(2);
      totals.push(rounded);
      if (rounded < minBal) minBal = rounded;
    }

    const totalBuf = overviewStats.totalBuffers;
    const isSafe = minBal >= totalBuf;

    return {
      isSafe,
      minBal: minBal === Infinity ? 0 : minBal,
      chartData: {
        labels,
        datasets: [
          {
            label: 'Verwacht Totaal Saldo (€)',
            data: totals,
            borderColor: '#2563EB',
            backgroundColor: 'rgba(37, 99, 235, 0.10)',
            borderWidth: 2.5,
            pointRadius: 0,
            pointHoverRadius: 4,
            tension: 0.3,
            fill: true
          },
          {
            label: `Veiligheidsbuffer (${formatEur(totalBuf)})`,
            data: labels.map(() => totalBuf),
            borderColor: '#F59E0B',
            borderWidth: 1.8,
            borderDash: [5, 4],
            pointRadius: 0,
            fill: false
          }
        ]
      }
    };
  }, [items, overviewStats.totalCash, overviewStats.totalBuffers, startDateObj]);

  const overviewDonutData = useMemo(() => ({
    labels: overviewStats.slices.map(s => {
      const pct = overviewStats.totalCash > 0 ? (s.value / overviewStats.totalCash) * 100 : 0;
      return `${s.label} (${pct.toFixed(1)}%)`;
    }),
    datasets: [{
      data: overviewStats.slices.map(s => s.value),
      backgroundColor: overviewStats.slices.map(s => s.color),
      borderWidth: 2,
      borderColor: '#ffffff',
      hoverOffset: 10
    }]
  }), [overviewStats]);

  const handleSaveAccountSettings = async (e) => {
    if (e) e.preventDefault();
    if (!selectedAccountModel) return;
    setSavingSettings(true);
    try {
      await http.put('/cashflow/settings', {
        linked_account_id: selectedAccountModel.account.account_id,
        safety_buffer: selectedAccountModel.effBuffer,
        account_balance: balanceDraft !== '' ? Number(balanceDraft) : Number(selectedAccountModel.account.amount || 0)
      });
      toast.success(`Saldo voor "${selectedAccountModel.account.name}" bijgewerkt!`);
      setShowBalanceModal(false);
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon saldo niet opslaan.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleConfirmAccountBalance = async (acc) => {
    setSavingSettings(true);
    try {
      await http.put('/cashflow/settings', {
        linked_account_id: acc.account_id,
        safety_buffer: Number(acc.safety_buffer || 0),
        account_balance: Number(acc.amount || 0)
      });
      toast.success(`Saldo van "${acc.name}" bevestigd als actueel!`);
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon saldo niet bevestigen.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddItem = async (e) => {
    e.preventDefault();
    if (!selectedAccountModel) return;
    if (!newDesc.trim() || !newAmount || Number(newAmount) <= 0) {
      toast.error('Vul een omschrijving en bedrag groter dan € 0 in.');
      return;
    }
    if (newType === 'TRANSFER' && !newTargetAccountId) {
      toast.error('Kies de rekening waarheen je wilt overschrijven.');
      return;
    }
    setAddingItem(true);
    try {
      await http.post('/cashflow/items', {
        account_id: selectedAccountModel.account.account_id,
        target_account_id: newType === 'TRANSFER' ? Number(newTargetAccountId) : null,
        day_of_month: Number(newDay || 1),
        description: newDesc.trim(),
        item_type: newType,
        amount: Number(newAmount),
        frequency: newFreq,
        billing_month: newFreq === 'MONTHLY' ? null : Number(newBillingMonth || 1)
      });
      setNewDesc('');
      setNewAmount('');
      setShowAddItemModal(false);
      toast.success(newType === 'TRANSFER' ? 'Overschrijving tussen beide rekeningen toegevoegd!' : 'Vaste post toegevoegd!');
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon post niet toevoegen.');
    } finally {
      setAddingItem(false);
    }
  };

  const handleToggleActive = async (item) => {
    try {
      await http.put(`/cashflow/items/${item.item_id}`, { ...item, is_active: !item.is_active });
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
    } catch {
      toast.error('Kon status niet wijzigen.');
    }
  };

  const handleSaveEditItem = async (itemId) => {
    try {
      await http.put(`/cashflow/items/${itemId}`, {
        ...editDraft,
        day_of_month: Number(editDraft.day_of_month || 1),
        amount: Number(editDraft.amount || 0),
        target_account_id: editDraft.item_type === 'TRANSFER' ? Number(editDraft.target_account_id || 0) : null,
        billing_month: editDraft.frequency === 'MONTHLY' ? null : Number(editDraft.billing_month || 1)
      });
      setEditingItemId(null);
      toast.success('Post bijgewerkt op alle gekoppelde rekeningen!');
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon post niet bijwerken.');
    }
  };

  const handleDeleteItem = async (itemId) => {
    try {
      await http.delete(`/cashflow/items/${itemId}`);
      toast.success('Post verwijderd.');
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon post niet verwijderen.');
    }
  };

  const handleInvitePartner = async (e) => {
    e.preventDefault();
    if (!selectedAccountModel || !invitePartnerInput.trim()) return;
    setInvitingPartner(true);
    try {
      const res = await http.post('/cashflow/shared/invite', {
        account_id: selectedAccountModel.account.account_id,
        partner_identifier: invitePartnerInput.trim()
      });
      toast.success(res.data?.message || 'Uitnodiging verzonden!');
      setInvitePartnerInput('');
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon partner niet uitnodigen.');
    } finally {
      setInvitingPartner(false);
    }
  };

  const handleRespondInvite = async (memberId, accept) => {
    try {
      const res = await http.post('/cashflow/shared/respond', { member_id: memberId, accept });
      toast.success(res.data?.message || (accept ? 'Geaccepteerd!' : 'Geweigerd.'));
      await fetchCashflowData();
    } catch {
      toast.error('Kon uitnodiging niet verwerken.');
    }
  };

  const handleRemoveMember = async (memberId) => {
    try {
      await http.delete(`/cashflow/shared/members/${memberId}`);
      toast.success('Koppeling verwijderd.');
      await fetchCashflowData();
    } catch {
      toast.error('Kon lid niet verwijderen.');
    }
  };

  const detailChartBundle = useMemo(() => {
    if (!selectedAccountModel) return null;
    const rows = chartHorizonDays === 62
      ? (selectedAccountModel.model.allRows || selectedAccountModel.model.visibleRows)
      : selectedAccountModel.model.visibleRows;

    // 1. Vind de laagste dip
    let lowestIdx = 0;
    rows.forEach((r, idx) => {
      if (r.expectedBalance < rows[lowestIdx].expectedBalance) lowestIdx = idx;
    });

    // 2. Verzamel ALLE dagen met een geplande post (inkomst, uitgave of interne overboeking ⇄)
    const callouts = [];
    if (lowestIdx > 0 || rows[lowestIdx].expectedBalance < selectedAccountModel.effBalance) {
      callouts.push({
        idx: lowestIdx,
        priority: 1000000,
        kind: 'dip',
        title: 'Laagste dip',
        sub: `${formatEur(rows[lowestIdx].expectedBalance)} (${rows[lowestIdx].dateLabel})`,
        bg: '#0F172A',
        border: '#0F172A',
        text: '#FFFFFF',
        subText: '#CBD5E1',
        dot: '#F59E0B'
      });
    }

    rows.forEach((r, idx) => {
      if (idx === 0) return;
      const itemsOnDay = r.matchingItems || [];
      if (itemsOnDay.length === 0) return;

      const hasRealInc = r.income > 0;
      const hasRealExp = Math.abs(r.expenses) > 0;
      const hasTransfer = Math.abs((r.transferIn || 0) + (r.transferOut || 0)) > 0;

      // Bepaal dominante kleur/type voor deze dag
      const mainItem = [...itemsOnDay].sort((a, b) => Math.abs(b.signed) - Math.abs(a.signed))[0];
      const extraCount = itemsOnDay.length > 1 ? ` +${itemsOnDay.length - 1}` : '';
      const shortName = `${(mainItem?.description || '').slice(0, 14)}${(mainItem?.description || '').length > 14 ? '…' : ''}${extraCount}`;

      let kind = 'expense';
      let bg = '#FFF1F2';
      let border = '#FDA4AF';
      let text = '#BE123C';
      let subText = '#881337';
      let dot = '#F43F5E';
      let title = `${r.netFlow >= 0 ? '+' : '-'} ${formatEur(Math.abs(r.netFlow))}`;

      if (!hasRealInc && !hasRealExp && hasTransfer) {
        kind = 'transfer';
        bg = '#EFF6FF';
        border = '#93C5FD';
        text = '#1D4ED8';
        subText = '#1E40AF';
        dot = '#2563EB';
        title = `⇄ ${r.netFlow >= 0 ? '+' : '-'} ${formatEur(Math.abs(r.netFlow))}`;
      } else if (r.netFlow >= 0) {
        kind = 'income';
        bg = '#ECFDF5';
        border = '#6EE7B7';
        text = '#047857';
        subText = '#065F46';
        dot = '#10B981';
      }

      if (idx !== lowestIdx) {
        callouts.push({
          idx,
          priority: Math.abs(r.netFlow),
          kind,
          title,
          sub: `${shortName} (${r.dateLabel})`,
          bg,
          border,
          text,
          subText,
          dot
        });
      }
    });

    // Elke dag met een geplande post krijgt een duidelijke gekleurde punt op de grafiek!
    const dotByIdx = new Map();
    callouts.forEach(c => dotByIdx.set(c.idx, c.dot));

    const pointRadii = rows.map((_, idx) => (dotByIdx.has(idx) ? 4.5 : 0));
    const pointColors = rows.map((_, idx) => dotByIdx.get(idx) || '#2563EB');

    // Sorteer op belangrijkheid zodat bij eventuele overlap de belangrijkste badges altijd zichtbaar blijven,
    // en plaats overige badges slim boven of onder de lijn zonder overlap!
    const sortedCallouts = [...callouts].sort((a, b) => b.priority - a.priority);

    const calloutPlugin = {
      id: 'cashflowCalloutBadges',
      afterDatasetsDraw(chart) {
        if (isIncognito || sortedCallouts.length === 0) return;
        const { ctx, chartArea } = chart;
        const meta = chart.getDatasetMeta(0);
        if (!meta || !meta.data) return;

        ctx.save();
        const placedBoxes = [];

        const overlaps = (box) => placedBoxes.some(b => !(
          box.x + box.w + 4 < b.x ||
          box.x > b.x + b.w + 4 ||
          box.y + box.h + 4 < b.y ||
          box.y > b.y + b.h + 4
        ));

        sortedCallouts.forEach(c => {
          const pt = meta.data[c.idx];
          if (!pt) return;
          const x = pt.x;
          const y = pt.y;

          ctx.font = '700 10px Inter, system-ui, sans-serif';
          const w1 = ctx.measureText(c.title).width;
          ctx.font = '500 9px Inter, system-ui, sans-serif';
          const w2 = ctx.measureText(c.sub).width;
          const boxW = Math.max(w1, w2) + 16;
          const boxH = 28;

          let bx = x - boxW / 2;
          if (bx < chartArea.left + 2) bx = chartArea.left + 2;
          if (bx + boxW > chartArea.right - 2) bx = chartArea.right - boxW - 2;

          // Probeer eerst boven de punt, dan onder de punt, dan iets hoger/lager
          const candidateYs = [
            y - boxH - 10,
            y + 10,
            y - boxH - 42,
            y + 42
          ];

          let chosenY = null;
          for (const cy of candidateYs) {
            if (cy < chartArea.top - 22 || cy + boxH > chartArea.bottom + 4) continue;
            if (!overlaps({ x: bx, y: cy, w: boxW, h: boxH })) {
              chosenY = cy;
              break;
            }
          }

          if (chosenY === null) return; // voorkom overlap op smalle schermen (hover toont altijd alles)
          placedBoxes.push({ x: bx, y: chosenY, w: boxW, h: boxH });

          // Subtiele verbindingslijn naar de punt
          ctx.strokeStyle = c.border;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(bx + boxW / 2, chosenY < y ? chosenY + boxH : chosenY);
          ctx.stroke();

          ctx.fillStyle = c.bg;
          ctx.strokeStyle = c.border;
          ctx.lineWidth = 1;
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(bx, chosenY, boxW, boxH, 7);
          } else {
            ctx.rect(bx, chosenY, boxW, boxH);
          }
          ctx.fill();
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.font = '700 10px Inter, system-ui, sans-serif';
          ctx.fillStyle = c.text;
          ctx.fillText(c.title, bx + boxW / 2, chosenY + 3.5);

          ctx.font = '500 8.5px Inter, system-ui, sans-serif';
          ctx.fillStyle = c.subText;
          ctx.fillText(c.sub, bx + boxW / 2, chosenY + 15);
        });
        ctx.restore();
      }
    };

    return {
      rows,
      calloutPlugin,
      chartData: {
        labels: rows.map(r => r.dateLabel),
        datasets: [
          {
            label: 'Verwacht Saldo (€)',
            data: rows.map(r => r.expectedBalance),
            borderColor: '#2563EB',
            backgroundColor: 'rgba(37, 99, 235, 0.10)',
            borderWidth: 2.5,
            pointRadius: pointRadii,
            pointHoverRadius: 6,
            pointBackgroundColor: pointColors,
            pointBorderColor: '#FFFFFF',
            pointBorderWidth: 1.5,
            tension: 0.28,
            fill: true
          },
          {
            label: `Veiligheidsbuffer (${formatEur(selectedAccountModel.effBuffer)})`,
            data: rows.map(() => Math.max(0, selectedAccountModel.effBuffer)),
            borderColor: '#F59E0B',
            borderWidth: 1.8,
            borderDash: [5, 4],
            pointRadius: 0,
            fill: false
          }
        ]
      }
    };
  }, [selectedAccountModel, chartHorizonDays, isIncognito]);

  const BUDGET_TABS = [
    { id: 'overview', label: 'Overzicht', icon: 'ph-chart-pie-slice', badge: null },
    { id: 'cashflow', label: 'Cashflow (62d)', icon: 'ph-wave-sine', badge: null },
    { id: 'accounts', label: 'Rekeningen', icon: 'ph-bank', badge: accounts.length }
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm font-bold text-gray-500">
        <i className="ph-bold ph-spinner animate-spin text-xl mr-2 text-blue-600"></i>
        Budget &amp; Cashflow laden...
      </div>
    );
  }

  return (
    <div className="font-sans text-gray-900 w-full">
      <div className="flex flex-col md:flex-row items-start gap-4 lg:gap-5 w-full -mt-1">
        {/* Linkse Zijkolom (Desktop) — past altijd volledig binnen de zichtbare hoogte incl. eventuele bovenbalk */}
        <aside className="hidden md:flex flex-col w-52 lg:w-56 shrink-0 sticky top-2 h-[calc(100vh-7.5rem)] max-h-[calc(100vh-7.5rem)] justify-between -ml-1 lg:-ml-2 pb-1">
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-0.5 pr-1">
            <div className="px-3 py-1 text-[11px] font-black uppercase tracking-wider text-gray-400">
              Budget &amp; Rekeningen
            </div>
            {BUDGET_TABS.map(tab => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSelectTab(tab.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-sm transition-all text-left ${
                    isActive
                      ? 'font-black text-blue-600 bg-blue-50/90 shadow-2xs'
                      : 'font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <i className={`ph-fill ${tab.icon} text-lg shrink-0 ${isActive ? 'text-blue-600' : 'text-gray-400'}`}></i>
                    <span className="truncate">{tab.label}</span>
                  </div>
                  {tab.badge !== null && (
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                      isActive ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-700'
                    }`}>
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="shrink-0 mt-auto pt-2 border-t border-gray-200/80 space-y-1.5 pb-1">
            <button
              type="button"
              onClick={() => setShowGuideManually(true)}
              className="w-full px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-gray-500 hover:text-blue-700 hover:bg-blue-50/70 transition-colors flex items-center gap-2"
            >
              <i className="ph-bold ph-question text-sm"></i>
              <span>Hoe werkt Budget?</span>
            </button>
            {!isBudgetOnlyUser && (
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Status</span>
                <DataStatusIndicator />
              </div>
            )}
          </div>
        </aside>

        {/* Mobiele Deeltabs Drawer (als ☰ geklikt is in header) - identiek aan Portfolio */}
        {mobileDrawerOpen && (
          <div className="md:hidden fixed top-14 bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 z-40 flex">
            <div className="w-72 max-w-[85vw] bg-white h-full shadow-2xl flex flex-col p-4 z-40 animate-slide-in overflow-y-auto min-h-0 border-r border-gray-200">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-3 shrink-0">
                <span className="font-black text-gray-900 text-base">Budget &amp; Rekeningen</span>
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
                {BUDGET_TABS.map(tab => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        handleSelectTab(tab.id);
                        setMobileDrawerOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm transition-all text-left ${
                        isActive
                          ? 'font-black text-blue-600 bg-blue-50/90 shadow-2xs'
                          : 'font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <i className={`ph-fill ${tab.icon} text-lg ${isActive ? 'text-blue-600' : 'text-gray-400'}`}></i>
                        <span className="truncate">{tab.label}</span>
                      </div>
                      {tab.badge !== null && (
                        <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                          isActive ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-700'
                        }`}>
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-auto pt-3 border-t border-gray-100 space-y-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowGuideManually(true);
                    setMobileDrawerOpen(false);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-xs font-bold text-gray-600 hover:text-blue-700 hover:bg-blue-50/70 transition-colors flex items-center gap-2"
                >
                  <i className="ph-bold ph-question text-base"></i>
                  <span>Hoe werkt Budget?</span>
                </button>
                {!isBudgetOnlyUser && (
                  <div className="flex items-center justify-between px-1 pt-2 border-t border-gray-100">
                    <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Status</span>
                    <DataStatusIndicator />
                  </div>
                )}
              </div>
            </div>

            {/* Backdrop om drawer te sluiten */}
            <div
              className="flex-1 bg-slate-900/40 backdrop-blur-[1px]"
              onClick={() => setMobileDrawerOpen(false)}
            />
          </div>
        )}

        {/* Rechtse deel: Inhoud van de pagina */}
        <div className="flex-1 min-w-0 w-full space-y-5 pb-10">
          {/* Openstaande Koppel-uitnodigingen Banner */}
          {pendingInvitations.length > 0 && (
            <div className="space-y-2">
              {pendingInvitations.map(inv => (
                <div key={inv.member_id} className="p-4 rounded-2xl bg-indigo-50 border-2 border-indigo-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl">👥</span>
                    <div>
                      <div className="font-black text-indigo-950">
                        Uitnodiging voor gemeenschappelijke rekening: &ldquo;{inv.account_name}&rdquo;
                      </div>
                      <div className="text-indigo-800">
                        <strong>{inv.invited_by_username}</strong> nodigt je uit om deze rekening samen te beheren (huidig saldo: {formatEur(inv.account_amount)}).
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRespondInvite(inv.member_id, true)}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-xs"
                    >
                      ✅ Accepteren
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespondInvite(inv.member_id, false)}
                      className="px-3 py-2 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 font-bold rounded-xl"
                    >
                      Weigeren
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Herinnering: Saldo controleren na vervallen vaste kosten/inkomsten */}
          {accountsNeedingBalanceCheck.length > 0 && activeTab !== 'accounts' && (
            <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-200 space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5">
                <span className="text-lg leading-none mt-0.5">🔔</span>
                <div className="flex-1">
                  <div className="font-black text-amber-950">
                    Controleer je actuele saldo — er zijn vaste posten vervallen sinds je laatste update
                  </div>
                  <p className="text-amber-800 mt-0.5">
                    Omdat saldi (nog) niet automatisch via je bank worden ingelezen, kan je saldo intussen gewijzigd zijn. Werk het saldo bij of bevestig dat het nog klopt.
                  </p>
                </div>
              </div>
              <div className="space-y-1.5 pl-7">
                {accountsNeedingBalanceCheck.map(({ account, dueSinceUpdate }) => (
                  <div key={account.account_id} className="flex flex-wrap items-center justify-between gap-2 bg-white/80 border border-amber-200/80 rounded-xl px-3 py-2">
                    <div className="min-w-0">
                      <span className="font-black text-gray-900">{account.name}</span>
                      <span className="text-gray-500 ml-1.5">
                        (huidig: {isIncognito ? '€ •••' : formatEur(account.amount)}) —{' '}
                      </span>
                      <span className="text-amber-900 font-semibold">
                        {dueSinceUpdate.slice(0, 3).map(d => `${d.description} (${formatEur(d.amount)})`).join(', ')}
                        {dueSinceUpdate.length > 3 ? ` +${dueSinceUpdate.length - 3} meer` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedAccountId(account.account_id);
                          setBalanceDraft(String(account.amount ?? 0));
                          handleSelectTab('cashflow');
                          setShowBalanceModal(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-extrabold"
                      >
                        Saldo aanpassen
                      </button>
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => handleConfirmAccountBalance(account)}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 font-extrabold disabled:opacity-50"
                      >
                        ✓ Saldo klopt
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ==================== TAB 1: OVERZICHT (MOCKUP 1) ==================== */}
          {activeTab === 'overview' && (
            <div className="space-y-4">
              {/* Top KPI-rij (4 kaarten met consistente terminologie) */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-gray-200 shadow-2xs">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-gray-400 block truncate">
                    Totaal Cash
                  </span>
                  <span className="text-lg sm:text-2xl font-black text-gray-900 privacy-blur block mt-1 truncate">
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.totalCash)}
                  </span>
                  <span className="text-[11px] text-gray-500 mt-0.5 block">{accounts.length} rekeningen</span>
                </div>

                <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-gray-200 shadow-2xs">
                  <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-gray-400 block truncate">
                    Veiligheidsbuffers
                  </span>
                  <span className="text-lg sm:text-2xl font-black text-amber-700 privacy-blur block mt-1 truncate">
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.totalBuffers)}
                  </span>
                  <span className="text-[11px] text-gray-500 mt-0.5 block">Min. gereserveerd</span>
                </div>

                <div className={`bg-white rounded-2xl p-3.5 sm:p-4 border shadow-2xs ${
                  overviewStats.totalFreeToSpend >= 0
                    ? 'border-emerald-200 bg-emerald-50/30'
                    : 'border-rose-200 bg-rose-50/30'
                }`}>
                  <span className={`text-[10px] sm:text-[11px] font-bold uppercase tracking-wider inline-flex items-center ${
                    overviewStats.totalFreeToSpend >= 0 ? 'text-emerald-800' : 'text-rose-800'
                  }`}>
                    Vrij Besteedbaar
                    <InfoTooltip text="Totaal saldo van alle rekeningen minus wat vandaag minimaal nodig is voor buffers en komende vaste kosten (SUM(saldo) − SUM(min. nodig))." />
                  </span>
                  <span className={`text-lg sm:text-2xl font-black privacy-blur block mt-1 truncate ${
                    overviewStats.totalFreeToSpend >= 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}>
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.totalFreeToSpend)}
                  </span>
                  <span className={`text-[11px] mt-0.5 block ${
                    overviewStats.totalFreeToSpend >= 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}>
                    {overviewStats.totalFreeToSpend >= 0 ? 'Boven vaste lasten' : 'Tekort t.o.v. min. nodig'}
                  </span>
                </div>

                <div className={`bg-white rounded-2xl p-3.5 sm:p-4 border shadow-2xs ${
                  overviewStats.investableShortfall > 0
                    ? 'border-amber-200 bg-amber-50/30'
                    : 'border-indigo-200 bg-indigo-50/30'
                }`}>
                  <span className={`text-[10px] sm:text-[11px] font-bold uppercase tracking-wider inline-flex items-center ${
                    overviewStats.investableShortfall > 0 ? 'text-amber-800' : 'text-indigo-800'
                  }`}>
                    Belegbaar Overschot
                    <InfoTooltip text={
                      overviewStats.investableShortfall > 0
                        ? `Enkel rekeningen gemarkeerd als 'Belegbaar'. Er is eerst een tekort van ${formatEur(overviewStats.investableShortfall)} op buffers/vaste lasten aan te vullen voordat er extra belegd kan worden.`
                        : "Enkel rekeningen gemarkeerd als 'Beschikbaar om te beleggen': totaal saldo minus buffers en komende vaste lasten. 100% synchroon met BELEGBAAR CASH in de header."
                    } />
                  </span>
                  <span className={`text-lg sm:text-2xl font-black privacy-blur block mt-1 truncate ${
                    overviewStats.investableShortfall > 0 ? 'text-amber-700' : 'text-indigo-700'
                  }`}>
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.investableOverschot)}
                  </span>
                  <span className={`text-[11px] mt-0.5 block truncate ${
                    overviewStats.investableShortfall > 0 ? 'text-amber-700 font-semibold' : 'text-indigo-700'
                  }`}>
                    {overviewStats.investableShortfall > 0
                      ? `Eerst ${formatEur(overviewStats.investableShortfall)} aanvullen`
                      : 'Klaar voor Portfolio'}
                  </span>
                </div>
              </div>

              {/* Verdeling Totale Cash met totaal gecentreerd in het midden van de donut */}
              <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-2xs space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                  <div>
                    <h2 className="text-sm sm:text-base font-black text-gray-900">Verdeling Totale Cash</h2>
                    <p className="text-[11px] text-gray-500">Tik op een rekening om direct naar de cashflow te gaan.</p>
                  </div>
                  <div className="inline-flex rounded-xl p-0.5 bg-slate-100 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setOverviewGroupBy('account')}
                      className={`px-2.5 py-1 rounded-lg transition-all ${overviewGroupBy === 'account' ? 'bg-slate-900 text-white font-black' : 'text-gray-600'}`}
                    >
                      🏦 Per Rekening
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverviewGroupBy('purpose')}
                      className={`px-2.5 py-1 rounded-lg transition-all ${overviewGroupBy === 'purpose' ? 'bg-slate-900 text-white font-black' : 'text-gray-600'}`}
                    >
                      🏷️ Per Type
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
                  <div className="lg:col-span-4 h-48 sm:h-52 relative flex items-center justify-center">
                    {overviewStats.slices.length > 0 ? (
                      <>
                        <Doughnut
                          data={overviewDonutData}
                          options={{
                            responsive: true,
                            maintainAspectRatio: false,
                            cutout: '72%',
                            plugins: {
                              legend: { display: false },
                              tooltip: {
                                callbacks: {
                                  label: (ctx) => ` ${ctx.label}: ${isIncognito ? '€ •••' : formatEur(ctx.raw)}`
                                }
                              }
                            }
                          }}
                        />
                        {/* Gecentreerd totaalbedrag in het witte midden van de donut */}
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                          <span className="text-base sm:text-lg font-black text-gray-900 privacy-blur leading-tight">
                            {isIncognito ? '€ ••••' : formatEur(overviewStats.totalCash)}
                          </span>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mt-0.5">
                            Totaal
                          </span>
                        </div>
                      </>
                    ) : (
                      <span className="text-xs text-gray-400 font-semibold">Nog geen cashrekeningen met saldo &gt; € 0</span>
                    )}
                  </div>

                  <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {overviewStats.slices.map(s => {
                      const pct = overviewStats.totalCash > 0 ? (s.value / overviewStats.totalCash) * 100 : 0;
                      return (
                        <div
                          key={s.key}
                          onClick={() => {
                            if (overviewGroupBy === 'account') {
                              setExpandedAccountId(Number(s.key));
                              handleSelectTab('cashflow');
                            }
                          }}
                          className={`flex items-center justify-between px-3 py-2.5 rounded-xl border border-gray-100 hover:bg-slate-50 transition-colors ${
                            overviewGroupBy === 'account' ? 'cursor-pointer' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }}></span>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-gray-900 truncate">{s.label}</div>
                              {s.purposeLabel && <div className="text-[10px] font-semibold text-gray-500 truncate">{s.purposeLabel}</div>}
                            </div>
                          </div>
                          <div className="text-right shrink-0 ml-2">
                            <div className="text-xs font-black text-gray-900 privacy-blur">
                              {isIncognito ? '€ •••' : formatEur(s.value)}
                            </div>
                            <div className="text-[10px] font-bold text-gray-400">{pct.toFixed(1)}%</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Nieuwe 2-koloms grafiekrij onderaan: Inkomsten vs. Uitgaven (30d) + Cashflow-prognose (30d) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Links: Inkomsten vs. Uitgaven (30d) — gegroepeerd staafdiagram */}
                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-gray-900">Inkomsten vs. Uitgaven (30d)</h3>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-black privacy-blur">
                          Inkomsten {isIncognito ? '€ •••' : formatEur(overviewIncomeExpenseStats.totalIncome)}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-black privacy-blur">
                          Uitgaven {isIncognito ? '€ •••' : formatEur(overviewIncomeExpenseStats.totalExpense)}
                        </span>
                        {overviewIncomeExpenseStats.totalTransfers > 0 && (
                          <span className="px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-black privacy-blur" title="Interne overboekingen tussen eigen rekeningen tellen niet mee als inkomst of uitgave">
                            ⇄ Overboekingen {isIncognito ? '€ •••' : formatEur(overviewIncomeExpenseStats.totalTransfers)}
                          </span>
                        )}
                      </div>
                    </div>
                    <select
                      value={overviewFlowFilter}
                      onChange={(e) => setOverviewFlowFilter(e.target.value)}
                      className="px-2.5 py-1.5 bg-slate-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-700 outline-none"
                    >
                      <option value="ALL">Alle rekeningen</option>
                      {accounts.map(a => (
                        <option key={a.account_id} value={String(a.account_id)}>{a.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="h-52 w-full">
                    <Bar
                      data={overviewIncomeExpenseStats.chartData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        interaction: { mode: 'index', intersect: false },
                        plugins: {
                          legend: { display: false },
                          tooltip: {
                            callbacks: {
                              label: (ctx) => ` ${ctx.dataset.label}: ${isIncognito ? '€ •••' : formatEur(ctx.raw)}`
                            }
                          }
                        },
                        scales: {
                          y: {
                            beginAtZero: true,
                            ticks: {
                              callback: (val) => (isIncognito ? '•••' : `€${Number(val).toLocaleString('nl-BE')}`),
                              font: { size: 10 }
                            },
                            grid: { color: 'rgba(148, 163, 184, 0.14)' }
                          },
                          x: {
                            ticks: { maxTicksLimit: 15, font: { size: 10 } },
                            grid: { display: false }
                          }
                        }
                      }}
                    />
                  </div>
                </div>

                {/* Rechts: Cashflow-prognose (30d) — lijngrafiek vs. Veiligheidsbuffer */}
                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-2xs space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-gray-900">Cashflow-prognose (30d)</h3>
                      <p className="text-[11px] text-gray-500">Verwacht totaal saldoverloop komende 30 dagen</p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-[11px] font-black shrink-0 ${
                      overviewForecastStats.isSafe
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}>
                      {overviewForecastStats.isSafe ? 'Veilig boven buffer' : 'Dip onder buffer'}
                    </span>
                  </div>

                  <div className="h-52 w-full">
                    <Line
                      data={overviewForecastStats.chartData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        interaction: { mode: 'index', intersect: false },
                        plugins: {
                          legend: { display: false },
                          tooltip: {
                            callbacks: {
                              label: (ctx) => ` ${ctx.dataset.label}: ${isIncognito ? '€ •••' : formatEur(ctx.raw)}`
                            }
                          }
                        },
                        scales: {
                          y: {
                            ticks: {
                              callback: (val) => (isIncognito ? '•••' : `€${Number(val).toLocaleString('nl-BE')}`),
                              font: { size: 10 }
                            },
                            grid: { color: 'rgba(148, 163, 184, 0.14)' }
                          },
                          x: {
                            ticks: { maxTicksLimit: 6, font: { size: 10 } },
                            grid: { display: false }
                          }
                        }
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: CASHFLOW (62D) (MOCKUP 2) ==================== */}
          {activeTab === 'cashflow' && (() => {
            const otherBalanceTotal = otherModels.reduce((s, m) => s + Number(m.effBalance || 0), 0);

            const renderAccountRow = ({ account, effBalance, effBuffer, model, items: accItems, dueSinceUpdate }, pinned) => {
              const isOpen = account.account_id === expandedAccountId;
              const safe = model.todayRow?.safeToSpend ?? 0;
              const minReq = model.todayRow?.minRequired ?? 0;
              const lowBal = model.lowestRow?.expectedBalance ?? 0;
              const lowDate = model.lowestRow?.dateLabel || '';
              const status = model.todayRow?.status || 'Veilig';
              const pMeta = PURPOSE_META[account.purpose] || PURPOSE_META.INVESTING;

              return (
                <tr
                  key={account.account_id}
                  onClick={() => {
                    setExpandedAccountId(account.account_id);
                    setShowCompareModal(false);
                  }}
                  className={`cursor-pointer transition-colors ${isOpen ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                >
                  <td className="px-3 sm:px-4 py-2.5 sm:py-3">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleAccountPinned(account.account_id);
                        }}
                        title={pinned ? 'Verplaats naar Overige rekeningen' : 'Zet vast bij Hoofdrekeningen'}
                        className={`text-sm leading-none transition-colors shrink-0 ${
                          pinned ? 'text-amber-500 hover:text-amber-600' : 'text-gray-300 hover:text-amber-500'
                        }`}
                      >
                        {pinned ? '★' : '☆'}
                      </button>
                      <div className="min-w-0">
                        <div className="font-black text-gray-900 flex items-center gap-1 flex-wrap">
                          <span className="truncate">{account.name}</span>
                          {account.is_shared && (
                            <span className="px-1 py-0.2 rounded bg-indigo-100 text-indigo-800 text-[9px] font-black">👥</span>
                          )}
                          {dueSinceUpdate && dueSinceUpdate.length > 0 && (
                            <span className="px-1 py-0.2 rounded bg-amber-100 text-amber-900 text-[9px] font-black" title="Controleer saldo">🔔</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${pMeta.badge}`}>{pMeta.label}</span>
                          <span className="text-[10px] text-gray-400 font-semibold">{accItems.length} posten</span>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="md:hidden px-3 py-2.5 text-right">
                    <div className={`font-black text-xs privacy-blur ${safe >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {isIncognito ? '€ •••' : formatEur(safe)}
                    </div>
                    <div className="text-[10px] text-gray-500 font-semibold privacy-blur">
                      Saldo {isIncognito ? '•••' : formatEur(effBalance)}
                    </div>
                  </td>
                  <td className="hidden md:table-cell px-4 py-3 text-right font-black text-gray-900 privacy-blur">
                    {isIncognito ? '€ •••' : formatEur(effBalance)}
                  </td>
                  <td className={`hidden md:table-cell px-4 py-3 text-right font-black privacy-blur ${safe >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {isIncognito ? '€ •••' : formatEur(safe)}
                  </td>
                  <td className="hidden md:table-cell px-4 py-3 text-right font-bold text-amber-800 privacy-blur">
                    {isIncognito ? '€ •••' : formatEur(minReq)}
                    <span className="block text-[10px] text-gray-400 font-medium">incl. buffer {formatEur(effBuffer)}</span>
                  </td>
                  <td className={`hidden lg:table-cell px-4 py-3 text-right font-bold privacy-blur ${lowBal < effBuffer ? 'text-rose-600' : 'text-gray-800'}`}>
                    {isIncognito ? '€ •••' : formatEur(lowBal)}
                    <span className="block text-[10px] text-gray-400 font-medium">op {lowDate}</span>
                  </td>
                  <td className="hidden md:table-cell px-4 py-3 text-center">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                      status === 'Veilig'
                        ? 'bg-emerald-100 text-emerald-800'
                        : status === 'Onder buffer!'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-900'
                    }`}>
                      {status}
                    </span>
                  </td>
                </tr>
              );
            };

            return (
            <div className="space-y-4">
              {/* COMPACTE SELECTIEBALK BOVENAAN (Vervangt de grote dubbele tabel zodat de grafiek direct zichtbaar is!) */}
              <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-gray-200 shadow-2xs flex flex-col lg:flex-row lg:items-center gap-3.5">
                {/* Links: Totaal Vrij Besteedbaar (alle rekeningen) */}
                <div className="shrink-0 pr-3 lg:border-r lg:border-gray-200">
                  <div className="text-[11px] font-bold text-gray-500 inline-flex items-center">
                    Vrij besteedbaar:
                    <InfoTooltip text="Totaal saldo van alle rekeningen minus wat vandaag minimaal nodig is voor buffers en vaste lasten." />
                  </div>
                  <div className={`text-xl sm:text-2xl font-black privacy-blur leading-tight ${
                    overviewStats.totalFreeToSpend >= 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}>
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.totalFreeToSpend)}
                  </div>
                  <div className="text-[10px] text-gray-400 font-semibold">
                    Totaal over {accounts.length} rekeningen
                  </div>
                </div>

                {/* Midden: Horizontaal scrollbare klikbare rekening-pills */}
                <div className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
                  {accountModels.map(m => {
                    const s = m.model.todayRow?.safeToSpend ?? 0;
                    const active = m.account.account_id === expandedAccountId;
                    const isBelow = s < 0 || m.effBalance < m.effBuffer;
                    return (
                      <button
                        key={m.account.account_id}
                        type="button"
                        onClick={() => setExpandedAccountId(m.account.account_id)}
                        className={`px-3 py-2 rounded-xl border text-left transition-all text-xs shrink-0 ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                            : isBelow
                            ? 'bg-rose-50/80 hover:bg-rose-100/70 text-gray-900 border-rose-200'
                            : 'bg-slate-50 hover:bg-slate-100 text-gray-900 border-gray-200'
                        }`}
                      >
                        <div className={`text-[10px] font-bold flex items-center gap-1 max-w-[130px] ${
                          active ? 'text-blue-100' : 'text-gray-500'
                        }`}>
                          <span className="truncate">{m.account.name}</span>
                          {!active && isBelow && <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0"></span>}
                        </div>
                        <div className={`font-black privacy-blur mt-0.5 ${
                          active ? 'text-white' : s >= 0 ? 'text-emerald-700' : 'text-rose-600'
                        }`}>
                          {isIncognito ? '€ •••' : formatEur(s)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Rechts: Knop Alle X rekeningen vergelijken */}
                <button
                  type="button"
                  onClick={() => setShowCompareModal(true)}
                  className="shrink-0 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-gray-700 border border-gray-300 text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-2xs transition-colors"
                >
                  <i className="ph-bold ph-table"></i>
                  <span>Alle {accounts.length} rekeningen vergelijken</span>
                </button>
              </div>

              {/* HOOFDKAART GESELECTEERDE REKENING (Direct zichtbaar zonder scrollen!) */}
              {selectedAccountModel && (() => {
                const { account, items: accItems, model, effBuffer, dueSinceUpdate } = selectedAccountModel;
                const safeToday = model.todayRow?.safeToSpend || 0;
                const activeLowest = chartHorizonDays === 62 ? (model.lowestRow62 || model.lowestRow) : model.lowestRow;
                const isSafe = safeToday >= 0 && (activeLowest?.expectedBalance ?? 0) >= effBuffer;
                const otherAccounts = accounts.filter(a => a.account_id !== account.account_id);
                const lastUpdatedLabel = account.balance_updated_at
                  ? new Date(account.balance_updated_at).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })
                  : null;
                const upcomingPreview = (model.upcomingEvents || []).slice(0, 6);

                return (
                  <div className="bg-white rounded-2xl border border-gray-200 shadow-xs overflow-hidden animate-fade-in">
                    {/* Header met rekeningnaam, statusbadge, Saldo • Buffer • Laagste dip & actieknoppen */}
                    <div className="p-4 sm:p-5 border-b border-gray-100 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base sm:text-lg font-black text-gray-900 flex items-center gap-1.5">
                              <span>🏦</span>
                              <span>{account.name}</span>
                            </h3>
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black ${
                              isSafe
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}>
                              {isSafe ? 'Veilig boven buffer' : 'Onder buffer'}
                            </span>
                            {account.is_shared && (
                              <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black">
                                👥 Gedeeld ({account.owner_username})
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-gray-500">
                            <span>
                              Saldo: <strong className="text-gray-900 privacy-blur">{isIncognito ? '€ •••' : formatEur(account.amount)}</strong>
                            </span>
                            <span className="text-gray-300">•</span>
                            <span>
                              Buffer: <strong className="text-gray-900 privacy-blur">{isIncognito ? '€ •••' : formatEur(effBuffer)}</strong>
                            </span>
                            <span className="text-gray-300">•</span>
                            <span>
                              Laagste dip:{' '}
                              <strong className={`privacy-blur ${(activeLowest?.expectedBalance ?? 0) < effBuffer ? 'text-rose-600' : 'text-gray-900'}`}>
                                {isIncognito ? '€ •••' : formatEur(activeLowest?.expectedBalance ?? 0)}
                              </strong>{' '}
                              op {activeLowest?.dateLabel}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              setBalanceDraft(String(account.amount ?? 0));
                              setShowBalanceModal(true);
                            }}
                            className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-extrabold flex items-center gap-1.5 transition-colors"
                          >
                            <i className="ph-bold ph-pencil-simple"></i>
                            <span>Saldo aanpassen</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowAddItemModal(true)}
                            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold shadow-2xs flex items-center gap-1.5 transition-colors"
                          >
                            <i className="ph-bold ph-plus"></i>
                            <span>Nieuwe post</span>
                          </button>
                        </div>
                      </div>

                      {dueSinceUpdate && dueSinceUpdate.length > 0 && (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="text-amber-900">
                            <span className="font-black">🔔 Saldo-check:</span>{' '}
                            <span className="font-bold">{dueSinceUpdate.map(d => d.description).join(', ')}</span>{' '}
                            zijn gepasseerd sinds {lastUpdatedLabel || 'je laatste update'}.
                          </div>
                          <button
                            type="button"
                            disabled={savingSettings}
                            onClick={() => handleConfirmAccountBalance(account)}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 font-extrabold text-[11px] shrink-0"
                          >
                            ✓ Saldo klopt
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Subtabs + 31d / 62d toggle rechts */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-gray-100 bg-slate-50/70">
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        <button
                          type="button"
                          onClick={() => setDetailSubTab('chart')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shrink-0 ${
                            detailSubTab === 'chart' ? 'bg-slate-900 text-white shadow-2xs' : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-50'
                          }`}
                        >
                          <i className="ph-fill ph-chart-line"></i>
                          <span>Grafiek &amp; Verloop</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailSubTab('pattern')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shrink-0 ${
                            detailSubTab === 'pattern' ? 'bg-slate-900 text-white shadow-2xs' : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-50'
                          }`}
                        >
                          <i className="ph-fill ph-calendar-check"></i>
                          <span>Vaste posten ({accItems.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailSubTab('forecast')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shrink-0 ${
                            detailSubTab === 'forecast' ? 'bg-slate-900 text-white shadow-2xs' : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-50'
                          }`}
                        >
                          <i className="ph-fill ph-table"></i>
                          <span>Dagoverzicht</span>
                        </button>
                        {account.is_owner && (
                          <button
                            type="button"
                            onClick={() => setDetailSubTab('sharing')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shrink-0 ${
                              detailSubTab === 'sharing' ? 'bg-indigo-600 text-white shadow-2xs' : 'bg-white text-indigo-800 border border-indigo-200 hover:bg-indigo-50'
                            }`}
                          >
                            <i className="ph-fill ph-users"></i>
                            <span>Delen {(account.shared_members || []).length > 0 ? `(${account.shared_members.length})` : ''}</span>
                          </button>
                        )}
                      </div>

                      {/* 31d / 62d toggle */}
                      <div className="inline-flex rounded-xl p-0.5 bg-gray-200/70 text-[11px] font-black shrink-0">
                        <button
                          type="button"
                          onClick={() => setChartHorizonDays(31)}
                          className={`px-2.5 py-1 rounded-lg transition-all ${
                            chartHorizonDays === 31 ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500 hover:text-gray-700'
                          }`}
                        >
                          31d
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartHorizonDays(62)}
                          className={`px-2.5 py-1 rounded-lg transition-all ${
                            chartHorizonDays === 62 ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-500 hover:text-gray-700'
                          }`}
                        >
                          62d
                        </button>
                      </div>
                    </div>

                    {/* DEELTAB 1: Grafiek & Verloop + Komende posten preview */}
                    {detailSubTab === 'chart' && (
                      <div className="p-4 sm:p-5 space-y-5">
                        {model.nonMonthlyReservePerMonth > 0 && (
                          <div className="p-2.5 rounded-xl bg-purple-50 border border-purple-200 text-[11px] text-purple-800 font-bold">
                            💡 Kwartaal-/jaarkosten reservering: zet maandelijks {formatEur(model.nonMonthlyReservePerMonth)} opzij.
                          </div>
                        )}

                        {detailChartBundle && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-gray-500 font-semibold">
                                Verwacht saldo ({chartHorizonDays} dagen) t.o.v. veiligheidsbuffer ({isIncognito ? '€ •••' : formatEur(effBuffer)})
                              </span>
                              <span className={`px-2 py-0.5 rounded-full font-black ${
                                isSafe ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                              }`}>
                                {isSafe ? 'Veilig boven buffer' : 'Onder buffer'}
                              </span>
                            </div>
                            <div className="h-64 sm:h-72 w-full">
                              <Line
                                key={`${account.account_id}-${chartHorizonDays}-${isIncognito}`}
                                data={detailChartBundle.chartData}
                                plugins={[detailChartBundle.calloutPlugin]}
                                options={{
                                  responsive: true,
                                  maintainAspectRatio: false,
                                  layout: { padding: { top: 28, right: 12 } },
                                  interaction: { mode: 'index', intersect: false },
                                  plugins: {
                                    legend: { display: false },
                                    tooltip: {
                                      callbacks: {
                                        label: (ctx) => ` ${ctx.dataset.label}: ${isIncognito ? '€ •••' : formatEur(ctx.raw)}`,
                                        afterBody: (tooltipItems) => {
                                          if (isIncognito || !tooltipItems?.length) return [];
                                          const idx = tooltipItems[0].dataIndex;
                                          const row = detailChartBundle.rows[idx];
                                          const mItems = row?.matchingItems || [];
                                          if (mItems.length === 0) return [];
                                          return [
                                            '',
                                            ...mItems.map(it => {
                                              const prefix = it.item_type === 'TRANSFER' ? '⇄' : it.signed >= 0 ? '+' : '-';
                                              return `${prefix} ${it.description}: ${it.signed >= 0 ? '+' : '-'} ${formatEur(Math.abs(it.signed))}`;
                                            })
                                          ];
                                        }
                                      }
                                    }
                                  },
                                  scales: {
                                    y: {
                                      ticks: { callback: (val) => (isIncognito ? '•••' : `€${Number(val).toLocaleString('nl-BE')}`), font: { size: 11 } },
                                      grid: { color: 'rgba(148, 163, 184, 0.14)' }
                                    },
                                    x: { ticks: { maxTicksLimit: 9, font: { size: 10 } }, grid: { display: false } }
                                  }
                                }}
                              />
                            </div>
                          </div>
                        )}

                        {/* Komende posten (Volgende 30 dagen) — interne overboekingen neutraal blauw met ⇄ */}
                        <div className="pt-3 border-t border-gray-100 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <div>
                              <h4 className="text-xs sm:text-sm font-black text-gray-900">Komende posten</h4>
                              <p className="text-[11px] text-gray-400">Volgende 30 dagen</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setDetailSubTab('pattern')}
                              className="text-xs font-extrabold text-blue-600 hover:underline"
                            >
                              Bekijk alle {accItems.length} vaste posten →
                            </button>
                          </div>

                          {upcomingPreview.length === 0 ? (
                            <p className="text-xs text-gray-400 italic py-2">
                              Geen geplande posten in de komende 30 dagen op {account.name}.
                            </p>
                          ) : (
                            <div className="divide-y divide-gray-100">
                              {upcomingPreview.map((ev, idx) => {
                                const isTransfer = ev.item_type === 'TRANSFER';
                                const isInc = !isTransfer && ev.signed > 0;
                                return (
                                  <div key={`${ev.item_id}-${ev.t}-${idx}`} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                                    <div className="flex items-center gap-3 min-w-0">
                                      <span className="text-[11px] font-bold text-gray-400 w-24 shrink-0">
                                        Dag {ev.dayOfMonth} ({ev.dateLabel})
                                      </span>
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        {isTransfer && (
                                          <span className="text-blue-600 font-black text-sm shrink-0" title="Interne overboeking">⇄</span>
                                        )}
                                        <span className="font-bold text-gray-800 truncate">{ev.description}</span>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-4 shrink-0">
                                      <span className={`font-black privacy-blur ${
                                        isTransfer
                                          ? 'text-blue-600'
                                          : isInc
                                          ? 'text-emerald-600'
                                          : 'text-rose-600'
                                      }`}>
                                        {isIncognito ? '€ •••' : `${ev.signed >= 0 ? '+' : '-'} ${formatEur(Math.abs(ev.signed))}`}
                                        {isTransfer && <span className="ml-1 text-[11px]">⇄</span>}
                                      </span>
                                      <span className="hidden sm:inline-block text-[11px] font-semibold text-gray-400 w-28 text-right">
                                        {isTransfer ? 'Interne overboeking' : isInc ? 'Inkomst' : 'Vaste last'}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* DEELTAB 4: Partner Delen */}
                    {detailSubTab === 'sharing' && account.is_owner && (
                      <div className="p-4 sm:p-5 space-y-4 text-xs">
                        <div>
                          <h4 className="font-black text-indigo-950 text-sm">👥 Gemeenschappelijke rekening delen met partner</h4>
                          <p className="text-gray-500 mt-0.5">
                            Nodig je partner uit op basis van gebruikersnaam of e-mailadres. Na acceptatie zien jullie allebei het saldo, de grafiek en de vaste kosten van <strong>{account.name}</strong>.
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {(account.shared_members || []).length === 0 ? (
                            <span className="text-gray-500 bg-slate-50 px-3 py-2 rounded-xl border border-gray-200">
                              Nog persoonlijk — alleen voor jou zichtbaar.
                            </span>
                          ) : (
                            account.shared_members.map(m => (
                              <span key={m.member_id} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-900 border border-indigo-200 font-bold">
                                <span>{m.username} ({m.status === 'ACCEPTED' ? 'Actief' : m.status === 'PENDING' ? 'Uitgenodigd' : 'Geweigerd'})</span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveMember(m.member_id)}
                                  className="text-rose-600 hover:text-rose-800 font-black ml-1"
                                  title="Koppeling verwijderen"
                                >
                                  ✕
                                </button>
                              </span>
                            ))
                          )}
                        </div>

                        <form onSubmit={handleInvitePartner} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 max-w-md">
                          <input
                            type="text"
                            value={invitePartnerInput}
                            onChange={(e) => setInvitePartnerInput(e.target.value)}
                            placeholder="Gebruikersnaam of e-mail partner..."
                            className="flex-1 px-3 py-2 bg-slate-50 border border-indigo-200 rounded-xl font-semibold text-gray-900 outline-none"
                          />
                          <button
                            type="submit"
                            disabled={invitingPartner}
                            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl disabled:opacity-50"
                          >
                            {invitingPartner ? '...' : 'Uitnodigen'}
                          </button>
                        </form>
                      </div>
                    )}

                    {/* DEELTAB 2: Vaste Posten & Overschrijvingen (invoer via popup) */}
                    {detailSubTab === 'pattern' && (
                      <div className="p-4 sm:p-5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-gray-500">
                            Alle terugkerende kosten, inkomsten &amp; overschrijvingen op <strong>{account.name}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowAddItemModal(true)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shrink-0"
                          >
                            + Nieuwe post
                          </button>
                        </div>

                          {accItems.length === 0 ? (
                            <div className="p-6 text-center text-xs text-gray-500 border border-dashed border-gray-300 rounded-2xl">
                              Nog geen terugkerende kosten, inkomsten of overschrijvingen op <strong>{account.name}</strong>.
                            </div>
                          ) : (
                            <div className="overflow-x-auto rounded-xl border border-gray-200">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-slate-50 border-b border-gray-200 text-[11px] font-black uppercase text-gray-500">
                                  <tr>
                                    <th className="px-3 py-2.5">Dag &amp; Frequentie</th>
                                    <th className="px-3 py-2.5">Omschrijving &amp; Koppeling</th>
                                    <th className="px-3 py-2.5 text-right">Effect (€)</th>
                                    <th className="px-3 py-2.5 text-right">Reservering/mnd</th>
                                    <th className="px-3 py-2.5 text-center">Actief</th>
                                    <th className="px-3 py-2.5 text-right">Acties</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                  {accItems.map(it => {
                                    const isEditing = editingItemId === it.item_id;
                                    const signed = getSignedEffectForAccount(it, account.account_id);
                                    const isIncoming = signed > 0;
                                    const reserveM = getMonthlyReserveForItem(it, account.account_id);

                                    return (
                                      <tr key={it.item_id} className={!it.is_active ? 'opacity-50 bg-gray-50' : 'hover:bg-slate-50'}>
                                        <td className="px-3 py-2.5 font-bold text-gray-900">
                                          {isEditing ? (
                                            <div className="space-y-1">
                                              <div className="flex gap-1">
                                                <input
                                                  type="number"
                                                  min="1"
                                                  max="31"
                                                  value={editDraft.day_of_month}
                                                  onChange={(e) => setEditDraft(p => ({ ...p, day_of_month: e.target.value }))}
                                                  className="w-12 px-1.5 py-1 border border-gray-300 rounded-lg bg-white"
                                                />
                                                <select
                                                  value={editDraft.frequency || 'MONTHLY'}
                                                  onChange={(e) => setEditDraft(p => ({ ...p, frequency: e.target.value }))}
                                                  className="px-1.5 py-1 border border-gray-300 rounded-lg bg-white text-[11px]"
                                                >
                                                  <option value="MONTHLY">Mnd</option>
                                                  <option value="QUARTERLY">Kwrt</option>
                                                  <option value="SEMI_ANNUAL">Halfj</option>
                                                  <option value="ANNUAL">Jaar</option>
                                                </select>
                                              </div>
                                              {(editDraft.frequency || 'MONTHLY') !== 'MONTHLY' && (
                                                <select
                                                  value={editDraft.billing_month || 1}
                                                  onChange={(e) => setEditDraft(p => ({ ...p, billing_month: Number(e.target.value) }))}
                                                  className="w-full px-1.5 py-1 border border-gray-300 rounded-lg bg-white text-[11px]"
                                                >
                                                  {MONTH_NAMES_FULL.map((mName, mIdx) => (
                                                    <option key={mIdx + 1} value={mIdx + 1}>{mName}</option>
                                                  ))}
                                                </select>
                                              )}
                                            </div>
                                          ) : (
                                            <div>
                                              <span>Dag {it.day_of_month}</span>
                                              <span className="block text-[10px] text-gray-500">
                                                {FREQUENCY_LABELS[it.frequency] || 'Maandelijks'}
                                                {it.frequency !== 'MONTHLY' && it.billing_month ? ` (${MONTH_NAMES_SHORT[it.billing_month - 1]})` : ''}
                                              </span>
                                            </div>
                                          )}
                                        </td>
                                        <td className="px-3 py-2.5 font-bold text-gray-800">
                                          {isEditing ? (
                                            <div className="space-y-1.5">
                                              <input
                                                type="text"
                                                value={editDraft.description}
                                                onChange={(e) => setEditDraft(p => ({ ...p, description: e.target.value }))}
                                                className="w-full px-2 py-1 border border-gray-300 rounded-lg bg-white"
                                              />
                                              <div className="flex flex-wrap gap-1.5">
                                                <select
                                                  value={editDraft.item_type || 'EXPENSE'}
                                                  onChange={(e) => {
                                                    const nextType = e.target.value;
                                                    setEditDraft(p => ({
                                                      ...p,
                                                      item_type: nextType,
                                                      target_account_id: nextType === 'TRANSFER'
                                                        ? (p.target_account_id || otherAccounts[0]?.account_id || '')
                                                        : null
                                                    }));
                                                  }}
                                                  className="px-2 py-1 border border-gray-300 rounded-lg bg-white text-[11px] font-bold"
                                                >
                                                  <option value="EXPENSE">➖ Kost</option>
                                                  <option value="INCOME">➕ Inkomst</option>
                                                  <option value="TRANSFER" disabled={otherAccounts.length === 0}>🔁 Overschrijving</option>
                                                </select>

                                                {editDraft.item_type === 'TRANSFER' && (
                                                  <select
                                                    value={editDraft.target_account_id || ''}
                                                    onChange={(e) => setEditDraft(p => ({ ...p, target_account_id: Number(e.target.value) }))}
                                                    className="px-2 py-1 border border-indigo-300 rounded-lg bg-indigo-50 text-indigo-950 text-[11px] font-bold"
                                                  >
                                                    <option value="">Kies doelrekening...</option>
                                                    {accounts
                                                      .filter(a => a.account_id !== Number(editDraft.account_id || account.account_id))
                                                      .map(oa => (
                                                        <option key={oa.account_id} value={oa.account_id}>
                                                          → {oa.is_shared ? '👥 ' : ''}{oa.name}
                                                        </option>
                                                      ))}
                                                  </select>
                                                )}
                                              </div>
                                            </div>
                                          ) : (
                                            <div>
                                              <span>{it.description}</span>
                                              {it.item_type === 'TRANSFER' && (
                                                <span className={`block text-[10px] font-black mt-0.5 ${isIncoming ? 'text-emerald-700' : 'text-indigo-700'}`}>
                                                  {isIncoming
                                                    ? `↙ Overschrijving van ${it.source_account_name || 'andere rekening'}`
                                                    : `↗ Overschrijving naar ${it.target_account_name || 'andere rekening'}`}
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </td>
                                        <td className={`px-3 py-2.5 text-right font-black privacy-blur ${isIncoming ? 'text-emerald-700' : 'text-rose-700'}`}>
                                          {isEditing ? (
                                            <input
                                              type="number"
                                              step="0.01"
                                              value={editDraft.amount}
                                              onChange={(e) => setEditDraft(p => ({ ...p, amount: e.target.value }))}
                                              className="w-24 px-2 py-1 border rounded text-right text-gray-900"
                                            />
                                          ) : (
                                            isIncognito ? '€ •••' : `${isIncoming ? '+' : '-'}${formatEur(Math.abs(signed))}`
                                          )}
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-bold text-purple-700 privacy-blur">
                                          {reserveM > 0 ? (isIncognito ? '•••' : `${formatEur(reserveM)}/mnd`) : '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-center">
                                          <input
                                            type="checkbox"
                                            checked={it.is_active}
                                            onChange={() => handleToggleActive(it)}
                                            className="rounded text-blue-600 cursor-pointer"
                                          />
                                        </td>
                                        <td className="px-3 py-2.5 text-right">
                                          {isEditing ? (
                                            <div className="inline-flex gap-1">
                                              <button type="button" onClick={() => handleSaveEditItem(it.item_id)} className="px-2 py-1 bg-emerald-600 text-white rounded-lg font-bold">Opslaan</button>
                                              <button type="button" onClick={() => setEditingItemId(null)} className="px-2 py-1 bg-gray-100 text-gray-700 rounded-lg font-bold">✕</button>
                                            </div>
                                          ) : (
                                            <div className="inline-flex gap-1">
                                              <button
                                                type="button"
                                                onClick={() => { setEditingItemId(it.item_id); setEditDraft({ ...it }); }}
                                                className="px-2 py-1 bg-blue-50 text-blue-700 rounded-lg font-bold"
                                              >
                                                Bewerk
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleDeleteItem(it.item_id)}
                                                className="px-2 py-1 bg-red-50 text-red-700 rounded-lg font-bold"
                                                title="Verwijdert deze post (bij een overschrijving op beide rekeningen)"
                                              >
                                                <i className="ph-bold ph-trash"></i>
                                              </button>
                                            </div>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {detailSubTab === 'forecast' && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 border-b border-gray-200 text-[11px] font-black uppercase text-gray-500">
                              <tr>
                                <th className="px-3 py-2.5">Datum</th>
                                <th className="px-3 py-2.5">Omschrijving</th>
                                <th className="px-3 py-2.5 text-right">Uitgaand</th>
                                <th className="px-3 py-2.5 text-right">Inkomend</th>
                                <th className="px-3 py-2.5 text-right">Verwacht Saldo</th>
                                <th className="px-3 py-2.5 text-right">Min. Benodigd</th>
                                <th className="px-3 py-2.5 text-right">Vrij Besteedbaar</th>
                                <th className="px-3 py-2.5">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {model.visibleRows.map(r => (
                                <tr key={r.t} className={r.t === 0 ? 'bg-blue-50/70 font-bold' : r.netFlow !== 0 ? 'bg-slate-50/60' : ''}>
                                  <td className="px-3 py-2 font-black text-gray-900">{r.dateLabel}</td>
                                  <td className="px-3 py-2 text-gray-700 font-medium">{r.periodLabel || '—'}</td>
                                  <td className="px-3 py-2 text-right font-bold text-rose-700 privacy-blur">
                                    {r.expenses !== 0 ? (isIncognito ? '•••' : formatEur(r.expenses)) : '—'}
                                  </td>
                                  <td className="px-3 py-2 text-right font-bold text-emerald-700 privacy-blur">
                                    {r.income !== 0 ? (isIncognito ? '•••' : `+${formatEur(r.income)}`) : '—'}
                                  </td>
                                  <td className="px-3 py-2 text-right font-black text-gray-900 privacy-blur">
                                    {isIncognito ? '€ •••' : formatEur(r.expectedBalance)}
                                  </td>
                                  <td className="px-3 py-2 text-right font-bold text-amber-800 privacy-blur">
                                    {isIncognito ? '€ •••' : formatEur(r.minRequired)}
                                  </td>
                                  <td className={`px-3 py-2 text-right font-black privacy-blur ${r.safeToSpend >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                                    {isIncognito ? '€ •••' : formatEur(r.safeToSpend)}
                                  </td>
                                  <td className="px-3 py-2">
                                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                      r.status === 'Veilig' ? 'bg-emerald-100 text-emerald-800' : r.status === 'Onder buffer!' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'
                                    }`}>
                                      {r.status}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                  </div>
                );
              })()}
              {/* MODAL: Alle rekeningen vergelijken */}
              {showCompareModal && (
                <div
                  className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-5"
                  onClick={() => setShowCompareModal(false)}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="bg-white rounded-3xl max-w-4xl w-full max-h-[88vh] flex flex-col border border-gray-200 shadow-2xl overflow-hidden"
                  >
                    <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
                      <div>
                        <h3 className="text-base font-black text-gray-900">Alle {accounts.length} rekeningen vergelijken</h3>
                        <p className="text-xs text-gray-500">Klik op een rekening om direct de grafiek en posten te openen.</p>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-bold text-gray-500">Peildatum:</span>
                        <input
                          type="date"
                          value={simDateStr}
                          onChange={(e) => setSimDateStr(e.target.value)}
                          className="px-2.5 py-1.5 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                        />
                        <button
                          type="button"
                          onClick={() => setShowCompareModal(false)}
                          className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 font-bold text-sm"
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <div className="overflow-y-auto flex-1">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-gray-200 text-[10px] sm:text-[11px] font-black uppercase text-gray-500 sticky top-0 z-10">
                          <tr>
                            <th className="px-3 sm:px-4 py-2.5">Rekening</th>
                            <th className="md:hidden px-3 py-2.5 text-right">Vrij / Saldo</th>
                            <th className="hidden md:table-cell px-4 py-2.5 text-right">Saldo</th>
                            <th className="hidden md:table-cell px-4 py-2.5 text-right">Vrij Besteedbaar</th>
                            <th className="hidden md:table-cell px-4 py-2.5 text-right">Min. Nodig</th>
                            <th className="hidden lg:table-cell px-4 py-2.5 text-right">Laagste Dip</th>
                            <th className="hidden md:table-cell px-4 py-2.5 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {pinnedModels.map(m => renderAccountRow(m, true))}
                          {otherModels.length > 0 && (
                            <>
                              <tr className="bg-slate-50/80">
                                <td colSpan={6} className="px-4 py-2 text-[11px] font-bold text-gray-500">
                                  Overige rekeningen ({otherModels.length}) — Totaal {isIncognito ? '€ •••' : formatEur(otherBalanceTotal)}
                                </td>
                              </tr>
                              {otherModels.map(m => renderAccountRow(m, false))}
                            </>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
            );
          })()}

          {/* ==================== TAB 3: REKENINGEN (MOCKUP 3) ==================== */}
          {activeTab === 'accounts' && (
            <BudgetAccountsTab
              accounts={accounts}
              overviewStats={overviewStats}
              onAccountsChanged={fetchCashflowData}
            />
          )}
        </div>
      </div>

      {/* POPUP MODAL 1: Saldo Aanpassen */}
      {showBalanceModal && selectedAccountModel && (() => {
        const { account, effBuffer } = selectedAccountModel;
        const lastUpdatedLabel = account.balance_updated_at
          ? new Date(account.balance_updated_at).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' })
          : null;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
            onClick={() => setShowBalanceModal(false)}
          >
            <form
              onSubmit={handleSaveAccountSettings}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 border border-gray-200 shadow-2xl space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div>
                  <h3 className="text-base font-black text-gray-900">💶 Saldo aanpassen</h3>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    {account.name}{lastUpdatedLabel ? ` · laatst bijgewerkt op ${lastUpdatedLabel}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBalanceModal(false)}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 font-bold text-sm"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Actueel saldo op {account.name} (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    autoFocus
                    value={balanceDraft}
                    onChange={(e) => setBalanceDraft(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-gray-300 rounded-xl font-black text-base text-gray-900 outline-none focus:border-blue-500"
                  />
                </div>

                <div className="px-3.5 py-2.5 bg-slate-50 border border-gray-200 rounded-xl flex items-center justify-between gap-2">
                  <div>
                    <span className="block text-[10px] font-bold uppercase text-gray-400">Ingestelde Veiligheidsbuffer</span>
                    <span className="font-black text-amber-800 text-sm privacy-blur">
                      {isIncognito ? '€ •••' : formatEur(effBuffer)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBalanceModal(false);
                      handleSelectTab('accounts');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-extrabold shrink-0"
                  >
                    Buffer aanpassen →
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowBalanceModal(false)}
                  className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold"
                >
                  Annuleren
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black shadow-xs disabled:opacity-50"
                >
                  {savingSettings ? 'Opslaan...' : 'Saldo Opslaan'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* POPUP MODAL 2: Nieuwe Vaste Post / Overschrijving Toevoegen */}
      {showAddItemModal && selectedAccountModel && (() => {
        const { account } = selectedAccountModel;
        const otherAccounts = accounts.filter(a => a.account_id !== account.account_id);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
            onClick={() => setShowAddItemModal(false)}
          >
            <form
              onSubmit={handleAddItem}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 border border-gray-200 shadow-2xl space-y-4 text-xs max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <div>
                  <h3 className="text-base font-black text-gray-900">➕ Nieuwe Vaste Post of Overschrijving</h3>
                  <p className="text-[11px] text-gray-500 mt-0.5">Rekening: <strong>{account.name}</strong></p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddItemModal(false)}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 font-bold text-sm"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Type</label>
                    <select
                      value={newType}
                      onChange={(e) => setNewType(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                    >
                      <option value="EXPENSE">➖ Vaste Kost</option>
                      <option value="INCOME">➕ Vaste Inkomst</option>
                      <option value="TRANSFER" disabled={otherAccounts.length === 0}>
                        🔁 Overschrijving naar andere rekening
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Frequentie</label>
                    <select
                      value={newFreq}
                      onChange={(e) => setNewFreq(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                    >
                      <option value="MONTHLY">Maandelijks</option>
                      <option value="QUARTERLY">Per kwartaal</option>
                      <option value="SEMI_ANNUAL">Halfjaarlijks</option>
                      <option value="ANNUAL">Jaarlijks</option>
                    </select>
                  </div>
                </div>

                {newType === 'TRANSFER' && (
                  <div>
                    <label className="block font-bold text-indigo-800 mb-1">Naar Rekening *</label>
                    <select
                      value={newTargetAccountId}
                      onChange={(e) => setNewTargetAccountId(e.target.value)}
                      className="w-full px-3 py-2 bg-indigo-50/50 border border-indigo-300 rounded-xl font-bold text-indigo-950"
                    >
                      {otherAccounts.map(oa => (
                        <option key={oa.account_id} value={oa.account_id}>
                          {oa.is_shared ? '👥 ' : ''}{oa.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Dag van de maand (1–31)</label>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={newDay}
                      onChange={(e) => setNewDay(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                    />
                  </div>

                  {newFreq !== 'MONTHLY' ? (
                    <div>
                      <label className="block font-bold text-gray-700 mb-1">Betaalmaand</label>
                      <select
                        value={newBillingMonth}
                        onChange={(e) => setNewBillingMonth(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                      >
                        {MONTH_NAMES_FULL.map((mName, mIdx) => (
                          <option key={mIdx + 1} value={mIdx + 1}>{mName}</option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block font-bold text-gray-700 mb-1">Bedrag (€) *</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={newAmount}
                        onChange={(e) => setNewAmount(e.target.value)}
                        placeholder="bv. 350.00"
                        className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-black text-gray-900"
                      />
                    </div>
                  )}
                </div>

                {newFreq !== 'MONTHLY' && (
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Bedrag (€) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={newAmount}
                      onChange={(e) => setNewAmount(e.target.value)}
                      placeholder="bv. 350.00"
                      className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-black text-gray-900"
                    />
                  </div>
                )}

                <div>
                  <label className="block font-bold text-gray-700 mb-1">Omschrijving *</label>
                  <input
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder={newType === 'TRANSFER' ? 'bv. Maandelijkse bijdrage gemeenschappelijk of sparen' : 'bv. Loon, Afbetaling lening, Autoverzekering...'}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-semibold text-gray-900"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowAddItemModal(false)}
                  className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold"
                >
                  Annuleren
                </button>
                <button
                  type="submit"
                  disabled={addingItem}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-xs disabled:opacity-50"
                >
                  {addingItem ? 'Opslaan...' : '+ Toevoegen'}
                </button>
              </div>
            </form>
          </div>
        );
      })()}
      {/* POPUP MODAL 3: Interactieve Budget Onboarding Wizard (opent bij 'Hoe werkt Budget?' of voor nieuwe gebruikers) */}
      <BudgetOnboardingWizard
        isOpen={showOnboardingCard}
        onClose={dismissOnboarding}
        accounts={accounts}
        items={items}
        onDataChanged={fetchCashflowData}
        onNavigateTab={handleSelectTab}
      />
    </div>
  );
};

export default CashflowBudgetPage;
