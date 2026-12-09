import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Line, Doughnut } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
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

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, ArcElement, Title, Tooltip, Legend, Filler);

const MONTH_NAMES_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const MONTH_NAMES_FULL = ['Januari', 'Februari', 'Maart', 'April', 'Mei', 'Juni', 'Juli', 'Augustus', 'September', 'Oktober', 'November', 'December'];

const PURPOSE_META = {
  INVESTING: { label: 'Beleggen', color: '#2563EB', badge: 'bg-blue-50 text-blue-800 border-blue-200' },
  EMERGENCY_BUFFER: { label: 'Noodbuffer', color: '#10B981', badge: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  DAILY_EXPENSES: { label: 'Dagelijkse Uitgaven', color: '#F59E0B', badge: 'bg-amber-50 text-amber-900 border-amber-200' },
  SAVINGS_GOAL: { label: 'Spaardoel', color: '#8B5CF6', badge: 'bg-purple-50 text-purple-800 border-purple-200' }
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

  const HORIZON = 62;
  const rows = [];
  for (let t = 0; t <= HORIZON; t++) {
    const d = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate() + t);
    const matching = t === 0 ? [] : activeItems.filter(it => doesItemOccurOnDate(it, d));

    let expenses = 0;
    let income = 0;
    const labels = [];
    matching.forEach(it => {
      const signed = getSignedEffectForAccount(it, accountId);
      if (signed > 0) income += signed;
      else expenses += signed;

      const freqTag = it.frequency !== 'MONTHLY' ? ` [${FREQUENCY_LABELS[it.frequency]?.split(' ')[0]}]` : '';
      if (it.item_type === 'TRANSFER') {
        const dirLabel = signed > 0
          ? `↙ Van ${it.source_account_name || 'andere rekening'}`
          : `↗ Naar ${it.target_account_name || 'andere rekening'}`;
        labels.push(`${dirLabel} (${it.description})${freqTag}`);
      } else {
        labels.push(`${it.description}${freqTag}`);
      }
    });

    const netFlow = +(income + expenses).toFixed(2);
    const expectedBalance = t === 0
      ? +startBal.toFixed(2)
      : +(rows[t - 1].expectedBalance + netFlow).toFixed(2);

    const dateLabel = `${d.getDate()} ${MONTH_NAMES_SHORT[d.getMonth()]}`;
    rows.push({
      t,
      dateObj: d,
      dateLabel,
      dayOfMonth: d.getDate(),
      periodLabel: t === 0 ? 'Vandaag (startpunt)' : labels.join(', '),
      expenses: +expenses.toFixed(2),
      income: +income.toFixed(2),
      netFlow,
      expectedBalance,
      minRequired: buf,
      safeToSpend: 0,
      status: 'Veilig'
    });
  }

  rows[HORIZON].minRequired = +buf.toFixed(2);
  for (let t = HORIZON - 1; t >= 0; t--) {
    rows[t].minRequired = +Math.max(buf, rows[t + 1].minRequired - rows[t + 1].netFlow).toFixed(2);
  }

  for (let t = 0; t <= HORIZON; t++) {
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

  return {
    visibleRows,
    todayRow,
    lowestRow,
    monthlyIncomeAvg: +monthlyIncomeAvg.toFixed(2),
    monthlyExpenseAvg: +monthlyExpenseAvg.toFixed(2),
    monthlyNetCashflow: +(monthlyIncomeAvg - monthlyExpenseAvg).toFixed(2),
    nonMonthlyReservePerMonth: +nonMonthlyReservePerMonth.toFixed(2)
  };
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
  const [bufferDraft, setBufferDraft] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Detail subtab binnen opengeklikte rekening
  const [detailSubTab, setDetailSubTab] = useState('pattern');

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

  // Gemeenschappelijke rekening aanmaken / Partner uitnodigen
  const [showCreateSharedModal, setShowCreateSharedModal] = useState(false);
  const [sharedAccName, setSharedAccName] = useState('Gemeenschappelijke Rekening');
  const [sharedAccAmount, setSharedAccAmount] = useState('0');
  const [sharedAccBuffer, setSharedAccBuffer] = useState('500');
  const [sharedPartnerIdent, setSharedPartnerIdent] = useState('');
  const [creatingShared, setCreatingShared] = useState(false);

  const [invitePartnerInput, setInvitePartnerInput] = useState('');
  const [invitingPartner, setInvitingPartner] = useState(false);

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
      setBufferDraft(String(acc.safety_buffer ?? 0));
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
      const effBuffer = isExpanded && bufferDraft !== '' ? parseFloat(bufferDraft) || 0 : acc.safety_buffer;
      const model = compute62DayHorizonForAccount({
        accountId: acc.account_id,
        startDateObj,
        currentBalance: effBalance,
        safetyBuffer: effBuffer,
        items: accItems
      });
      return {
        account: acc,
        items: accItems,
        effBalance,
        effBuffer,
        model
      };
    });
  }, [accounts, items, expandedAccountId, balanceDraft, bufferDraft, startDateObj]);

  const selectedAccountModel = useMemo(
    () => accountModels.find(m => m.account.account_id === expandedAccountId) || accountModels[0] || null,
    [accountModels, expandedAccountId]
  );

  const overviewStats = useMemo(() => {
    const totalCash = accounts.reduce((s, a) => s + Number(a.amount || 0), 0);
    const totalBuffers = accounts.reduce((s, a) => s + Number(a.safety_buffer || 0), 0);
    const totalMonthlyReserve = accountModels.reduce((s, m) => s + Number(m.model.nonMonthlyReservePerMonth || 0), 0);
    const totalSafeToday = accountModels.reduce((s, m) => s + Math.max(0, Number(m.model.todayRow?.safeToSpend || 0)), 0);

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

    return { totalCash, totalBuffers, totalMonthlyReserve, totalSafeToday, slices };
  }, [accounts, accountModels, overviewGroupBy]);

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
        safety_buffer: Number(bufferDraft || 0),
        account_balance: balanceDraft !== '' ? Number(balanceDraft) : undefined
      });
      toast.success(`Saldo & veiligheidsbuffer voor "${selectedAccountModel.account.name}" opgeslagen!`);
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon instellingen niet opslaan.');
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
      toast.success(newType === 'TRANSFER' ? 'Overschrijving tussen beide rekeningen toegevoegd!' : 'Vaste post toegevoegd!');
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
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon post niet bijwerken.');
    }
  };

  const handleDeleteItem = async (itemId) => {
    try {
      await http.delete(`/cashflow/items/${itemId}`);
      toast.success('Post verwijderd.');
      await fetchCashflowData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon post niet verwijderen.');
    }
  };

  const handleCreateSharedAccount = async (e) => {
    e.preventDefault();
    if (!sharedAccName.trim()) {
      toast.error('Vul een naam in voor de gemeenschappelijke rekening.');
      return;
    }
    setCreatingShared(true);
    try {
      const res = await http.post('/cashflow/shared/create-account', {
        name: sharedAccName.trim(),
        amount: Number(sharedAccAmount || 0),
        safety_buffer: Number(sharedAccBuffer || 0),
        partner_identifier: sharedPartnerIdent.trim()
      });
      toast.success(res.data?.message || 'Gemeenschappelijke rekening aangemaakt!');
      setShowCreateSharedModal(false);
      setSharedPartnerIdent('');
      window.dispatchEvent(new Event('balanceUpdated'));
      await fetchCashflowData();
      if (res.data?.account_id) {
        setExpandedAccountId(Number(res.data.account_id));
        setActiveTab('cashflow');
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon gemeenschappelijke rekening niet aanmaken.');
    } finally {
      setCreatingShared(false);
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

  const detailChartData = useMemo(() => {
    if (!selectedAccountModel) return null;
    const rows = selectedAccountModel.model.visibleRows;
    return {
      labels: rows.map(r => (r.t === 0 ? `Vandaag (${r.dateLabel})` : r.dateLabel)),
      datasets: [
        {
          label: 'Verwacht Saldo (€)',
          data: rows.map(r => r.expectedBalance),
          borderColor: '#2563EB',
          backgroundColor: 'rgba(37, 99, 235, 0.10)',
          borderWidth: 2.5,
          pointRadius: 2.5,
          tension: 0.25,
          fill: true
        },
        {
          label: 'Min. Benodigd Saldo (incl. buffer)',
          data: rows.map(r => r.minRequired),
          borderColor: '#F59E0B',
          borderWidth: 2,
          borderDash: [6, 4],
          pointRadius: 0,
          tension: 0.15,
          fill: false
        },
        {
          label: 'Vaste Veiligheidsbuffer (€)',
          data: rows.map(() => Math.max(0, selectedAccountModel.effBuffer)),
          borderColor: '#EF4444',
          borderWidth: 1.5,
          borderDash: [3, 3],
          pointRadius: 0,
          fill: false
        }
      ]
    };
  }, [selectedAccountModel]);

  const BUDGET_TABS = [
    { id: 'overview', label: 'Overzicht', icon: 'ph-chart-pie-slice', badge: null },
    { id: 'cashflow', label: 'Cashflow (62d)', icon: 'ph-wave-sine', badge: null },
    { id: 'accounts', label: 'Rekeningen & Buffers', icon: 'ph-bank', badge: accounts.length }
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
        {/* Linkse Zijkolom (Desktop) */}
        <aside className="hidden md:flex flex-col w-52 lg:w-56 shrink-0 sticky top-14 h-[calc(100vh-4.8rem)] max-h-[calc(100vh-4.8rem)] justify-between -ml-1 lg:-ml-2 pb-1">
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

            <div className="pt-3 mt-2 border-t border-gray-200/80">
              <button
                type="button"
                onClick={() => setShowCreateSharedModal(true)}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-xs font-black transition-all"
              >
                <span>👥 + Gemeenschappelijke</span>
              </button>
            </div>
          </div>

          <div className="shrink-0 mt-auto pt-2 border-t border-gray-200/80 space-y-1.5 pb-1">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Status</span>
              <DataStatusIndicator />
            </div>
          </div>
        </aside>

        {/* Mobiele Horizontale Navigatiebalk */}
        <div className="md:hidden w-full bg-white p-2 rounded-2xl border border-gray-200 shadow-2xs flex items-center gap-1.5">
          {BUDGET_TABS.map(tab => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
                  isActive ? 'bg-blue-600 text-white font-black shadow-2xs' : 'bg-gray-100 text-gray-700'
                }`}
              >
                <i className={`ph-fill ${tab.icon}`}></i>
                <span>{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setShowCreateSharedModal(true)}
            className="px-2.5 py-2 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-black shrink-0"
          >
            👥 +
          </button>
        </div>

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

          {/* ==================== TAB 1: OVERZICHT (COMMON) ==================== */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs">
                  <span className="text-[11px] font-bold uppercase text-gray-400 block">Totaal Cash (Alle Rekeningen)</span>
                  <span className="text-2xl font-black text-gray-900 privacy-blur block mt-1">
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.totalCash)}
                  </span>
                  <span className="text-[11px] text-gray-500">{accounts.length} rekeningen (eigen + gedeeld)</span>
                </div>

                <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs">
                  <span className="text-[11px] font-bold uppercase text-gray-400 block">Vaste Veiligheidsbuffers</span>
                  <span className="text-2xl font-black text-amber-700 privacy-blur block mt-1">
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.totalBuffers)}
                  </span>
                  <span className="text-[11px] text-gray-500">Minimaal gereserveerd op rekeningen</span>
                </div>

                <div className="bg-white rounded-2xl p-4 border border-emerald-200 bg-emerald-50/40 shadow-2xs">
                  <span className="text-[11px] font-bold uppercase text-emerald-800 block">Vrij Besteedbaar Vandaag</span>
                  <span className="text-2xl font-black text-emerald-700 privacy-blur block mt-1">
                    {isIncognito ? '€ •••••' : formatEur(overviewStats.totalSafeToday)}
                  </span>
                  <span className="text-[11px] text-emerald-800">Boven alle komende vaste lasten &amp; buffers</span>
                </div>

                <div className="bg-white rounded-2xl p-4 border border-purple-200 bg-purple-50/40 shadow-2xs">
                  <span className="text-[11px] font-bold uppercase text-purple-800 block">Kwartaal/Jaar Reservering</span>
                  <span className="text-2xl font-black text-purple-800 privacy-blur block mt-1">
                    {isIncognito ? '€ •••' : `${formatEur(overviewStats.totalMonthlyReserve)}/mnd`}
                  </span>
                  <span className="text-[11px] text-purple-700">Maandelijks spaarbedrag voor niet-maandelijkse kosten</span>
                </div>
              </div>

              <div className="bg-white rounded-2xl p-5 border border-gray-200 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
                  <div>
                    <h2 className="text-base font-black text-gray-900">Verdeling van jouw Totale Cash</h2>
                    <p className="text-xs text-gray-500">Bekijk hoe je cash verdeeld is over eigen &amp; gemeenschappelijke rekeningen of per doel.</p>
                  </div>
                  <div className="inline-flex rounded-xl p-1 bg-slate-100 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setOverviewGroupBy('account')}
                      className={`px-3 py-1 rounded-lg transition-all ${overviewGroupBy === 'account' ? 'bg-slate-900 text-white font-black' : 'text-gray-600'}`}
                    >
                      🏦 Per Rekening
                    </button>
                    <button
                      type="button"
                      onClick={() => setOverviewGroupBy('purpose')}
                      className={`px-3 py-1 rounded-lg transition-all ${overviewGroupBy === 'purpose' ? 'bg-slate-900 text-white font-black' : 'text-gray-600'}`}
                    >
                      🎯 Per Doel
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                  <div className="lg:col-span-5 h-64 flex items-center justify-center">
                    {overviewStats.slices.length > 0 ? (
                      <Doughnut
                        data={overviewDonutData}
                        options={{
                          responsive: true,
                          maintainAspectRatio: false,
                          cutout: '70%',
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
                    ) : (
                      <span className="text-xs text-gray-400 font-semibold">Nog geen cashrekeningen met saldo &gt; € 0</span>
                    )}
                  </div>

                  <div className="lg:col-span-7 space-y-2">
                    {overviewStats.slices.map(s => {
                      const pct = overviewStats.totalCash > 0 ? (s.value / overviewStats.totalCash) * 100 : 0;
                      return (
                        <div
                          key={s.key}
                          onClick={() => {
                            if (overviewGroupBy === 'account') {
                              setExpandedAccountId(Number(s.key));
                              setActiveTab('cashflow');
                            }
                          }}
                          className={`flex items-center justify-between p-3 rounded-xl border border-gray-100 hover:bg-slate-50 transition-colors ${
                            overviewGroupBy === 'account' ? 'cursor-pointer' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: s.color }}></span>
                            <div className="min-w-0">
                              <div className="text-xs font-black text-gray-900 truncate">{s.label}</div>
                              {s.purposeLabel && <div className="text-[10px] font-semibold text-gray-500">{s.purposeLabel}</div>}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-xs font-black text-gray-900 privacy-blur">
                              {isIncognito ? '€ •••' : formatEur(s.value)}
                            </div>
                            <div className="text-[10px] font-bold text-gray-500">{pct.toFixed(1)}%</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== TAB 2: CASHFLOW (TABEL + OPENKLIKKEN) ==================== */}
          {activeTab === 'cashflow' && (
            <div className="space-y-5">
              <div className="bg-white rounded-2xl border border-gray-200 shadow-2xs overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base sm:text-lg font-black text-gray-900">
                      Cashflow per Rekening (62-Dagen Horizon)
                    </h2>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Klik op een rekening om de 31-dagen grafiek, vaste kosten, overschrijvingen &amp; partnerdeling te beheren.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-bold text-gray-500">Peildatum:</span>
                    <input
                      type="date"
                      value={simDateStr}
                      onChange={(e) => setSimDateStr(e.target.value)}
                      className="px-2.5 py-1.5 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-gray-200 text-[11px] font-black uppercase text-gray-500">
                      <tr>
                        <th className="px-4 py-3">Rekening</th>
                        <th className="px-4 py-3 text-right">Huidig Saldo</th>
                        <th className="px-4 py-3 text-right">Vrij Besteedbaar Vandaag</th>
                        <th className="px-4 py-3 text-right">Min. Benodigd Vandaag</th>
                        <th className="px-4 py-3 text-right">Laagste Dip (31d)</th>
                        <th className="px-4 py-3 text-center">Status</th>
                        <th className="px-4 py-3 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {accountModels.map(({ account, effBalance, effBuffer, model, items: accItems }) => {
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
                            onClick={() => setExpandedAccountId(account.account_id)}
                            className={`cursor-pointer transition-colors ${isOpen ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                          >
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className={`text-xs font-black ${isOpen ? 'text-blue-600' : 'text-gray-400'}`}>
                                  {isOpen ? '▼' : '▶'}
                                </span>
                                <div>
                                  <div className="font-black text-gray-900 flex items-center gap-1.5 flex-wrap">
                                    <span>{account.name}</span>
                                    {account.is_shared && (
                                      <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-black">
                                        👥 Gedeeld
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${pMeta.badge}`}>
                                      {pMeta.label}
                                    </span>
                                    <span className="text-[10px] text-gray-400 font-semibold">
                                      {accItems.length} {accItems.length === 1 ? 'post' : 'posten'}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right font-black text-gray-900 privacy-blur">
                              {isIncognito ? '€ •••' : formatEur(effBalance)}
                            </td>
                            <td className={`px-4 py-3 text-right font-black privacy-blur ${safe >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                              {isIncognito ? '€ •••' : formatEur(safe)}
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-amber-800 privacy-blur">
                              {isIncognito ? '€ •••' : formatEur(minReq)}
                              <span className="block text-[10px] text-gray-400 font-medium">incl. buffer {formatEur(effBuffer)}</span>
                            </td>
                            <td className={`px-4 py-3 text-right font-bold privacy-blur ${lowBal < effBuffer ? 'text-rose-600' : 'text-gray-800'}`}>
                              {isIncognito ? '€ •••' : formatEur(lowBal)}
                              <span className="block text-[10px] text-gray-400 font-medium">op {lowDate}</span>
                            </td>
                            <td className="px-4 py-3 text-center">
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
                            <td className="px-4 py-3 text-right">
                              <span className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold ${
                                isOpen ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'
                              }`}>
                                {isOpen ? 'Geopend' : 'Openen'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* OPENGEKLIKT REKENING DETAILPANEEL */}
              {selectedAccountModel && (() => {
                const { account, items: accItems, model, effBuffer } = selectedAccountModel;
                const safeToday = model.todayRow?.safeToSpend || 0;
                const isSafe = safeToday >= 0 && (model.todayRow?.expectedBalance || 0) >= effBuffer;
                const otherAccounts = accounts.filter(a => a.account_id !== account.account_id);

                return (
                  <div className="space-y-5 animate-fade-in">
                    {/* Detail Header + Saldo/Buffer + Partner Delen */}
                    <div className="bg-white rounded-2xl p-4 sm:p-5 border-2 border-blue-200 shadow-xs space-y-4">
                      <form onSubmit={handleSaveAccountSettings} className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-base font-black text-gray-900">
                                🏦 {account.name} — Cashflow Detail
                              </h3>
                              {account.is_shared && (
                                <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black">
                                  👥 Gedeeld (Eigenaar: {account.owner_username})
                                </span>
                              )}
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                isSafe ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                              }`}>
                                Vrij besteedbaar vandaag: {isIncognito ? '€ •••' : formatEur(safeToday)}
                              </span>
                            </div>
                            {model.nonMonthlyReservePerMonth > 0 && (
                              <p className="text-[11px] text-purple-700 font-bold mt-1">
                                💡 Kwartaal-/jaarkosten reservering: zet maandelijks {formatEur(model.nonMonthlyReservePerMonth)} opzij (binnen 62 dagen reserveert het algoritme het volledige bedrag).
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
                          <div>
                            <label className="block font-bold text-gray-600 mb-1">Huidig Saldo van {account.name} (€)</label>
                            <input
                              type="number"
                              step="0.01"
                              value={balanceDraft}
                              onChange={(e) => setBalanceDraft(e.target.value)}
                              className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-black text-gray-900"
                            />
                          </div>
                          <div>
                            <label className="block font-bold text-gray-600 mb-1">Vaste Veiligheidsbuffer (€)</label>
                            <input
                              type="number"
                              step="10"
                              min="0"
                              value={bufferDraft}
                              onChange={(e) => setBufferDraft(e.target.value)}
                              className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-black text-gray-900"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={savingSettings}
                            className="py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <i className="ph-bold ph-floppy-disk"></i>
                            <span>{savingSettings ? 'Opslaan...' : 'Saldo & Buffer Opslaan'}</span>
                          </button>
                        </div>
                      </form>

                      {/* Koppel / Partner Delen sectie */}
                      {account.is_owner && (
                        <div className="pt-3 border-t border-gray-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-black text-indigo-950">👥 Gedeeld met partner:</span>
                            {(account.shared_members || []).length === 0 ? (
                              <span className="text-gray-500">Nog persoonlijk (alleen voor jou zichtbaar)</span>
                            ) : (
                              account.shared_members.map(m => (
                                <span key={m.member_id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 font-bold text-[11px]">
                                  <span>{m.username} ({m.status === 'ACCEPTED' ? 'Actief' : m.status === 'PENDING' ? 'Uitgenodigd' : 'Geweigerd'})</span>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveMember(m.member_id)}
                                    className="text-rose-600 hover:text-rose-800 font-black"
                                    title="Koppeling verwijderen"
                                  >
                                    ✕
                                  </button>
                                </span>
                              ))
                            )}
                          </div>
                          <form onSubmit={handleInvitePartner} className="flex items-center gap-2 shrink-0">
                            <input
                              type="text"
                              value={invitePartnerInput}
                              onChange={(e) => setInvitePartnerInput(e.target.value)}
                              placeholder="Gebruikersnaam of e-mail partner..."
                              className="px-3 py-1.5 bg-slate-50 border border-indigo-200 rounded-xl font-semibold text-gray-900 outline-none w-56"
                            />
                            <button
                              type="submit"
                              disabled={invitingPartner}
                              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl disabled:opacity-50"
                            >
                              {invitingPartner ? '...' : 'Uitnodigen'}
                            </button>
                          </form>
                        </div>
                      )}
                    </div>

                    {/* 31-Dagen Grafiek */}
                    {detailChartData && (
                      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-2xs space-y-2">
                        <h4 className="text-sm font-black text-gray-900">
                          31-Dagen Saldo- &amp; Bufferverloop ({account.name})
                        </h4>
                        <div className="h-64 w-full">
                          <Line
                            data={detailChartData}
                            options={{
                              responsive: true,
                              maintainAspectRatio: false,
                              interaction: { mode: 'index', intersect: false },
                              plugins: {
                                legend: { position: 'top', labels: { boxWidth: 12, font: { size: 11, weight: 'bold' } } },
                                tooltip: {
                                  callbacks: {
                                    label: (ctx) => ` ${ctx.dataset.label}: ${isIncognito ? '€ •••' : formatEur(ctx.raw)}`
                                  }
                                }
                              },
                              scales: {
                                y: {
                                  ticks: { callback: (val) => (isIncognito ? '•••' : `€${Number(val).toLocaleString('nl-BE')}`), font: { size: 11 } },
                                  grid: { color: 'rgba(148, 163, 184, 0.15)' }
                                },
                                x: { ticks: { maxTicksLimit: 11, font: { size: 10 } }, grid: { display: false } }
                              }
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Subtabs: Terugkerende Posten & Overschrijvingen + 31-Dagen Tabel */}
                    <div className="bg-white rounded-2xl border border-gray-200 shadow-2xs overflow-hidden">
                      <div className="flex items-center gap-2 p-3 border-b border-gray-100 bg-slate-50/70">
                        <button
                          type="button"
                          onClick={() => setDetailSubTab('pattern')}
                          className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 ${
                            detailSubTab === 'pattern' ? 'bg-slate-900 text-white' : 'bg-white text-gray-700 border border-gray-200'
                          }`}
                        >
                          <i className="ph-fill ph-calendar-check"></i>
                          <span>Posten &amp; Overschrijvingen ({accItems.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailSubTab('forecast')}
                          className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 ${
                            detailSubTab === 'forecast' ? 'bg-slate-900 text-white' : 'bg-white text-gray-700 border border-gray-200'
                          }`}
                        >
                          <i className="ph-fill ph-table"></i>
                          <span>31-Dagen Prognose Tabel</span>
                        </button>
                      </div>

                      {detailSubTab === 'pattern' && (
                        <div className="p-4 sm:p-5 space-y-4">
                          <form onSubmit={handleAddItem} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                              <div className="sm:col-span-3">
                                <label className="block font-bold text-gray-600 mb-1">Type</label>
                                <select
                                  value={newType}
                                  onChange={(e) => setNewType(e.target.value)}
                                  className="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                                >
                                  <option value="EXPENSE">➖ Vaste Kost</option>
                                  <option value="INCOME">➕ Vaste Inkomst</option>
                                  <option value="TRANSFER" disabled={otherAccounts.length === 0}>
                                    🔁 Overschrijving naar andere rekening
                                  </option>
                                </select>
                              </div>

                              {newType === 'TRANSFER' && (
                                <div className="sm:col-span-3">
                                  <label className="block font-bold text-indigo-800 mb-1">Naar Rekening *</label>
                                  <select
                                    value={newTargetAccountId}
                                    onChange={(e) => setNewTargetAccountId(e.target.value)}
                                    className="w-full px-2.5 py-2 bg-white border border-indigo-300 rounded-xl font-bold text-indigo-950"
                                  >
                                    {otherAccounts.map(oa => (
                                      <option key={oa.account_id} value={oa.account_id}>
                                        {oa.is_shared ? '👥 ' : ''}{oa.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}

                              <div className="sm:col-span-2">
                                <label className="block font-bold text-gray-600 mb-1">Frequentie</label>
                                <select
                                  value={newFreq}
                                  onChange={(e) => setNewFreq(e.target.value)}
                                  className="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                                >
                                  <option value="MONTHLY">Maandelijks</option>
                                  <option value="QUARTERLY">Per kwartaal</option>
                                  <option value="SEMI_ANNUAL">Halfjaarlijks</option>
                                  <option value="ANNUAL">Jaarlijks</option>
                                </select>
                              </div>

                              {newFreq !== 'MONTHLY' && (
                                <div className="sm:col-span-2">
                                  <label className="block font-bold text-gray-600 mb-1">Betaalmaand</label>
                                  <select
                                    value={newBillingMonth}
                                    onChange={(e) => setNewBillingMonth(e.target.value)}
                                    className="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                                  >
                                    {MONTH_NAMES_FULL.map((mName, mIdx) => (
                                      <option key={mIdx + 1} value={mIdx + 1}>{mName}</option>
                                    ))}
                                  </select>
                                </div>
                              )}

                              <div className="sm:col-span-2">
                                <label className="block font-bold text-gray-600 mb-1">Dag (1–31)</label>
                                <input
                                  type="number"
                                  min="1"
                                  max="31"
                                  value={newDay}
                                  onChange={(e) => setNewDay(e.target.value)}
                                  className="w-full px-2.5 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                              <div className="sm:col-span-7">
                                <label className="block font-bold text-gray-600 mb-1">Omschrijving</label>
                                <input
                                  type="text"
                                  value={newDesc}
                                  onChange={(e) => setNewDesc(e.target.value)}
                                  placeholder={newType === 'TRANSFER' ? 'bv. Maandelijkse bijdrage gemeenschappelijk of sparen' : 'bv. Loon, Afbetaling lening, Autoverzekering...'}
                                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-semibold text-gray-900"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <label className="block font-bold text-gray-600 mb-1">Bedrag (€)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0.01"
                                  value={newAmount}
                                  onChange={(e) => setNewAmount(e.target.value)}
                                  placeholder="bv. 350.00"
                                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-black text-gray-900"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <button
                                  type="submit"
                                  disabled={addingItem}
                                  className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl shadow-2xs disabled:opacity-50"
                                >
                                  {addingItem ? '...' : '+ Toevoegen'}
                                </button>
                              </div>
                            </div>
                          </form>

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
                  </div>
                );
              })()}
            </div>
          )}

          {/* ==================== TAB 3: REKENINGEN & BUFFERS ==================== */}
          {activeTab === 'accounts' && (
            <BudgetAccountsTab
              accounts={accounts}
              onAccountsChanged={fetchCashflowData}
            />
          )}
        </div>
      </div>

      {/* Modal: Nieuwe Gemeenschappelijke Rekening Aanmaken + Partner Uitnodigen */}
      {showCreateSharedModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <form onSubmit={handleCreateSharedAccount} className="bg-white rounded-3xl max-w-md w-full p-6 border border-gray-200 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-base font-black text-gray-900">👥 Nieuwe Gemeenschappelijke Rekening</h3>
              <button type="button" onClick={() => setShowCreateSharedModal(false)} className="text-gray-400 hover:text-gray-700 font-bold text-sm">✕</button>
            </div>
            <p className="text-gray-600 leading-relaxed">
              Maak een gedeelde rekening aan voor jullie vaste gezamenlijke kosten (huur/lening, boodschappen, energie). Beide partners kunnen hier vanaf hun persoonlijke rekening geld naartoe overschrijven.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Naam van de rekening *</label>
                <input
                  type="text"
                  value={sharedAccName}
                  onChange={(e) => setSharedAccName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Huidig Saldo (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={sharedAccAmount}
                    onChange={(e) => setSharedAccAmount(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Veiligheidsbuffer (€)</label>
                  <input
                    type="number"
                    step="10"
                    min="0"
                    value={sharedAccBuffer}
                    onChange={(e) => setSharedAccBuffer(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Partner direct uitnodigen (gebruikersnaam of e-mail)</label>
                <input
                  type="text"
                  value={sharedPartnerIdent}
                  onChange={(e) => setSharedPartnerIdent(e.target.value)}
                  placeholder="optioneel — bv. partner@email.be"
                  className="w-full px-3 py-2 bg-slate-50 border border-indigo-200 rounded-xl font-semibold text-gray-900"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowCreateSharedModal(false)}
                className="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 font-bold"
              >
                Annuleren
              </button>
              <button
                type="submit"
                disabled={creatingShared}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black disabled:opacity-50"
              >
                {creatingShared ? 'Aanmaken...' : 'Aanmaken & Uitnodigen'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default CashflowBudgetPage;
