import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import http from '../../http-common';
import { useIncognito } from '../../hooks/useIncognito';

const PURPOSE_OPTIONS = [
  { id: 'INVESTING', label: '📈 Beleggen (Beschikbaar)', defaultInvestable: true, badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  { id: 'EMERGENCY_BUFFER', label: '🛡️ Noodbuffer (Niet beleggen)', defaultInvestable: false, badgeClass: 'bg-amber-100 text-amber-900 border-amber-200' },
  { id: 'SAVINGS_GOAL', label: '🏦 Spaardoel (Niet beleggen)', defaultInvestable: false, badgeClass: 'bg-blue-100 text-blue-800 border-blue-200' },
  { id: 'DAILY_EXPENSES', label: '💳 Dagelijkse Uitgaven (Niet beleggen)', defaultInvestable: false, badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' }
];

const HeaderBalanceDisplay = () => {
  const [balance, setBalance] = useState(0); // Belegbaar cash
  const [totalAllCash, setTotalAllCash] = useState(0); // Alle cash samen incl. noodbuffer/spaarrekening
  const [investedValue, setInvestedValue] = useState(0);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [brokerCash, setBrokerCash] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newAccName, setNewAccName] = useState('');
  const [newAccAmount, setNewAccAmount] = useState('');
  const [newAccPurpose, setNewAccPurpose] = useState('EMERGENCY_BUFFER');
  const [newAccInclude, setNewAccInclude] = useState(false);
  const [newAccBufferMode, setNewAccBufferMode] = useState('MULTIPLIER'); // 'MULTIPLIER' | 'FIXED'
  const [newAccMonthlyExpenses, setNewAccMonthlyExpenses] = useState('1500');
  const [newAccBufferMonths, setNewAccBufferMonths] = useState('6');
  const [newAccFixedBuffer, setNewAccFixedBuffer] = useState('5000');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const isIncognito = useIncognito();
  const userRole = localStorage.getItem('role') || 'user';
  const isDemo = userRole === 'demo';

  // Haal belegd vermogen op (som van alle holdings)
  const fetchInvestedValue = useCallback(async () => {
    try {
      const res = await http.get('/portfolio/holdings');
      if (Array.isArray(res.data)) {
        const sum = res.data.reduce((acc, h) => acc + (Number(h.value) || 0), 0);
        setInvestedValue(sum);
      }
    } catch (err) {
      console.warn('Kon belegd vermogen niet ophalen:', err);
    }
  }, []);

  // Haal live broker cash saldi op
  const fetchBrokerCash = useCallback(async () => {
    try {
      const res = await http.get('/balance/available/broker-cash');
      if (res.data) {
        setBrokerCash(res.data);
        return res.data;
      }
    } catch (err) {
      console.warn('Kon broker cash niet ophalen:', err);
    }
    return null;
  }, []);

  const fetchLatestBalanceOnly = useCallback(async () => {
    try {
      const balRes = await http.get('/balance/available/latest-balance');
      setBalance(balRes.data?.totalAmount || 0);
      setTotalAllCash(balRes.data?.totalAllCash ?? balRes.data?.totalAmount ?? 0);
    } catch (err) {
      console.error("Failed to fetch available balance:", err);
    }
  }, []);

  useEffect(() => {
    fetchLatestBalanceOnly();
    fetchInvestedValue();
  }, [fetchLatestBalanceOnly, fetchInvestedValue]);

  useEffect(() => {
    const handleRefresh = () => {
      fetchLatestBalanceOnly();
      fetchInvestedValue();
    };
    window.addEventListener('availableBalanceUpdated', handleRefresh);
    window.addEventListener('portfolioDataUpdated', handleRefresh);
    return () => {
      window.removeEventListener('availableBalanceUpdated', handleRefresh);
      window.removeEventListener('portfolioDataUpdated', handleRefresh);
    };
  }, [fetchLatestBalanceOnly, fetchInvestedValue]);

  const handleDoubleClick = async () => {
    if (isDemo) return;
    try {
      const [accRes, cashRes] = await Promise.all([
        http.get('/balance/available/accounts'),
        fetchBrokerCash()
      ]);
      const list = accRes.data?.accounts || [];
      setAccounts(list.map(a => {
        if (a.balance_type_id === 1 && cashRes?.suggestedBalances?.[1] !== undefined) {
          return { ...a, amount: cashRes.suggestedBalances[1] };
        }
        if (a.balance_type_id === 2 && cashRes?.suggestedBalances?.[2] !== undefined) {
          return { ...a, amount: cashRes.suggestedBalances[2] };
        }
        return a;
      }));
      setShowUpdateModal(true);
    } catch (err) {
      console.error('Fout bij openen saldo modal:', err);
    }
  };

  const handleCloseModal = () => {
    setShowUpdateModal(false);
    setShowAddForm(false);
    setError('');
  };

  const handleAccountFieldChange = (accountId, field, value) => {
    setAccounts(prev => prev.map(acc => {
      if (acc.account_id !== accountId) return acc;
      const updated = { ...acc, [field]: value };
      if (field === 'purpose') {
        const opt = PURPOSE_OPTIONS.find(o => o.id === value);
        if (opt) updated.include_in_investable = opt.defaultInvestable;
      }
      return updated;
    }));
  };

  const handleAddNewAccount = async (e) => {
    e.preventDefault();
    if (!newAccName.trim()) {
      setError('Geef een naam op voor deze rekening of buffer.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const hasBuf = newAccPurpose === 'EMERGENCY_BUFFER' || newAccPurpose === 'DAILY_EXPENSES';
      const res = await http.post('/balance/available/accounts', {
        name: newAccName.trim(),
        amount: parseFloat(newAccAmount || 0) || 0,
        purpose: newAccPurpose,
        include_in_investable: newAccInclude,
        buffer_mode: hasBuf ? newAccBufferMode : 'MULTIPLIER',
        monthly_fixed_expenses: hasBuf && newAccBufferMode === 'MULTIPLIER' ? (parseFloat(newAccMonthlyExpenses || 0) || 0) : 0,
        buffer_months: hasBuf && newAccBufferMode === 'MULTIPLIER' ? (parseInt(newAccBufferMonths || 6, 10) || 6) : 6,
        fixed_buffer_amount: hasBuf && newAccBufferMode === 'FIXED' ? (parseFloat(newAccFixedBuffer || 0) || 0) : 0
      });
      setAccounts(res.data?.accounts || []);
      setNewAccName('');
      setNewAccAmount('');
      setShowAddForm(false);
      await fetchLatestBalanceOnly();
      window.dispatchEvent(new Event('availableBalanceUpdated'));
    } catch (err) {
      setError(err.response?.data?.message || 'Kon nieuwe rekening niet toevoegen.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAccount = async (accountId) => {
    if (!window.confirm('Weet je zeker dat je deze cash-rekening wilt verwijderen?')) return;
    setLoading(true);
    try {
      const res = await http.delete(`/balance/available/accounts/${accountId}`);
      setAccounts(res.data?.accounts || []);
      await fetchLatestBalanceOnly();
      window.dispatchEvent(new Event('availableBalanceUpdated'));
    } catch (err) {
      setError(err.response?.data?.message || 'Kon rekening niet verwijderen.');
    } finally {
      setLoading(false);
    }
  };

  // Bereken live totalen in de modal (exacte globale buffer- vs. belegbaar-regel)
  const getAccountRequiredBuffer = (a) => {
    const hasBuf = a.purpose === 'EMERGENCY_BUFFER' || a.purpose === 'DAILY_EXPENSES';
    const mode = (a.buffer_mode || 'MULTIPLIER').toUpperCase();
    const fixedVal = parseFloat(a.fixed_buffer_amount) || 0;
    const mExp = parseFloat(a.monthly_fixed_expenses) || 0;
    const mMonths = parseInt(a.buffer_months, 10) || 6;
    if (!hasBuf && fixedVal <= 0 && mExp <= 0) return 0;
    return mode === 'FIXED' ? Math.max(0, fixedVal) : Math.max(0, mExp * mMonths);
  };

  const modalAllCashTotal = accounts.reduce((sum, a) => sum + (parseFloat(a.amount) || 0), 0);
  const modalEligibleCashPool = accounts.reduce((sum, a) => {
    const hasBuf = a.purpose === 'EMERGENCY_BUFFER' || a.purpose === 'DAILY_EXPENSES' || getAccountRequiredBuffer(a) > 0;
    return (a.include_in_investable || hasBuf) ? sum + (parseFloat(a.amount) || 0) : sum;
  }, 0);
  const modalTotalRequiredBuffers = accounts.reduce((sum, a) => {
    const hasBuf = a.purpose === 'EMERGENCY_BUFFER' || a.purpose === 'DAILY_EXPENSES' || getAccountRequiredBuffer(a) > 0;
    return (a.include_in_investable || hasBuf) ? sum + getAccountRequiredBuffer(a) : sum;
  }, 0);
  const modalInvestableTotal = Math.max(0, +(modalEligibleCashPool - modalTotalRequiredBuffers).toFixed(2));
  const modalBufferShortfall = Math.max(0, +(modalTotalRequiredBuffers - modalEligibleCashPool).toFixed(2));
  const modalBufferTotal = modalTotalRequiredBuffers > 0 ? modalTotalRequiredBuffers : (modalAllCashTotal - modalInvestableTotal);

  const handleSubmitUpdate = async () => {
    setLoading(true);
    setError('');
    try {
      await http.put('/balance/available/accounts/bulk', {
        accounts: accounts.map(a => ({
          ...a,
          amount: parseFloat(a.amount) || 0,
          buffer_mode: a.buffer_mode || 'MULTIPLIER',
          monthly_fixed_expenses: parseFloat(a.monthly_fixed_expenses) || 0,
          buffer_months: parseInt(a.buffer_months, 10) || 6,
          fixed_buffer_amount: parseFloat(a.fixed_buffer_amount) || 0
        }))
      });
      handleCloseModal();
      await fetchLatestBalanceOnly();
      window.dispatchEvent(new Event('availableBalanceUpdated'));
    } catch (err) {
      console.error('Fout bij bijwerken vermogen:', err);
      setError('Fout bij het bijwerken. Probeer opnieuw.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Desktop Layout: Belegd en Beschikbaar naast elkaar met labels */}
      <div className="hidden sm:flex items-center gap-2 sm:gap-3.5 select-none">
        {/* Belegd vermogen */}
        <div className="text-left">
          <span className="text-[10px] sm:text-xs font-semibold text-gray-400 uppercase tracking-wider block">Belegd</span>
          <p className="text-sm md:text-base font-black text-gray-900 privacy-blur leading-tight">
            {isIncognito ? '€ ••••••' : `€${investedValue.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
        </div>

        <div className="h-6 w-px bg-gray-200"></div>

        {/* Beschikbaar Saldo */}
        <div
          onDoubleClick={handleDoubleClick}
          onClick={handleDoubleClick}
          className={`${isDemo ? '' : 'cursor-pointer'} select-none`}
          title={isDemo ? '' : `Belegbaar cash: €${balance.toFixed(2)} | Totaal incl. buffers/spaarrekening: €${totalAllCash.toFixed(2)} (Klik om rekeningen & noodbuffer te beheren)`}
        >
          <span className="text-[10px] sm:text-xs font-semibold text-gray-400 uppercase tracking-wider block">
            Belegbaar Cash
          </span>
          <p className="text-sm md:text-base font-black text-emerald-600 privacy-blur leading-tight">
            {isIncognito ? '€ ••••••' : `€${balance.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
        </div>
      </div>

      {/* Mobiel / GSM Layout: Boven elkaar en ZONDER de woorden Belegd/Beschikbaar */}
      <div
        onDoubleClick={handleDoubleClick}
        onClick={handleDoubleClick}
        className="flex sm:hidden flex-col items-end justify-center select-none cursor-pointer leading-tight py-0.5 px-0.5"
        title="Tik om beschikbaar vermogen aan te passen"
      >
        <span className="text-xs font-black text-gray-900 privacy-blur leading-none">
          {isIncognito ? '€ ••••••' : `€${investedValue.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </span>
        <span className="text-xs font-black text-emerald-600 privacy-blur leading-none mt-1">
          {isIncognito ? '€ ••••••' : `€${balance.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </span>
      </div>

      {/* Modal voor Cash Rekeningen, Doelen & Noodbuffer */}
      {showUpdateModal && createPortal(
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-2xl w-full max-w-2xl border border-gray-100 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3 border-b pb-3">
              <div>
                <h3 className="text-lg font-black text-gray-900">Cash Rekeningen, Doelen &amp; Noodbuffer</h3>
                <p className="text-xs text-gray-500">
                  Voeg al je rekeningen toe (incl. spaarrekening) en bepaal per item of het beschikbaar is om te beleggen of gereserveerd blijft als noodbuffer.
                </p>
              </div>
              <button onClick={handleCloseModal} className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-600 flex items-center justify-center font-bold shrink-0">
                ✕
              </button>
            </div>

            {error && <p className="text-rose-600 text-xs font-semibold mb-3 p-2 bg-rose-50 rounded-lg">{error}</p>}

            {/* Live Totalen Banner: Totaal alle rekeningen vs. Noodbuffer/Spaar vs. Belegbaar */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl">
                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider block">Totaal Alle Rekeningen</span>
                <span className="text-base font-black text-gray-900">
                  € {modalAllCashTotal.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl">
                <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">🛡️ Vereiste Buffers Samen</span>
                <span className="text-base font-black text-amber-900">
                  € {modalBufferTotal.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl">
                <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider block">📈 Netto Belegbaar Cash</span>
                <span className="text-base font-black text-emerald-700">
                  € {modalInvestableTotal.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {modalBufferShortfall > 0 ? (
              <div className="p-3 mb-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-bold">
                ⚠️ <strong>Buffertekort van € {modalBufferShortfall.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}:</strong>{' '}
                Je totale meerekenende cash (€ {modalEligibleCashPool.toLocaleString('nl-BE', { minimumFractionDigits: 2 })}) is lager dan je vereiste buffers (€ {modalTotalRequiredBuffers.toLocaleString('nl-BE', { minimumFractionDigits: 2 })}). Vul dit aan door te sparen of maak € {modalBufferShortfall.toLocaleString('nl-BE', { minimumFractionDigits: 2 })} vrij door aandelen te verkopen.
              </div>
            ) : modalTotalRequiredBuffers > 0 && (
              <div className="p-2.5 mb-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-[11px] text-emerald-900 font-bold">
                ✓ <strong>Buffers gewaarborgd:</strong> Je totale cash (€ {modalEligibleCashPool.toLocaleString('nl-BE', { minimumFractionDigits: 2 })}) dekt je vereiste buffers (€ {modalTotalRequiredBuffers.toLocaleString('nl-BE', { minimumFractionDigits: 2 })}), dus er hoeft niets verkocht te worden. Overschot beschikbaar om te beleggen: <strong>€ {modalInvestableTotal.toLocaleString('nl-BE', { minimumFractionDigits: 2 })}</strong>.
              </div>
            )}

            {/* Knop om nieuw cash-item toe te voegen */}
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-black text-gray-700 uppercase tracking-wider">Jouw Cash Rekeningen ({accounts.length})</span>
              <button
                type="button"
                onClick={() => setShowAddForm(v => !v)}
                className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-black transition-colors"
              >
                {showAddForm ? 'Sluiten ✕' : '+ Nieuwe Rekening / Buffer'}
              </button>
            </div>

            {showAddForm && (
              <form onSubmit={handleAddNewAccount} className="p-4 mb-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Naam rekening / pot:</label>
                    <input
                      type="text"
                      value={newAccName}
                      onChange={(e) => setNewAccName(e.target.value)}
                      placeholder="bv. Spaarrekening Belfius"
                      className="w-full px-3 py-1.5 bg-white border border-indigo-300 rounded-xl font-bold text-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Huidig Saldo (€):</label>
                    <input
                      type="number"
                      step="0.01"
                      value={newAccAmount}
                      onChange={(e) => setNewAccAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-3 py-1.5 bg-white border border-indigo-300 rounded-xl font-bold text-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Doel van deze cash:</label>
                    <select
                      value={newAccPurpose}
                      onChange={(e) => {
                        const p = e.target.value;
                        setNewAccPurpose(p);
                        const opt = PURPOSE_OPTIONS.find(o => o.id === p);
                        if (opt) setNewAccInclude(opt.defaultInvestable);
                      }}
                      className="w-full px-2.5 py-1.5 bg-white border border-indigo-300 rounded-xl font-bold text-gray-900"
                    >
                      {PURPOSE_OPTIONS.map(o => (
                        <option key={o.id} value={o.id}>{o.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {(newAccPurpose === 'EMERGENCY_BUFFER' || newAccPurpose === 'DAILY_EXPENSES') && (
                  <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-900">Buffer berekening:</span>
                      <div className="inline-flex rounded-lg bg-white p-0.5 border border-amber-200">
                        <button
                          type="button"
                          onClick={() => setNewAccBufferMode('MULTIPLIER')}
                          className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${newAccBufferMode === 'MULTIPLIER' ? 'bg-amber-500 text-white' : 'text-amber-900'}`}
                        >
                          Maanden × Bedrag
                        </button>
                        <button
                          type="button"
                          onClick={() => setNewAccBufferMode('FIXED')}
                          className={`px-2 py-0.5 rounded-md font-bold text-[11px] ${newAccBufferMode === 'FIXED' ? 'bg-amber-500 text-white' : 'text-amber-900'}`}
                        >
                          Vast Bedrag (€)
                        </button>
                      </div>
                    </div>

                    {newAccBufferMode === 'MULTIPLIER' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-bold text-amber-900 mb-1">Vaste maandelijkse kosten (€/mnd):</label>
                          <input
                            type="number"
                            step="50"
                            value={newAccMonthlyExpenses}
                            onChange={(e) => setNewAccMonthlyExpenses(e.target.value)}
                            className="w-full px-2.5 py-1 bg-white border border-amber-300 rounded-lg font-bold text-gray-900"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-amber-900 mb-1">Aantal maanden buffer (bv. 1× of 6×):</label>
                          <input
                            type="number"
                            min="1"
                            max="36"
                            value={newAccBufferMonths}
                            onChange={(e) => setNewAccBufferMonths(e.target.value)}
                            className="w-full px-2.5 py-1 bg-white border border-amber-300 rounded-lg font-bold text-gray-900"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block font-bold text-amber-900 mb-1">Vast vereist bufferbedrag (€):</label>
                        <input
                          type="number"
                          step="100"
                          value={newAccFixedBuffer}
                          onChange={(e) => setNewAccFixedBuffer(e.target.value)}
                          className="w-full px-2.5 py-1 bg-white border border-amber-300 rounded-lg font-bold text-gray-900"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <label className="inline-flex items-center gap-2 font-bold text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAccInclude}
                      onChange={(e) => setNewAccInclude(e.target.checked)}
                      className="w-4 h-4 text-emerald-600 rounded"
                    />
                    <span>Telt mee voor beschikbaar investeringsbedrag</span>
                  </label>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl shadow-xs"
                  >
                    Toevoegen
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-3">
              {accounts.map(acc => {
                const isBroker = Boolean(acc.is_auto_broker);
                const hasBufferSection = acc.purpose === 'EMERGENCY_BUFFER' || acc.purpose === 'DAILY_EXPENSES';
                const accBufMode = (acc.buffer_mode || 'MULTIPLIER').toUpperCase();
                const reqBuffer = getAccountRequiredBuffer(acc);
                const bufferPct = reqBuffer > 0 ? Math.min(100, Math.round((Number(acc.amount || 0) / reqBuffer) * 100)) : 0;
                const diffFromReq = +(Number(acc.amount || 0) - reqBuffer).toFixed(2);

                return (
                  <div
                    key={acc.account_id}
                    className={`p-3.5 rounded-2xl border space-y-2.5 ${
                      acc.include_in_investable
                        ? 'bg-emerald-50/40 border-emerald-200'
                        : 'bg-amber-50/40 border-amber-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={acc.name}
                          readOnly={isBroker}
                          onChange={(e) => handleAccountFieldChange(acc.account_id, 'name', e.target.value)}
                          className={`text-xs font-black px-2 py-1 rounded-lg border ${
                            isBroker ? 'bg-transparent border-transparent text-emerald-950' : 'bg-white border-gray-200 text-gray-900'
                          }`}
                        />
                        {isBroker && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                            🔒 Auto Broker
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-gray-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(acc.include_in_investable)}
                            onChange={(e) => handleAccountFieldChange(acc.account_id, 'include_in_investable', e.target.checked)}
                            className="w-3.5 h-3.5 text-emerald-600 rounded"
                          />
                          <span>Belegbaar</span>
                        </label>
                        {!isBroker && (
                          <button
                            type="button"
                            onClick={() => handleDeleteAccount(acc.account_id)}
                            className="text-rose-500 hover:text-rose-700 text-xs font-bold px-1.5"
                            title="Verwijder rekening"
                          >
                            🗑️
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-gray-400 font-bold text-xs">€</span>
                        <input
                          type="number"
                          step="0.01"
                          readOnly={isBroker}
                          disabled={isBroker}
                          className={`block w-full pl-8 pr-3 py-1.5 rounded-xl text-xs border font-bold ${
                            isBroker
                              ? 'bg-emerald-100/40 border-emerald-200 text-emerald-950 cursor-not-allowed'
                              : 'bg-white border-gray-200 text-gray-900'
                          }`}
                          value={acc.amount}
                          onChange={(e) => !isBroker && handleAccountFieldChange(acc.account_id, 'amount', e.target.value)}
                        />
                      </div>

                      <select
                        value={acc.purpose}
                        onChange={(e) => handleAccountFieldChange(acc.account_id, 'purpose', e.target.value)}
                        className="px-2.5 py-1.5 bg-white border border-gray-200 rounded-xl text-xs font-bold text-gray-800"
                      >
                        {PURPOSE_OPTIONS.map(o => (
                          <option key={o.id} value={o.id}>{o.label}</option>
                        ))}
                      </select>
                    </div>

                    {/* Buffer instelling: x maanden vaste kosten OF vast bedrag */}
                    {hasBufferSection && (
                      <div className="p-2.5 rounded-xl bg-white border border-amber-200 space-y-2 text-[11px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-amber-900">Bufferdoel:</span>
                          <div className="inline-flex rounded-lg bg-amber-50 p-0.5 border border-amber-200">
                            <button
                              type="button"
                              onClick={() => handleAccountFieldChange(acc.account_id, 'buffer_mode', 'MULTIPLIER')}
                              className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${accBufMode === 'MULTIPLIER' ? 'bg-amber-500 text-white' : 'text-amber-900'}`}
                            >
                              Maanden × Bedrag
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAccountFieldChange(acc.account_id, 'buffer_mode', 'FIXED')}
                              className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${accBufMode === 'FIXED' ? 'bg-amber-500 text-white' : 'text-amber-900'}`}
                            >
                              Vast Bedrag (€)
                            </button>
                          </div>
                        </div>

                        {accBufMode === 'MULTIPLIER' ? (
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <span className="text-gray-500 font-bold block">Vaste kosten / maand (€):</span>
                              <input
                                type="number"
                                step="50"
                                value={acc.monthly_fixed_expenses || ''}
                                onChange={(e) => handleAccountFieldChange(acc.account_id, 'monthly_fixed_expenses', e.target.value)}
                                placeholder="bv. 1500"
                                className="w-full mt-0.5 px-2 py-1 bg-amber-50/40 border border-amber-200 rounded-lg font-bold text-gray-900"
                              />
                            </div>
                            <div>
                              <span className="text-gray-500 font-bold block">Aantal maanden (bv. 1× of 6×):</span>
                              <input
                                type="number"
                                min="1"
                                max="36"
                                value={acc.buffer_months || 6}
                                onChange={(e) => handleAccountFieldChange(acc.account_id, 'buffer_months', e.target.value)}
                                className="w-full mt-0.5 px-2 py-1 bg-amber-50/40 border border-amber-200 rounded-lg font-bold text-gray-900"
                              />
                            </div>
                          </div>
                        ) : (
                          <div>
                            <span className="text-gray-500 font-bold block">Vast vereist bufferbedrag (€):</span>
                            <input
                              type="number"
                              step="100"
                              value={acc.fixed_buffer_amount || ''}
                              onChange={(e) => handleAccountFieldChange(acc.account_id, 'fixed_buffer_amount', e.target.value)}
                              placeholder="bv. 5000"
                              className="w-full mt-0.5 px-2 py-1 bg-amber-50/40 border border-amber-200 rounded-lg font-bold text-gray-900"
                            />
                          </div>
                        )}

                        {reqBuffer > 0 && (
                          <div>
                            <div className="flex items-center justify-between font-bold mb-1">
                              <span className="text-amber-900">
                                Vereist: €{reqBuffer.toLocaleString('nl-BE')}
                              </span>
                              <span className={diffFromReq >= 0 ? 'text-emerald-700' : 'text-amber-700'}>
                                {diffFromReq >= 0
                                  ? `✓ Overschot: +€${diffFromReq.toLocaleString('nl-BE')} (telt bij belegbaar!)`
                                  : `${bufferPct}% (tekort op rekening: -€${Math.abs(diffFromReq).toLocaleString('nl-BE')})`}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${diffFromReq >= 0 ? 'bg-emerald-500' : 'bg-amber-500'}`}
                                style={{ width: `${bufferPct}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t pt-4">
              <button onClick={handleCloseModal} className="px-4 py-2.5 bg-gray-100 text-gray-700 text-xs font-bold rounded-xl hover:bg-gray-200 transition-colors">
                Annuleren
              </button>
              <button onClick={handleSubmitUpdate} disabled={loading} className="px-5 py-2.5 bg-indigo-600 text-white text-xs font-extrabold rounded-xl hover:bg-indigo-700 transition-all disabled:opacity-50 shadow-md">
                {loading ? 'Bezig...' : 'Alle Rekeningen Opslaan'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default HeaderBalanceDisplay;
