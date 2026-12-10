import React, { useState } from 'react';
import http from '../../http-common';
import toast from 'react-hot-toast';
import { useIncognito } from '../../hooks/useIncognito';

const ACCOUNT_TYPE_OPTIONS = [
  { id: 'DAILY_EXPENSES', label: '💳 Zichtrekening', defaultInvestable: false, badgeClass: 'bg-amber-50 text-amber-900 border-amber-200' },
  { id: 'EMERGENCY_BUFFER', label: '🏦 Spaarrekening', defaultInvestable: false, badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  { id: 'INVESTING', label: '📈 Broker / Beleggen', defaultInvestable: true, badgeClass: 'bg-blue-50 text-blue-800 border-blue-200' },
  { id: 'CASH', label: '💵 Cash (Contant)', defaultInvestable: false, badgeClass: 'bg-purple-50 text-purple-800 border-purple-200' },
  { id: 'OTHER', label: '📁 Anders', defaultInvestable: false, badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' }
];

const getTypeMeta = (purpose) => {
  const norm = purpose === 'SAVINGS_GOAL' ? 'EMERGENCY_BUFFER' : purpose;
  return ACCOUNT_TYPE_OPTIONS.find(o => o.id === norm) || ACCOUNT_TYPE_OPTIONS[2];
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

const getAccountRequiredBuffer = (a) => {
  const mode = (a.buffer_mode || 'MULTIPLIER').toUpperCase();
  const fixedVal = parseFloat(a.fixed_buffer_amount) || 0;
  const mExp = parseFloat(a.monthly_fixed_expenses) || 0;
  const mMonths = parseInt(a.buffer_months, 10) || 0;
  return mode === 'FIXED' ? Math.max(0, fixedVal) : Math.max(0, mExp * mMonths);
};

const BudgetAccountsTab = ({ accounts = [], onAccountsChanged }) => {
  const isIncognito = useIncognito();

  // Popup Modal: Bestaande rekening bewerken
  const [editingAccount, setEditingAccount] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Popup Modal: Nieuwe rekening aanmaken
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAmount, setNewAmount] = useState('0');
  const [newPurpose, setNewPurpose] = useState('DAILY_EXPENSES');
  const [newInclude, setNewInclude] = useState(false);
  const [newBufferMode, setNewBufferMode] = useState('FIXED');
  const [newMonthlyExpenses, setNewMonthlyExpenses] = useState('1500');
  const [newBufferMonths, setNewBufferMonths] = useState('1');
  const [newFixedBuffer, setNewFixedBuffer] = useState('0');
  const [newPartnerIdent, setNewPartnerIdent] = useState('');
  const [addingAccount, setAddingAccount] = useState(false);

  // Partner uitnodigen binnen bewerk-popup
  const [inviteIdent, setInviteIdent] = useState('');
  const [inviting, setInviting] = useState(false);

  const ownAccounts = accounts.filter(a => a.is_owner !== false);
  const sharedFromPartnerAccounts = accounts.filter(a => a.is_owner === false);

  // Globale netto-bufferberekening op eigen rekeningen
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

  const openEditModal = (acc) => {
    setEditingAccount({
      ...acc,
      purpose: acc.purpose === 'SAVINGS_GOAL' ? 'EMERGENCY_BUFFER' : (acc.purpose || 'INVESTING'),
      buffer_mode: acc.buffer_mode || 'MULTIPLIER',
      monthly_fixed_expenses: acc.monthly_fixed_expenses ?? 0,
      buffer_months: acc.buffer_months ?? 1,
      fixed_buffer_amount: acc.fixed_buffer_amount ?? 0
    });
    setInviteIdent('');
  };

  const handleSaveSingleAccount = async (e) => {
    e.preventDefault();
    if (!editingAccount) return;
    setSavingEdit(true);
    try {
      const updatedList = ownAccounts.map(a => {
        const src = a.account_id === editingAccount.account_id ? editingAccount : a;
        return {
          ...src,
          amount: parseFloat(src.amount) || 0,
          buffer_mode: src.buffer_mode || 'MULTIPLIER',
          monthly_fixed_expenses: parseFloat(src.monthly_fixed_expenses) || 0,
          buffer_months: parseInt(src.buffer_months, 10) || 1,
          fixed_buffer_amount: parseFloat(src.fixed_buffer_amount) || 0
        };
      });
      await http.put('/balance/available/accounts/bulk', { accounts: updatedList });
      toast.success(`Rekening "${editingAccount.name}" opgeslagen!`);
      setEditingAccount(null);
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon wijzigingen niet opslaan.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCreateAccount = async (e) => {
    e.preventDefault();
    if (!newName.trim()) {
      toast.error('Vul een naam in voor de rekening.');
      return;
    }
    setAddingAccount(true);
    try {
      const saveRes = await http.post('/balance/available/accounts', {
        name: newName.trim(),
        amount: parseFloat(newAmount) || 0,
        purpose: newPurpose,
        include_in_investable: newInclude,
        buffer_mode: newBufferMode,
        monthly_fixed_expenses: newBufferMode === 'MULTIPLIER' ? (parseFloat(newMonthlyExpenses) || 0) : 0,
        buffer_months: newBufferMode === 'MULTIPLIER' ? (parseInt(newBufferMonths, 10) || 1) : 6,
        fixed_buffer_amount: newBufferMode === 'FIXED' ? (parseFloat(newFixedBuffer) || 0) : 0
      });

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
      setShowAddModal(false);
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon rekening niet aanmaken.');
    } finally {
      setAddingAccount(false);
    }
  };

  const handleDeleteAccount = async (account) => {
    if (!window.confirm(`Weet je zeker dat je rekening "${account.name}" wilt verwijderen?`)) return;
    try {
      await http.delete(`/balance/available/accounts/${account.account_id}`);
      toast.success(`Rekening "${account.name}" verwijderd.`);
      setEditingAccount(null);
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon rekening niet verwijderen.');
    }
  };

  const handleInvitePartner = async () => {
    if (!editingAccount || !inviteIdent.trim()) {
      toast.error('Vul een gebruikersnaam of e-mailadres in.');
      return;
    }
    setInviting(true);
    try {
      const res = await http.post('/cashflow/shared/invite', {
        account_id: editingAccount.account_id,
        partner_identifier: inviteIdent.trim()
      });
      toast.success(res.data?.message || 'Uitnodiging verzonden!');
      setInviteIdent('');
      if (onAccountsChanged) await onAccountsChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon partner niet uitnodigen.');
    } finally {
      setInviting(false);
    }
  };

  const handleRemoveMember = async (memberId) => {
    try {
      await http.delete(`/cashflow/shared/members/${memberId}`);
      toast.success('Koppeling verwijderd.');
      setEditingAccount(prev => prev ? {
        ...prev,
        shared_members: (prev.shared_members || []).filter(m => m.member_id !== memberId)
      } : null);
      if (onAccountsChanged) await onAccountsChanged();
    } catch {
      toast.error('Kon koppeling niet verwijderen.');
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. COMPACTE SAMENVATTINGSKAARTEN (3 naast elkaar, past op 1 scherm) */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="p-3 bg-white border border-gray-200 rounded-2xl shadow-2xs">
          <span className="text-[10px] font-bold text-gray-400 uppercase block truncate">Totaal Cash</span>
          <span className="text-base sm:text-xl font-black text-gray-900 privacy-blur block mt-0.5 truncate">
            {isIncognito ? '€ •••' : formatEur(allCashTotal)}
          </span>
        </div>
        <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-2xl shadow-2xs">
          <span className="text-[10px] font-bold text-amber-800 uppercase block truncate">🛡️ Buffers</span>
          <span className="text-base sm:text-xl font-black text-amber-900 privacy-blur block mt-0.5 truncate">
            {isIncognito ? '€ •••' : formatEur(totalRequiredBuffers)}
          </span>
        </div>
        <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-2xl shadow-2xs">
          <span className="text-[10px] font-bold text-emerald-800 uppercase block truncate">📈 Belegbaar</span>
          <span className="text-base sm:text-xl font-black text-emerald-700 privacy-blur block mt-0.5 truncate">
            {isIncognito ? '€ •••' : formatEur(investableTotal)}
          </span>
        </div>
      </div>

      {/* Compacte bufferstatus banner */}
      {bufferShortfall > 0 ? (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-bold">
          ⚠️ <strong>Buffertekort van {isIncognito ? '€ •••' : formatEur(bufferShortfall)}</strong> — vul eerst je buffers aan voordat je extra belegt.
        </div>
      ) : totalRequiredBuffers > 0 ? (
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-bold">
          ✅ <strong>Alle buffers gewaarborgd</strong> — netto beschikbaar om te beleggen: <strong>{isIncognito ? '€ •••' : formatEur(investableTotal)}</strong>.
        </div>
      ) : null}

      {/* 2. COMPACTE REKENINGENTABEL (Geen horizontaal scrollen, klik = popup) */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-2xs overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-black text-gray-900">Mijn Rekeningen &amp; Buffers</h2>
            <p className="text-[11px] text-gray-500">
              Tik op een rekening om saldo, buffer, type of partnerdeling aan te passen.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-extrabold shadow-xs transition-all shrink-0"
          >
            + Nieuwe Rekening
          </button>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-gray-200 text-[10px] sm:text-[11px] font-black uppercase text-gray-500">
            <tr>
              <th className="px-3 sm:px-4 py-2.5">Rekening</th>
              <th className="px-3 sm:px-4 py-2.5 text-right">Saldo</th>
              <th className="hidden sm:table-cell px-3 sm:px-4 py-2.5 text-right">Buffer</th>
              <th className="hidden md:table-cell px-3 sm:px-4 py-2.5 text-center">Belegbaar</th>
              <th className="px-2 sm:px-4 py-2.5 text-right w-10"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {ownAccounts.map(acc => {
              const reqBuf = getAccountRequiredBuffer(acc);
              const diff = (parseFloat(acc.amount) || 0) - reqBuf;
              const tMeta = getTypeMeta(acc.purpose);

              return (
                <tr
                  key={acc.account_id}
                  onClick={() => openEditModal(acc)}
                  className="hover:bg-blue-50/50 cursor-pointer transition-colors"
                >
                  <td className="px-3 sm:px-4 py-2.5">
                    <div className="font-black text-gray-900 flex items-center gap-1.5 flex-wrap">
                      <span>{acc.name}</span>
                      {acc.is_shared && (
                        <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 text-[10px] font-black">
                          👥
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold border ${tMeta.badgeClass}`}>
                        {tMeta.label}
                      </span>
                      {acc.include_in_investable && (
                        <span className="md:hidden px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                          📈 Belegbaar
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="px-3 sm:px-4 py-2.5 text-right">
                    <div className="font-black text-gray-900 privacy-blur">
                      {isIncognito ? '€ •••' : formatEur(acc.amount)}
                    </div>
                    {reqBuf > 0 && (
                      <div className={`sm:hidden text-[10px] font-bold ${diff >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                        Buf {isIncognito ? '•••' : formatEur(reqBuf)}
                      </div>
                    )}
                  </td>

                  <td className="hidden sm:table-cell px-3 sm:px-4 py-2.5 text-right">
                    {reqBuf > 0 ? (
                      <div>
                        <div className="font-bold text-amber-800 privacy-blur">
                          {isIncognito ? '€ •••' : formatEur(reqBuf)}
                        </div>
                        <div className={`text-[10px] font-bold ${diff >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {diff >= 0 ? `+${formatEur(diff)}` : formatEur(diff)}
                        </div>
                      </div>
                    ) : (
                      <span className="text-gray-400 text-[11px]">Geen</span>
                    )}
                  </td>

                  <td className="hidden md:table-cell px-3 sm:px-4 py-2.5 text-center">
                    {acc.include_in_investable ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                        ✓ Ja
                      </span>
                    ) : (
                      <span className="text-gray-400 text-[11px]">—</span>
                    )}
                  </td>

                  <td className="px-2 sm:px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(acc);
                      }}
                      className="p-1.5 rounded-lg text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                      title="Rekening bewerken"
                    >
                      <i className="ph-bold ph-pencil-simple text-sm"></i>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Gedeelde rekeningen van partner (compacte tabel) */}
      {sharedFromPartnerAccounts.length > 0 && (
        <div className="bg-white rounded-2xl border border-indigo-200 shadow-2xs overflow-hidden">
          <div className="px-4 py-3 border-b border-indigo-100 bg-indigo-50/40">
            <h3 className="text-xs font-black text-indigo-950">👥 Gedeelde Rekeningen (via partner)</h3>
          </div>
          <div className="divide-y divide-gray-100">
            {sharedFromPartnerAccounts.map(acc => (
              <div key={acc.account_id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-black text-gray-900">{acc.name}</span>
                  <span className="text-[11px] text-gray-500 ml-2">Eigenaar: {acc.owner_username}</span>
                </div>
                <span className="font-black text-gray-900 privacy-blur">
                  {isIncognito ? '€ •••' : formatEur(acc.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* POPUP MODAL 1: BESTAANDE REKENING BEWERKEN */}
      {editingAccount && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
          onClick={() => setEditingAccount(null)}
        >
          <form
            onSubmit={handleSaveSingleAccount}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 border border-gray-200 shadow-2xl space-y-4 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-black text-gray-900">⚙️ {editingAccount.name}</h3>
                <p className="text-[11px] text-gray-500 mt-0.5">Pas saldo, rekeningtype, buffer en belegbaar-status aan.</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAccount(null)}
                className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 font-bold text-sm"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Huidig Saldo (€)</label>
                <input
                  type="number"
                  step="0.01"
                  value={editingAccount.amount}
                  onChange={(e) => setEditingAccount(prev => ({ ...prev, amount: e.target.value }))}
                  className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-black text-gray-900"
                />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Type rekening</label>
                <select
                  value={editingAccount.purpose}
                  onChange={(e) => {
                    const val = e.target.value;
                    const opt = ACCOUNT_TYPE_OPTIONS.find(o => o.id === val);
                    setEditingAccount(prev => ({
                      ...prev,
                      purpose: val,
                      include_in_investable: opt ? opt.defaultInvestable : prev.include_in_investable
                    }));
                  }}
                  className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                >
                  {ACCOUNT_TYPE_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </div>
            </div>

            {/* Buffer instellingen */}
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-gray-200 space-y-3">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Veiligheidsbuffer (0 = geen buffer)</label>
                <select
                  value={editingAccount.buffer_mode || 'MULTIPLIER'}
                  onChange={(e) => setEditingAccount(prev => ({ ...prev, buffer_mode: e.target.value }))}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                >
                  <option value="MULTIPLIER">Maanden × Vaste Kosten</option>
                  <option value="FIXED">Vast Bedrag (€)</option>
                </select>
              </div>

              {(editingAccount.buffer_mode || 'MULTIPLIER') === 'FIXED' ? (
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Vast Bufferbedrag (€)</label>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    value={editingAccount.fixed_buffer_amount}
                    onChange={(e) => setEditingAccount(prev => ({ ...prev, fixed_buffer_amount: e.target.value }))}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Maandkosten (€)</label>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      value={editingAccount.monthly_fixed_expenses}
                      onChange={(e) => setEditingAccount(prev => ({ ...prev, monthly_fixed_expenses: e.target.value }))}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Aantal Maanden</label>
                    <input
                      type="number"
                      min="0"
                      max="36"
                      value={editingAccount.buffer_months}
                      onChange={(e) => setEditingAccount(prev => ({ ...prev, buffer_months: e.target.value }))}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                    />
                  </div>
                </div>
              )}
              <div className="text-[11px] font-bold text-amber-800">
                Berekende buffer: {formatEur(getAccountRequiredBuffer(editingAccount))}
              </div>
            </div>

            <label className="flex items-center gap-2 font-bold text-gray-800 cursor-pointer p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-200/80">
              <input
                type="checkbox"
                checked={!!editingAccount.include_in_investable}
                onChange={(e) => setEditingAccount(prev => ({ ...prev, include_in_investable: e.target.checked }))}
                className="rounded text-emerald-600"
              />
              <span>Beschikbaar om te beleggen (alles boven de buffer telt mee als belegbaar cash)</span>
            </label>

            {/* Partner delen binnen popup */}
            <div className="pt-2 border-t border-gray-100 space-y-2">
              <span className="font-black text-indigo-950 block">👥 Delen met partner</span>
              {(editingAccount.shared_members || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {editingAccount.shared_members.map(m => (
                    <span key={m.member_id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-900 border border-indigo-200 font-bold text-[11px]">
                      <span>{m.username} ({m.status === 'ACCEPTED' ? 'Actief' : 'Uitgenodigd'})</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(m.member_id)}
                        className="text-rose-600 hover:text-rose-800 font-black"
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={inviteIdent}
                  onChange={(e) => setInviteIdent(e.target.value)}
                  placeholder="Gebruikersnaam of e-mail partner..."
                  className="flex-1 px-3 py-1.5 bg-slate-50 border border-indigo-200 rounded-xl font-semibold text-gray-900 outline-none"
                />
                <button
                  type="button"
                  disabled={inviting}
                  onClick={handleInvitePartner}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl disabled:opacity-50"
                >
                  {inviting ? '...' : 'Uitnodigen'}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-gray-100">
              <button
                type="button"
                onClick={() => handleDeleteAccount(editingAccount)}
                className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold border border-rose-200"
              >
                <i className="ph-bold ph-trash"></i> Verwijderen
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingAccount(null)}
                  className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold"
                >
                  Annuleren
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-xs disabled:opacity-50"
                >
                  {savingEdit ? 'Opslaan...' : 'Opslaan'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* POPUP MODAL 2: NIEUWE REKENING AANMAKEN */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4"
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={handleCreateAccount}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 border border-gray-200 shadow-2xl space-y-4 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-black text-gray-900">➕ Nieuwe Cash Rekening</h3>
                <p className="text-[11px] text-gray-500 mt-0.5">Persoonlijk of direct gemeenschappelijk met je partner.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 font-bold text-sm"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Naam van de rekening *</label>
                <input
                  type="text"
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="bv. Zichtrekening, Spaarrekening..."
                  className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Huidig Saldo (€)</label>
                <input
                  type="number"
                  step="0.01"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                />
              </div>
              <div>
                <label className="block font-bold text-gray-700 mb-1">Type rekening</label>
                <select
                  value={newPurpose}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewPurpose(val);
                    const opt = ACCOUNT_TYPE_OPTIONS.find(o => o.id === val);
                    if (opt) setNewInclude(opt.defaultInvestable);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
                >
                  {ACCOUNT_TYPE_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-bold text-indigo-800 mb-1">Partner uitnodigen (optioneel)</label>
                <input
                  type="text"
                  value={newPartnerIdent}
                  onChange={(e) => setNewPartnerIdent(e.target.value)}
                  placeholder="leeg = persoonlijk"
                  className="w-full px-3 py-2 bg-slate-50 border border-indigo-200 rounded-xl font-semibold text-gray-900"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-50 border border-gray-200 space-y-3">
              <div>
                <label className="block font-bold text-gray-700 mb-1">Buffermode (0 = geen buffer)</label>
                <select
                  value={newBufferMode}
                  onChange={(e) => setNewBufferMode(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                >
                  <option value="FIXED">Vast Bedrag (€)</option>
                  <option value="MULTIPLIER">Maanden × Vaste Kosten</option>
                </select>
              </div>
              {newBufferMode === 'FIXED' ? (
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Vast Bufferbedrag (€)</label>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    value={newFixedBuffer}
                    onChange={(e) => setNewFixedBuffer(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Vaste Maandkosten (€)</label>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      value={newMonthlyExpenses}
                      onChange={(e) => setNewMonthlyExpenses(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Aantal Maanden</label>
                    <input
                      type="number"
                      min="0"
                      max="36"
                      value={newBufferMonths}
                      onChange={(e) => setNewBufferMonths(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold"
                    />
                  </div>
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 font-bold text-gray-800 cursor-pointer">
              <input
                type="checkbox"
                checked={newInclude}
                onChange={(e) => setNewInclude(e.target.checked)}
                className="rounded text-blue-600"
              />
              <span>Beschikbaar om te beleggen (overschot boven buffer telt mee)</span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold"
              >
                Annuleren
              </button>
              <button
                type="submit"
                disabled={addingAccount}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-black rounded-xl shadow-xs disabled:opacity-50"
              >
                {addingAccount ? 'Aanmaken...' : 'Rekening Aanmaken'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default BudgetAccountsTab;
