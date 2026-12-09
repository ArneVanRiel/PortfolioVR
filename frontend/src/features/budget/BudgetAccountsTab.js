import React, { useState, useEffect } from 'react';
import http from '../../http-common';
import toast from 'react-hot-toast';
import { useIncognito } from '../../hooks/useIncognito';

const PURPOSE_OPTIONS = [
  { id: 'INVESTING', label: '📈 Beleggen (Beschikbaar)', defaultInvestable: true, badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  { id: 'EMERGENCY_BUFFER', label: '🛡️ Noodbuffer', defaultInvestable: false, badgeClass: 'bg-amber-100 text-amber-900 border-amber-200' },
  { id: 'DAILY_EXPENSES', label: '💳 Dagelijkse Uitgaven', defaultInvestable: false, badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
  { id: 'SAVINGS_GOAL', label: '🏦 Spaardoel (Niet beleggen)', defaultInvestable: false, badgeClass: 'bg-blue-100 text-blue-800 border-blue-200' }
];

const formatEur = (val) => {
  const num = Number(val || 0);
  return new Intl.NumberFormat('nl-BE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(num);
};

const getAccountRequiredBuffer = (a) => {
  const hasBuf = a.purpose === 'EMERGENCY_BUFFER' || a.purpose === 'DAILY_EXPENSES';
  const mode = (a.buffer_mode || 'MULTIPLIER').toUpperCase();
  const fixedVal = parseFloat(a.fixed_buffer_amount) || 0;
  const mExp = parseFloat(a.monthly_fixed_expenses) || 0;
  const mMonths = parseInt(a.buffer_months, 10) || 6;
  if (!hasBuf && fixedVal <= 0 && mExp <= 0) return 0;
  return mode === 'FIXED' ? Math.max(0, fixedVal) : Math.max(0, mExp * mMonths);
};

const BudgetAccountsTab = ({ accounts = [], onAccountsChanged }) => {
  const isIncognito = useIncognito();
  const [draftAccounts, setDraftAccounts] = useState([]);
  const [savingBulk, setSavingBulk] = useState(false);

  // Nieuw rekening formulier (eigen of gemeenschappelijk)
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAmount, setNewAmount] = useState('0');
  const [newPurpose, setNewPurpose] = useState('DAILY_EXPENSES');
  const [newInclude, setNewInclude] = useState(false);
  const [newBufferMode, setNewBufferMode] = useState('MULTIPLIER');
  const [newMonthlyExpenses, setNewMonthlyExpenses] = useState('1500');
  const [newBufferMonths, setNewBufferMonths] = useState('1');
  const [newFixedBuffer, setNewFixedBuffer] = useState('500');
  const [newPartnerIdent, setNewPartnerIdent] = useState('');
  const [addingAccount, setAddingAccount] = useState(false);

  // Partner uitnodigen op bestaande rekening
  const [inviteInputs, setInviteInputs] = useState({});
  const [invitingAccId, setInvitingAccId] = useState(null);

  useEffect(() => {
    setDraftAccounts(accounts.map(a => ({ ...a })));
  }, [accounts]);

  const ownAccounts = draftAccounts.filter(a => a.is_owner !== false);
  const sharedFromPartnerAccounts = draftAccounts.filter(a => a.is_owner === false);

  // Globale netto-bufferberekening op eigen rekeningen (exact gelijk aan backend formatCashAccountsSummary)
  const allCashTotal = ownAccounts.reduce((sum, a) => sum + (parseFloat(a.amount) || 0), 0);
  const eligibleCashPool = ownAccounts.reduce((sum, a) => {
    const hasBuf = a.purpose === 'EMERGENCY_BUFFER' || a.purpose === 'DAILY_EXPENSES' || getAccountRequiredBuffer(a) > 0;
    return (a.include_in_investable || hasBuf) ? sum + (parseFloat(a.amount) || 0) : sum;
  }, 0);
  const totalRequiredBuffers = ownAccounts.reduce((sum, a) => {
    const hasBuf = a.purpose === 'EMERGENCY_BUFFER' || a.purpose === 'DAILY_EXPENSES' || getAccountRequiredBuffer(a) > 0;
    return (a.include_in_investable || hasBuf) ? sum + getAccountRequiredBuffer(a) : sum;
  }, 0);
  const investableTotal = Math.max(0, +(eligibleCashPool - totalRequiredBuffers).toFixed(2));
  const bufferShortfall = Math.max(0, +(totalRequiredBuffers - eligibleCashPool).toFixed(2));

  const updateDraft = (accountId, field, value) => {
    setDraftAccounts(prev => prev.map(a => {
      if (a.account_id !== accountId) return a;
      const updated = { ...a, [field]: value };
      if (field === 'purpose') {
        const opt = PURPOSE_OPTIONS.find(o => o.id === value);
        if (opt) updated.include_in_investable = opt.defaultInvestable;
      }
      return updated;
    }));
  };

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    if (!newName.trim()) {
      toast.error('Vul een naam in voor de rekening.');
      return;
    }
    setAddingAccount(true);
    try {
      const hasBuf = newPurpose === 'EMERGENCY_BUFFER' || newPurpose === 'DAILY_EXPENSES';
      const saveRes = await http.post('/balance/available/accounts', {
        name: newName.trim(),
        amount: parseFloat(newAmount) || 0,
        purpose: newPurpose,
        include_in_investable: newInclude,
        buffer_mode: hasBuf ? newBufferMode : 'MULTIPLIER',
        monthly_fixed_expenses: hasBuf && newBufferMode === 'MULTIPLIER' ? (parseFloat(newMonthlyExpenses) || 0) : 0,
        buffer_months: hasBuf && newBufferMode === 'MULTIPLIER' ? (parseInt(newBufferMonths, 10) || 1) : 6,
        fixed_buffer_amount: hasBuf && newBufferMode === 'FIXED' ? (parseFloat(newFixedBuffer) || 0) : 0
      });

      // Als er direct een partner is ingevuld, stuur meteen de uitnodiging
      const createdList = saveRes.data?.accounts || [];
      const createdAcc = createdList.find(a => a.name.toLowerCase() === newName.trim().toLowerCase());
      if (newPartnerIdent.trim() && createdAcc?.account_id) {
        await http.post('/cashflow/shared/invite', {
          account_id: createdAcc.account_id,
          partner_identifier: newPartnerIdent.trim()
        }).catch(invErr => {
          toast.error(invErr.response?.data?.message || 'Rekening aangemaakt, maar partner niet gevonden.');
        });
      }

      toast.success(`Rekening "${newName.trim()}" aangemaakt!`);
      setNewName('');
      setNewAmount('0');
      setNewPartnerIdent('');
      setShowAddForm(false);
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon rekening niet aanmaken.');
    } finally {
      setAddingAccount(false);
    }
  };

  const handleSaveAllAccounts = async () => {
    setSavingBulk(true);
    try {
      await http.put('/balance/available/accounts/bulk', {
        accounts: ownAccounts.map(a => ({
          ...a,
          amount: parseFloat(a.amount) || 0,
          buffer_mode: a.buffer_mode || 'MULTIPLIER',
          monthly_fixed_expenses: parseFloat(a.monthly_fixed_expenses) || 0,
          buffer_months: parseInt(a.buffer_months, 10) || 6,
          fixed_buffer_amount: parseFloat(a.fixed_buffer_amount) || 0
        }))
      });
      toast.success('Alle rekeningen, buffers en belegbaar cash opgeslagen!');
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon wijzigingen niet opslaan.');
    } finally {
      setSavingBulk(false);
    }
  };

  const handleDeleteAccount = async (account) => {
    if (!window.confirm(`Weet je zeker dat je rekening "${account.name}" wilt verwijderen?`)) return;
    try {
      await http.delete(`/balance/available/accounts/${account.account_id}`);
      toast.success(`Rekening "${account.name}" verwijderd.`);
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon rekening niet verwijderen.');
    }
  };

  const handleInvitePartner = async (accountId) => {
    const ident = String(inviteInputs[accountId] || '').trim();
    if (!ident) {
      toast.error('Vul een gebruikersnaam of e-mailadres in.');
      return;
    }
    setInvitingAccId(accountId);
    try {
      const res = await http.post('/cashflow/shared/invite', {
        account_id: accountId,
        partner_identifier: ident
      });
      toast.success(res.data?.message || 'Uitnodiging verzonden!');
      setInviteInputs(prev => ({ ...prev, [accountId]: '' }));
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon partner niet uitnodigen.');
    } finally {
      setInvitingAccId(null);
    }
  };

  const handleRemoveMember = async (memberId) => {
    try {
      await http.delete(`/cashflow/shared/members/${memberId}`);
      toast.success('Koppeling verwijderd.');
      if (onAccountsChanged) await onAccountsChanged();
    } catch {
      toast.error('Kon koppeling niet verwijderen.');
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. GLOBALE SAMENVATTINGSKAARTEN (verplaatst uit de Header modal!) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="p-4 bg-white border border-gray-200 rounded-2xl shadow-2xs">
          <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider block">Totaal Alle Eigen Rekeningen</span>
          <span className="text-2xl font-black text-gray-900 privacy-blur block mt-1">
            {isIncognito ? '€ •••••' : formatEur(allCashTotal)}
          </span>
        </div>
        <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl shadow-2xs">
          <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wider block">🛡️ Vereiste Buffers Samen</span>
          <span className="text-2xl font-black text-amber-900 privacy-blur block mt-1">
            {isIncognito ? '€ •••••' : formatEur(totalRequiredBuffers)}
          </span>
        </div>
        <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-2xl shadow-2xs">
          <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider block">📈 Netto Belegbaar Cash</span>
          <span className="text-2xl font-black text-emerald-700 privacy-blur block mt-1">
            {isIncognito ? '€ •••••' : formatEur(investableTotal)}
          </span>
        </div>
      </div>

      {/* Statusbanner: Buffers gewaarborgd vs Buffertekort */}
      {bufferShortfall > 0 ? (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-bold">
          ⚠️ <strong>Buffertekort van {isIncognito ? '€ •••' : formatEur(bufferShortfall)}:</strong>{' '}
          Je totale meerekenende cash ({isIncognito ? '€ •••' : formatEur(eligibleCashPool)}) ligt onder je vereiste buffers ({isIncognito ? '€ •••' : formatEur(totalRequiredBuffers)}). Vul eerst je buffer aan of maak cash vrij.
        </div>
      ) : totalRequiredBuffers > 0 ? (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-bold">
          ✅ <strong>Buffers gewaarborgd:</strong> Je totale cash ({isIncognito ? '€ •••' : formatEur(eligibleCashPool)}) dekt alle vereiste buffers ({isIncognito ? '€ •••' : formatEur(totalRequiredBuffers)}) — er hoeft niets verkocht te worden. Overschot beschikbaar om te beleggen: <strong>{isIncognito ? '€ •••' : formatEur(investableTotal)}</strong>.
        </div>
      ) : null}

      {/* 2. HEADER & NIEUWE REKENING AANMAKEN */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
          <div>
            <h2 className="text-base font-black text-gray-900">Mijn Cash Rekeningen, Doelen &amp; Buffers</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Maak hier eigen of gemeenschappelijke rekeningen aan, stel buffers in (maanden × vaste kosten of vast bedrag) en nodig desgewenst later een partner uit.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(prev => !prev)}
              className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-extrabold shadow-xs transition-all"
            >
              {showAddForm ? 'Sluiten ✕' : '+ Nieuwe Rekening'}
            </button>
            <button
              type="button"
              onClick={handleSaveAllAccounts}
              disabled={savingBulk}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold shadow-xs transition-all disabled:opacity-50"
            >
              {savingBulk ? 'Opslaan...' : '💾 Alles Opslaan'}
            </button>
          </div>
        </div>

        {/* Formulier Nieuwe Rekening */}
        {showAddForm && (
          <form onSubmit={handleCreateAccount} className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200 space-y-3 text-xs">
            <h3 className="font-black text-blue-950">Nieuwe Cash Rekening Aanmaken (Persoonlijk of Gemeenschappelijk)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Naam van de rekening *</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="bv. Zichtrekening, Spaarrekening, Gemeenschappelijk..."
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Huidig Saldo (€)</label>
                <input
                  type="number"
                  step="0.01"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Doel van deze rekening</label>
                <select
                  value={newPurpose}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewPurpose(val);
                    const opt = PURPOSE_OPTIONS.find(o => o.id === val);
                    if (opt) setNewInclude(opt.defaultInvestable);
                  }}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                >
                  {PURPOSE_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold text-indigo-800 mb-1">Partner uitnodigen (optioneel)</label>
                <input
                  type="text"
                  value={newPartnerIdent}
                  onChange={(e) => setNewPartnerIdent(e.target.value)}
                  placeholder="leeg = persoonlijk (kan later ook!)"
                  className="w-full px-3 py-2 bg-white border border-indigo-200 rounded-xl font-semibold text-gray-900"
                />
              </div>
            </div>

            {(newPurpose === 'EMERGENCY_BUFFER' || newPurpose === 'DAILY_EXPENSES') && (
              <div className="p-3 rounded-xl bg-white border border-blue-200 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Buffermode</label>
                  <select
                    value={newBufferMode}
                    onChange={(e) => setNewBufferMode(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold"
                  >
                    <option value="MULTIPLIER">Maanden × Vaste Kosten</option>
                    <option value="FIXED">Vast Bedrag (€)</option>
                  </select>
                </div>
                {newBufferMode === 'FIXED' ? (
                  <div className="sm:col-span-2">
                    <label className="block font-bold text-gray-700 mb-1">Vast Bufferbedrag (€)</label>
                    <input
                      type="number"
                      min="0"
                      step="100"
                      value={newFixedBuffer}
                      onChange={(e) => setNewFixedBuffer(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block font-bold text-gray-700 mb-1">Vaste Maandkosten (€)</label>
                      <input
                        type="number"
                        min="0"
                        step="50"
                        value={newMonthlyExpenses}
                        onChange={(e) => setNewMonthlyExpenses(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-gray-700 mb-1">Aantal Maanden</label>
                      <input
                        type="number"
                        min="1"
                        max="36"
                        value={newBufferMonths}
                        onChange={(e) => setNewBufferMonths(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 font-bold text-gray-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newInclude}
                  onChange={(e) => setNewInclude(e.target.checked)}
                  className="rounded text-blue-600"
                />
                <span>Mee laten tellen als beschikbaar om te beleggen (overschot boven buffer telt altijd mee)</span>
              </label>
              <button
                type="submit"
                disabled={addingAccount}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-black rounded-xl shadow-xs disabled:opacity-50"
              >
                {addingAccount ? 'Aanmaken...' : 'Rekening Aanmaken'}
              </button>
            </div>
          </form>
        )}

        {/* Lijst van alle eigen rekeningen */}
        <div className="space-y-3">
          {ownAccounts.map(acc => {
            const reqBuf = getAccountRequiredBuffer(acc);
            const diff = (parseFloat(acc.amount) || 0) - reqBuf;
            const hasBuf = acc.purpose === 'EMERGENCY_BUFFER' || acc.purpose === 'DAILY_EXPENSES';

            return (
              <div key={acc.account_id} className="p-4 rounded-2xl border border-gray-200 bg-slate-50/50 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200/70 pb-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-black text-gray-900">{acc.name}</span>
                    {acc.is_shared && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black">
                        👥 Gedeeld
                      </span>
                    )}
                    {reqBuf > 0 && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        diff >= 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                      }`}>
                        {diff >= 0
                          ? `+${formatEur(diff)} boven buffer (${formatEur(reqBuf)})`
                          : `${formatEur(diff)} onder buffer (${formatEur(reqBuf)})`}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteAccount(acc)}
                    className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg font-bold text-[11px]"
                    title="Rekening verwijderen"
                  >
                    <i className="ph-bold ph-trash"></i> Verwijderen
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-bold text-gray-600 mb-1">Saldo (€)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={acc.amount}
                      onChange={(e) => updateDraft(acc.account_id, 'amount', e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-black text-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 mb-1">Doel</label>
                    <select
                      value={acc.purpose}
                      onChange={(e) => updateDraft(acc.account_id, 'purpose', e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                    >
                      {PURPOSE_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                    </select>
                  </div>

                  {hasBuf && (
                    <>
                      <div>
                        <label className="block font-bold text-gray-600 mb-1">Buffermode</label>
                        <select
                          value={acc.buffer_mode || 'MULTIPLIER'}
                          onChange={(e) => updateDraft(acc.account_id, 'buffer_mode', e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                        >
                          <option value="MULTIPLIER">Maanden × Bedrag</option>
                          <option value="FIXED">Vast Bedrag (€)</option>
                        </select>
                      </div>
                      {(acc.buffer_mode || 'MULTIPLIER') === 'FIXED' ? (
                        <div>
                          <label className="block font-bold text-gray-600 mb-1">Vast Bufferbedrag (€)</label>
                          <input
                            type="number"
                            min="0"
                            step="100"
                            value={acc.fixed_buffer_amount ?? 0}
                            onChange={(e) => updateDraft(acc.account_id, 'fixed_buffer_amount', e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                          />
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-1.5">
                          <div>
                            <label className="block font-bold text-gray-600 mb-1">Kosten/mnd</label>
                            <input
                              type="number"
                              min="0"
                              value={acc.monthly_fixed_expenses ?? 0}
                              onChange={(e) => updateDraft(acc.account_id, 'monthly_fixed_expenses', e.target.value)}
                              className="w-full px-2 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                            />
                          </div>
                          <div>
                            <label className="block font-bold text-gray-600 mb-1">Maanden</label>
                            <input
                              type="number"
                              min="1"
                              max="36"
                              value={acc.buffer_months ?? 6}
                              onChange={(e) => updateDraft(acc.account_id, 'buffer_months', e.target.value)}
                              className="w-full px-2 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                            />
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Partner delen / uitnodigen per rekening */}
                <div className="pt-2 border-t border-gray-200/60 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 font-bold text-gray-700 cursor-pointer mr-3">
                      <input
                        type="checkbox"
                        checked={Boolean(acc.include_in_investable)}
                        onChange={(e) => updateDraft(acc.account_id, 'include_in_investable', e.target.checked)}
                        className="rounded text-emerald-600"
                      />
                      <span>Beschikbaar om te beleggen</span>
                    </label>

                    {(acc.shared_members || []).map(m => (
                      <span key={m.member_id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 font-bold text-[11px]">
                        👥 {m.username} ({m.status === 'ACCEPTED' ? 'Actief' : 'Uitgenodigd'})
                        <button type="button" onClick={() => handleRemoveMember(m.member_id)} className="text-rose-600 font-black ml-1">✕</button>
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={inviteInputs[acc.account_id] || ''}
                      onChange={(e) => setInviteInputs(prev => ({ ...prev, [acc.account_id]: e.target.value }))}
                      placeholder="Partner uitnodigen (naam/e-mail)..."
                      className="px-2.5 py-1 bg-white border border-indigo-200 rounded-lg text-[11px] font-semibold w-48"
                    />
                    <button
                      type="button"
                      onClick={() => handleInvitePartner(acc.account_id)}
                      disabled={invitingAccId === acc.account_id}
                      className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-extrabold disabled:opacity-50"
                    >
                      {invitingAccId === acc.account_id ? '...' : 'Delen'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Gedeelde rekeningen waarvan je lid bent (via partner) */}
        {sharedFromPartnerAccounts.length > 0 && (
          <div className="pt-4 border-t border-gray-200 space-y-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-indigo-800">
              👥 Gedeelde Rekeningen (uitgenodigd door partner)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sharedFromPartnerAccounts.map(acc => (
                <div key={acc.account_id} className="p-3.5 rounded-2xl bg-indigo-50/50 border border-indigo-200 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-black text-indigo-950">👥 {acc.name}</div>
                    <div className="text-[11px] text-indigo-700">Eigenaar: {acc.owner_username}</div>
                  </div>
                  <div className="font-black text-indigo-900 privacy-blur">
                    {isIncognito ? '€ •••' : formatEur(acc.amount)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default BudgetAccountsTab;
