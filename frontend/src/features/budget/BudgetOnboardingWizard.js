import React, { useState, useEffect } from 'react';
import http from '../../http-common';
import toast from 'react-hot-toast';

const formatEur = (val) => {
  const num = Number(val || 0);
  return new Intl.NumberFormat('nl-BE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(num);
};

const QUICK_ACCOUNT_PRESETS = [
  { name: 'Zichtrekening', purpose: 'DAILY_EXPENSES', include: false, buffer: '500', icon: '💳' },
  { name: 'Spaarrekening (Noodbuffer)', purpose: 'EMERGENCY_BUFFER', include: false, buffer: '5000', icon: '🏦' },
  { name: 'Beleggingsrekening / Broker', purpose: 'INVESTING', include: true, buffer: '0', icon: '📈' }
];

const QUICK_ITEM_PRESETS = [
  { label: '💰 Loon', type: 'INCOME', desc: 'Loon', day: '1', amount: '2500' },
  { label: '🏠 Huur / Lening', type: 'EXPENSE', desc: 'Huur / Lening', day: '1', amount: '950' },
  { label: '⚡ Energie / Internet', type: 'EXPENSE', desc: 'Energie & Internet', day: '15', amount: '180' },
  { label: '⇄ Sparen', type: 'TRANSFER', desc: 'Maandelijks sparen', day: '2', amount: '300' }
];

const BudgetOnboardingWizard = ({
  isOpen,
  onClose,
  accounts = [],
  items = [],
  onDataChanged,
  onNavigateTab
}) => {
  const [step, setStep] = useState(1);

  // Stap 2: Snel rekening toevoegen
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState('DAILY_EXPENSES');
  const [accBalance, setAccBalance] = useState('');
  const [accBuffer, setAccBuffer] = useState('500');
  const [accInvestable, setAccInvestable] = useState(false);
  const [savingAcc, setSavingAcc] = useState(false);

  // Stap 3: Snel vaste post toevoegen
  const [itemAccountId, setItemAccountId] = useState('');
  const [itemTargetId, setItemTargetId] = useState('');
  const [itemType, setItemType] = useState('INCOME');
  const [itemDay, setItemDay] = useState('1');
  const [itemDesc, setItemDesc] = useState('');
  const [itemAmount, setItemAmount] = useState('');
  const [savingItem, setSavingItem] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setStep(1);
    }
  }, [isOpen]);

  useEffect(() => {
    if (accounts.length > 0 && !itemAccountId) {
      setItemAccountId(String(accounts[0].account_id));
      if (accounts.length > 1) {
        setItemTargetId(String(accounts[1].account_id));
      }
    }
  }, [accounts, itemAccountId]);

  if (!isOpen) return null;

  const handleQuickAddAccount = async (e) => {
    e.preventDefault();
    if (!accName.trim()) {
      toast.error('Vul een naam in voor je rekening.');
      return;
    }
    setSavingAcc(true);
    try {
      await http.post('/balance/available/accounts', {
        name: accName.trim(),
        amount: parseFloat(accBalance) || 0,
        purpose: accType,
        include_in_investable: accInvestable,
        buffer_mode: 'FIXED',
        fixed_buffer_amount: parseFloat(accBuffer) || 0,
        monthly_fixed_expenses: 0,
        buffer_months: 1
      });
      toast.success(`Rekening "${accName.trim()}" toegevoegd!`);
      setAccName('');
      setAccBalance('');
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onDataChanged) await onDataChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon rekening niet toevoegen.');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleQuickAddItem = async (e) => {
    e.preventDefault();
    if (!itemAccountId) {
      toast.error('Voeg eerst een rekening toe in stap 2.');
      return;
    }
    if (!itemDesc.trim() || !itemAmount || Number(itemAmount) <= 0) {
      toast.error('Vul een omschrijving en bedrag in.');
      return;
    }
    if (itemType === 'TRANSFER' && (!itemTargetId || itemTargetId === itemAccountId)) {
      toast.error('Kies een andere doelrekening voor de overboeking.');
      return;
    }
    setSavingItem(true);
    try {
      await http.post('/cashflow/items', {
        account_id: Number(itemAccountId),
        target_account_id: itemType === 'TRANSFER' ? Number(itemTargetId) : null,
        day_of_month: Number(itemDay || 1),
        description: itemDesc.trim(),
        item_type: itemType,
        amount: Number(itemAmount),
        frequency: 'MONTHLY',
        billing_month: null
      });
      toast.success(`"${itemDesc.trim()}" toegevoegd aan je cashflow!`);
      setItemDesc('');
      setItemAmount('');
      window.dispatchEvent(new Event('balanceUpdated'));
      if (onDataChanged) await onDataChanged();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon post niet toevoegen.');
    } finally {
      setSavingItem(false);
    }
  };

  const otherAccounts = accounts.filter(a => String(a.account_id) !== String(itemAccountId));
  const totalSteps = 4;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col border border-gray-200 shadow-2xl overflow-hidden text-xs"
      >
        {/* Wizard Header + Stappenbalk */}
        <div className="px-5 py-4 border-b border-gray-100 bg-gradient-to-r from-blue-50/70 via-white to-indigo-50/60 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center text-base font-black shadow-xs">
                🧭
              </span>
              <div>
                <h2 className="text-sm sm:text-base font-black text-gray-900">
                  Budget &amp; Cashflow Instellen
                </h2>
                <p className="text-[11px] text-gray-500">
                  Stap {step} van {totalSteps} — in 2 minuten volledig overzicht over je geld
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 font-bold text-sm"
              title="Sluiten"
            >
              ✕
            </button>
          </div>

          {/* Progress bar */}
          <div className="grid grid-cols-4 gap-1.5 mt-3.5">
            {[1, 2, 3, 4].map(s => (
              <button
                key={s}
                type="button"
                onClick={() => setStep(s)}
                className={`h-1.5 rounded-full transition-all ${
                  s <= step ? 'bg-blue-600' : 'bg-gray-200 hover:bg-gray-300'
                }`}
                aria-label={`Ga naar stap ${s}`}
              />
            ))}
          </div>
        </div>

        {/* Wizard Content (scrollable indien nodig) */}
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-4">
          {/* STAP 1: WELKOM & KERNBEGRIPPEN */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-black text-gray-900">
                  Zo weet je elke dag exact wat je veilig kunt uitgeven
                </h3>
                <p className="text-gray-600 mt-1 leading-relaxed">
                  De Budget-module kijkt tot <strong>62 dagen vooruit</strong> naar al je vaste kosten, inkomsten en buffers. Dit zijn de 4 getallen die je overal terugziet:
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-gray-200 space-y-1">
                  <div className="font-black text-gray-900">💰 Totaal Cash</div>
                  <p className="text-[11px] text-gray-600 leading-relaxed">
                    Al je geld op zicht-, spaar-, cash- en brokerrekeningen samen.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-50/60 border border-amber-200 space-y-1">
                  <div className="font-black text-amber-900">🛡️ Veiligheidsbuffers</div>
                  <p className="text-[11px] text-amber-900/80 leading-relaxed">
                    Het minimumbedrag dat je altijd op je rekeningen wilt houden als noodbuffer.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-1">
                  <div className="font-black text-emerald-900">✅ Vrij Besteedbaar</div>
                  <p className="text-[11px] text-emerald-900/80 leading-relaxed">
                    Wat je <strong>vandaag veilig kunt uitgeven</strong> nadat zowel je buffers als alle komende vaste kosten gereserveerd zijn.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-indigo-50/60 border border-indigo-200 space-y-1">
                  <div className="font-black text-indigo-900">📈 Belegbaar Overschot</div>
                  <p className="text-[11px] text-indigo-900/80 leading-relaxed">
                    Het netto overschot op rekeningen die je markeert als <em>Belegbaar</em> — direct gekoppeld aan je Portfolio.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STAP 2: REKENINGEN & BUFFERS */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-black text-gray-900">
                  Stap 2: Voeg je rekeningen &amp; buffers toe
                </h3>
                <p className="text-gray-600 mt-0.5">
                  Je hebt momenteel <strong>{accounts.length}</strong> {accounts.length === 1 ? 'rekening' : 'rekeningen'}. Voeg hier snel een extra rekening toe of ga verder naar de volgende stap.
                </p>
              </div>

              {/* Snelle presets */}
              <div className="flex flex-wrap gap-1.5">
                {QUICK_ACCOUNT_PRESETS.map(p => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => {
                      setAccName(p.name);
                      setAccType(p.purpose);
                      setAccInvestable(p.include);
                      setAccBuffer(p.buffer);
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-bold text-[11px]"
                  >
                    {p.icon} {p.name}
                  </button>
                ))}
              </div>

              <form onSubmit={handleQuickAddAccount} className="p-4 rounded-2xl bg-slate-50 border border-gray-200 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Naam rekening *</label>
                    <input
                      type="text"
                      value={accName}
                      onChange={(e) => setAccName(e.target.value)}
                      placeholder="bv. Zichtrekening privé"
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Type rekening</label>
                    <select
                      value={accType}
                      onChange={(e) => {
                        setAccType(e.target.value);
                        setAccInvestable(e.target.value === 'INVESTING');
                      }}
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                    >
                      <option value="DAILY_EXPENSES">💳 Zichtrekening</option>
                      <option value="EMERGENCY_BUFFER">🏦 Spaarrekening</option>
                      <option value="INVESTING">📈 Broker / Beleggen</option>
                      <option value="CASH">💵 Cash (Contant)</option>
                      <option value="OTHER">📁 Anders</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Huidig Saldo (€)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={accBalance}
                      onChange={(e) => setAccBalance(e.target.value)}
                      placeholder="bv. 1850.00"
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-black text-gray-900"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-700 mb-1">Veiligheidsbuffer (€)</label>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      value={accBuffer}
                      onChange={(e) => setAccBuffer(e.target.value)}
                      placeholder="bv. 500"
                      className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 font-bold text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={accInvestable}
                      onChange={(e) => setAccInvestable(e.target.checked)}
                      className="rounded text-blue-600"
                    />
                    <span>Beschikbaar om te beleggen</span>
                  </label>
                  <button
                    type="submit"
                    disabled={savingAcc}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black shadow-2xs disabled:opacity-50"
                  >
                    {savingAcc ? 'Toevoegen...' : '+ Rekening toevoegen'}
                  </button>
                </div>
              </form>

              {accounts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {accounts.map(a => (
                    <span key={a.account_id} className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[11px]">
                      ✓ {a.name} ({formatEur(a.amount)})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STAP 3: BELANGRIJKSTE VASTE POSTEN */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-base font-black text-gray-900">
                  Stap 3: Vul je vaste inkomsten, kosten &amp; overboekingen in
                </h3>
                <p className="text-gray-600 mt-0.5">
                  Je hebt momenteel <strong>{items.length}</strong> vaste {items.length === 1 ? 'post' : 'posten'}. Voeg hier snel je loon, huur/lening of maandelijkse spaaroverboeking toe.
                </p>
              </div>

              {accounts.length === 0 ? (
                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 font-bold">
                  Voeg eerst minstens 1 rekening toe in Stap 2 voordat je vaste posten aanmaakt.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_ITEM_PRESETS.map(p => (
                      <button
                        key={p.label}
                        type="button"
                        disabled={p.type === 'TRANSFER' && otherAccounts.length === 0}
                        onClick={() => {
                          setItemType(p.type);
                          setItemDesc(p.desc);
                          setItemDay(p.day);
                          setItemAmount(p.amount);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-[11px] disabled:opacity-40"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <form onSubmit={handleQuickAddItem} className="p-4 rounded-2xl bg-slate-50 border border-gray-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">Rekening</label>
                        <select
                          value={itemAccountId}
                          onChange={(e) => setItemAccountId(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                        >
                          {accounts.map(a => (
                            <option key={a.account_id} value={a.account_id}>{a.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-bold text-gray-700 mb-1">Type</label>
                        <select
                          value={itemType}
                          onChange={(e) => setItemType(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                        >
                          <option value="INCOME">➕ Vaste Inkomst (bv. Loon)</option>
                          <option value="EXPENSE">➖ Vaste Kost (bv. Lening/Huur)</option>
                          <option value="TRANSFER" disabled={otherAccounts.length === 0}>⇄ Interne Overboeking</option>
                        </select>
                      </div>
                    </div>

                    {itemType === 'TRANSFER' && otherAccounts.length > 0 && (
                      <div>
                        <label className="block font-bold text-blue-800 mb-1">Naar welke rekening?</label>
                        <select
                          value={itemTargetId}
                          onChange={(e) => setItemTargetId(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-blue-300 rounded-xl font-bold text-blue-950"
                        >
                          {otherAccounts.map(a => (
                            <option key={a.account_id} value={a.account_id}>{a.name}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-6">
                        <label className="block font-bold text-gray-700 mb-1">Omschrijving *</label>
                        <input
                          type="text"
                          value={itemDesc}
                          onChange={(e) => setItemDesc(e.target.value)}
                          placeholder="bv. Loon, Afbetaling lening..."
                          className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-semibold text-gray-900"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block font-bold text-gray-700 mb-1">Dag (1–31)</label>
                        <input
                          type="number"
                          min="1"
                          max="31"
                          value={itemDay}
                          onChange={(e) => setItemDay(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block font-bold text-gray-700 mb-1">Bedrag (€) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={itemAmount}
                          onChange={(e) => setItemAmount(e.target.value)}
                          placeholder="bv. 950"
                          className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-black text-gray-900"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingItem}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-2xs disabled:opacity-50"
                      >
                        {savingItem ? 'Toevoegen...' : '+ Vaste post toevoegen'}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </div>
          )}

          {/* STAP 4: KLAAR! ZO GEBRUIK JE HET ELKE DAG */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="text-center py-2">
                <div className="text-3xl mb-1.5">🎉</div>
                <h3 className="text-base font-black text-gray-900">Je bent helemaal klaar!</h3>
                <p className="text-gray-600 mt-0.5">
                  Zo haal je elke maand het meeste uit Budget &amp; Cashflow:
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="p-3 rounded-2xl bg-slate-50 border border-gray-200 flex items-start gap-3">
                  <span className="text-lg">1️⃣</span>
                  <div>
                    <div className="font-black text-gray-900">Check eerst &ldquo;Vrij Besteedbaar&rdquo;</div>
                    <p className="text-[11px] text-gray-600">
                      Zo weet je direct of een uitgave past zonder later in de maand onder je buffer te zakken.
                    </p>
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-gray-200 flex items-start gap-3">
                  <span className="text-lg">2️⃣</span>
                  <div>
                    <div className="font-black text-gray-900">Werk je saldo bij na een 🔔 herinnering</div>
                    <p className="text-[11px] text-gray-600">
                      Zodra vaste posten gepasseerd zijn, herinnert de app je eraan om je actuele saldo even te controleren.
                    </p>
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-gray-200 flex items-start gap-3">
                  <span className="text-lg">3️⃣</span>
                  <div>
                    <div className="font-black text-gray-900">Beleg veilig je &ldquo;Belegbaar Overschot&rdquo;</div>
                    <p className="text-[11px] text-gray-600">
                      Alleen echt overschot boven buffers en vaste kosten op je belegbare rekeningen verschijnt als <strong>BELEGBAAR CASH</strong> in de header.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 justify-center pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (onNavigateTab) onNavigateTab('cashflow');
                    onClose();
                  }}
                  className="px-4 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-extrabold"
                >
                  📈 Bekijk mijn Cashflow
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onNavigateTab) onNavigateTab('accounts');
                    onClose();
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-gray-800 font-extrabold"
                >
                  🏦 Beheer Rekeningen
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Wizard Footer */}
        <div className="px-5 py-3.5 border-t border-gray-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => (step > 1 ? setStep(step - 1) : onClose())}
            className="px-4 py-2 rounded-xl bg-white hover:bg-gray-100 text-gray-700 border border-gray-200 font-bold"
          >
            {step > 1 ? '← Vorige' : 'Later bekijken'}
          </button>

          {step < totalSteps ? (
            <button
              type="button"
              onClick={() => setStep(step + 1)}
              className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black shadow-xs"
            >
              Volgende →
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black shadow-xs"
            >
              Aan de slag! ✓
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default BudgetOnboardingWizard;

