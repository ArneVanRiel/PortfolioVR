import React, { useState, useEffect, useCallback } from 'react';
import http from '../../http-common';
import toast from 'react-hot-toast';
import AvailableBalance from '../dashboard/AvailableBalance';
import { isForeignBroker, readCapDeclaredBrokers, saveCapDeclaredBrokers } from '../../components/ui/CapReminderModal';

const isDefaultManualTobBroker = (brokerName) => {
  const b = String(brokerName || '').toLowerCase();
  return (
    b.includes('etoro') ||
    b.includes('trading 212') ||
    b.includes('trading212') ||
    b.includes('ibkr') ||
    b.includes('interactive brokers') ||
    b.includes('freedom24') ||
    b.includes('trade republic')
  );
};

const PortfolioSettings = () => {
  const [currency, setCurrency] = useState('EUR');
  const [exchangeRate, setExchangeRate] = useState(1.0);
  const [allowFractionalShares, setAllowFractionalShares] = useState(true);
  const [minOrderAmount, setMinOrderAmount] = useState(100);
  const [minOrderSkipThreshold, setMinOrderSkipThreshold] = useState(50);
  const [transactionFee, setTransactionFee] = useState(1.0);
  const [taxRatePct, setTaxRatePct] = useState(0.35);
  const [strategyMode, setStrategyMode] = useState(localStorage.getItem('strategy_mode') || 'arne_advies');
  const [role, setRole] = useState(localStorage.getItem('role') || 'user');
  
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingMode, setUpdatingMode] = useState(false);

  const userId = localStorage.getItem('userID') || 1;
  const isRealAdmin = Number(userId) === 1 || role === 'admin';
  const isPreview = isRealAdmin && Boolean(localStorage.getItem('admin_preview_role'));
  const isAdmin = isRealAdmin && !isPreview;

  const canViewBudget = (() => {
    if (isAdmin) return true;
    try {
      const raw = isPreview ? localStorage.getItem('admin_preview_permissions') : localStorage.getItem('user_permissions');
      const perms = raw ? JSON.parse(raw) : {};
      return Boolean(perms.canViewBudget);
    } catch {
      return false;
    }
  })();

  const [userBrokers, setUserBrokers] = useState([]);
  const [capDeclaredMap, setCapDeclaredMap] = useState(readCapDeclaredBrokers);
  const [brokerAutoTobOverrides, setBrokerAutoTobOverrides] = useState(() => {
    try {
      const raw = localStorage.getItem(`broker_auto_tob_overrides_${userId}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [brokerAutoDivRvOverrides, setBrokerAutoDivRvOverrides] = useState(() => {
    try {
      const raw = localStorage.getItem(`broker_auto_div_rv_overrides_${userId}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const getBrokerAutoTob = (brokerName) => {
    const key = String(brokerName || '').trim().toLowerCase();
    if (brokerAutoTobOverrides[key] !== undefined) return Boolean(brokerAutoTobOverrides[key]);
    return !isDefaultManualTobBroker(brokerName);
  };

  // Houdt de broker automatisch 30% Belgische roerende voorheffing (RV) in op dividenden?
  // Standaard: Belgische brokers = ja (true), buitenlandse brokers = nee (false -> zelf aangeven in Code 1444 boven €833)
  const getBrokerAutoDivRv = (brokerName) => {
    const key = String(brokerName || '').trim().toLowerCase();
    if (brokerAutoDivRvOverrides[key] !== undefined) return Boolean(brokerAutoDivRvOverrides[key]);
    return !isForeignBroker(brokerName);
  };

  const toggleBrokerAutoDivRv = (brokerName) => {
    const key = String(brokerName || '').trim().toLowerCase();
    if (!key) return;
    setBrokerAutoDivRvOverrides((prev) => {
      const currentAuto = prev[key] !== undefined ? Boolean(prev[key]) : !isForeignBroker(brokerName);
      const next = { ...prev, [key]: !currentAuto };
      try {
        localStorage.setItem(`broker_auto_div_rv_overrides_${userId}`, JSON.stringify(next));
        window.dispatchEvent(new Event('brokerAutoDivRvUpdated'));
      } catch {}
      toast.success(
        !currentAuto
          ? `${brokerName}: houdt automatisch 30% Belgische RV in (uitgesloten van Code 1444, wel terugvraagbaar via Code 1437).`
          : `${brokerName}: houdt geen Belgische RV in (meegenomen in Code 1444 boven €833 vrijstelling).`
      );
      return next;
    });
  };

  const toggleBrokerAutoTob = (brokerName) => {
    const key = String(brokerName || '').trim().toLowerCase();
    if (!key) return;
    setBrokerAutoTobOverrides((prev) => {
      const currentAuto = prev[key] !== undefined ? Boolean(prev[key]) : !isDefaultManualTobBroker(brokerName);
      const next = { ...prev, [key]: !currentAuto };
      try {
        localStorage.setItem(`broker_auto_tob_overrides_${userId}`, JSON.stringify(next));
        window.dispatchEvent(new Event('brokerAutoTobUpdated'));
      } catch {}
      toast.success(
        !currentAuto
          ? `${brokerName}: broker houdt TOB automatisch in (uitgesloten van DivTax).`
          : `${brokerName}: TOB zelf aangeven via DivTax.`
      );
      return next;
    });
  };

  const toggleCapDeclared = (brokerName) => {
    const key = String(brokerName || '').trim().toLowerCase();
    if (!key) return;
    const currentlyDeclared = Boolean(capDeclaredMap[key]);
    if (!currentlyDeclared) {
      const ok = window.confirm(
        `Bevestig je dat je jouw buitenlandse rekening bij ${brokerName} al officieel hebt gemeld bij het Centraal Aanspreekpunt (CAP) van de Nationale Bank (cappcc.nbb.be)?`
      );
      if (!ok) return;
    }
    const next = { ...capDeclaredMap, [key]: !currentlyDeclared };
    setCapDeclaredMap(next);
    saveCapDeclaredBrokers(next);
    toast.success(next[key] ? `${brokerName} bevestigd als gemeld bij NBB (CAP).` : `${brokerName} teruggezet op 'Nog niet gemeld'.`);
  };

  const fetchSettings = useCallback(async () => {
    try {
      const res = await http.get(`/auth/profile/${userId}`);
      setCurrency(res.data.default_currency || 'EUR');
      setExchangeRate(res.data.manual_exchange_rate || 1.0);
      if (res.data.allow_fractional_shares !== undefined) {
        setAllowFractionalShares(res.data.allow_fractional_shares !== false);
      }
      if (res.data.min_order_amount !== undefined && res.data.min_order_amount !== null) {
        setMinOrderAmount(res.data.min_order_amount);
      }
      if (res.data.min_order_skip_threshold !== undefined && res.data.min_order_skip_threshold !== null) {
        setMinOrderSkipThreshold(res.data.min_order_skip_threshold);
      }
      if (res.data.transaction_fee !== undefined && res.data.transaction_fee !== null) {
        setTransactionFee(res.data.transaction_fee);
      }
      if (res.data.tax_rate_pct !== undefined && res.data.tax_rate_pct !== null) {
        setTaxRatePct(res.data.tax_rate_pct);
      }
      if (res.data.strategy_mode) {
        setStrategyMode(res.data.strategy_mode);
        localStorage.setItem('strategy_mode', res.data.strategy_mode);
      }
      if (res.data.role) {
        setRole(res.data.role);
        localStorage.setItem('role', res.data.role);
      }
    } catch (err) {
      console.error('Fout bij laden van portfolio-instellingen:', err);
      toast.error('Kon portfolio-instellingen niet laden.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchSettings();
    // Haal de gebruikte brokers uit de transacties van deze gebruiker op voor CAP & TOB-inhouding
    http.get(`/portfolio/transactions?userId=${userId}&period=All`)
      .then((res) => {
        const seen = new Map();
        (res.data || []).forEach((t) => {
          const name = String(t.broker_name || (Number(t.broker_id) === 1 ? 'eToro' : '')).trim();
          if (!name || name.toLowerCase() === 'onbekend') return;
          const key = name.toLowerCase();
          if (!seen.has(key)) seen.set(key, { name, txCount: 0 });
          seen.get(key).txCount += 1;
        });
        setUserBrokers(Array.from(seen.values()).sort((a, b) => b.txCount - a.txCount));
      })
      .catch(() => {});
  }, [fetchSettings, userId]);

  const handleSavePortfolioSettings = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await http.put(`/auth/profile/${userId}`, {
        default_currency: currency,
        manual_exchange_rate: exchangeRate,
        allow_fractional_shares: allowFractionalShares,
        min_order_amount: Number(minOrderAmount),
        min_order_skip_threshold: Number(minOrderSkipThreshold),
        transaction_fee: Number(transactionFee),
        tax_rate_pct: Number(taxRatePct)
      });
      localStorage.setItem('preferred_currency', currency);
      toast.success('Portfolio- en brokerinstellingen succesvol opgeslagen!');
    } catch (err) {
      console.error('Fout bij opslaan:', err);
      toast.error(err.response?.data?.message || 'Fout bij opslaan instellingen.');
    } finally {
      setSaving(false);
    }
  };

  const handleModeSwitch = async (newMode) => {
    if (isAdmin || newMode === strategyMode) return;
    setUpdatingMode(true);
    try {
      const res = await http.put('/auth/mode', { strategy_mode: newMode });
      setStrategyMode(res.data.strategy_mode);
      localStorage.setItem('strategy_mode', res.data.strategy_mode);
      if (res.data.permissions) {
        localStorage.setItem('user_permissions', JSON.stringify(res.data.permissions));
      }
      window.dispatchEvent(new Event('authChanged'));
      toast.success(res.data.message || 'Gebruiksmodus bijgewerkt!');
    } catch (err) {
      console.error('Fout bij wijzigen gebruiksmodus:', err);
      toast.error(err.response?.data?.message || 'Kon gebruiksmodus niet wijzigen.');
    } finally {
      setUpdatingMode(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-gray-500">Portfolio-instellingen laden...</div>;
  }

  const foreignBrokers = userBrokers.filter((b) => isForeignBroker(b.name));

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      {/* Pagina Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <i className="ph-fill ph-sliders text-emerald-600"></i>
            Beleggingsinstellingen
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Beheer hier jouw broker-instellingen voor Belgische belastingen (CAP &amp; TOB), valuta en ordervoorkeuren.
          </p>
        </div>
      </div>

      {/* 1. Belgische Belastingen: CAP (NBB) & Broker TOB-inhouding */}
      <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <i className="ph-fill ph-bank text-emerald-600 text-xl"></i>
              <span>Belgische Belastingen: CAP (NBB) &amp; Broker TOB</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Stel eenmalig per broker in of je rekening al bij de Nationale Bank gemeld is en of de broker jouw TOB automatisch inhoudt.
            </p>
          </div>
          <a
            href="https://cappcc.nbb.be/"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs text-center shrink-0 transition-all"
          >
            NBB CAP-portaal openen ↗
          </a>
        </div>

        {/* Deel A: CAP-melding buitenlandse rekeningen */}
        <div className="space-y-2.5">
          <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
            Buitenlandse Rekeningen (Eenmalige CAP-melding bij NBB)
          </div>
          {foreignBrokers.length === 0 ? (
            <p className="text-xs text-slate-500 bg-[#F7F8FA] p-3.5 rounded-xl border border-slate-200/80">
              Nog geen buitenlandse brokers gedetecteerd in je transacties. Zodra je transacties toevoegt van bv. eToro, DEGIRO, Trading 212 of IBKR, kun je hier je CAP-melding afvinken.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {foreignBrokers.map((b) => {
                const key = b.name.toLowerCase();
                const declared = Boolean(capDeclaredMap[key]);
                return (
                  <div
                    key={b.name}
                    className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 ${
                      declared ? 'bg-emerald-50/40 border-emerald-200' : 'bg-amber-50/40 border-amber-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-extrabold text-slate-900">{b.name}</div>
                        <span className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                          declared
                            ? 'bg-emerald-100/80 text-emerald-800 border-emerald-200'
                            : 'bg-amber-100/80 text-amber-900 border-amber-200'
                        }`}>
                          {declared ? '✓ Gemeld bij NBB (CAP)' : '⚠ Nog niet gemeld'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {!declared && (
                        <a
                          href="https://cappcc.nbb.be/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 py-1.5 px-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700 text-center transition-colors"
                        >
                          Meld bij NBB ↗
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleCapDeclared(b.name)}
                        className={`flex-1 py-1.5 px-3 rounded-xl text-[11px] font-bold border transition-colors ${
                          declared
                            ? 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50 hover:text-slate-700'
                            : 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700 shadow-2xs'
                        }`}
                      >
                        {declared ? 'Ongedaan maken' : 'Markeer als gemeld'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Deel B: TOB & Dividend RV (30%) inhouding per broker */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
            TOB &amp; Dividendbelasting (30% RV) per Broker
          </div>
          {userBrokers.length === 0 ? (
            <p className="text-xs text-slate-500 bg-[#F7F8FA] p-3.5 rounded-xl border border-slate-200/80">
              Zodra je transacties in je grootboek staan, kun je hier per broker instellen of de broker TOB en 30% Belgische roerende voorheffing (dividenden) zelf inhoudt, of dat je dit zelf aangeeft.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {userBrokers.map((b) => {
                const isAutoTob = getBrokerAutoTob(b.name);
                const isAutoDivRv = getBrokerAutoDivRv(b.name);
                return (
                  <div
                    key={b.name}
                    className="p-4 rounded-2xl border border-slate-200 bg-[#F7F8FA] flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-extrabold text-slate-900">{b.name}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">{b.txCount} transacties</div>
                    </div>

                    {/* TOB schakelaar */}
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-600">Beurstaks (TOB)</span>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                          isAutoTob ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}>
                          {isAutoTob ? '✓ Ingehouden' : '⚠ Zelf (DivTax)'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleBrokerAutoTob(b.name)}
                        className="w-full py-1 px-2.5 rounded-lg bg-[#F7F8FA] hover:bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 transition-colors"
                      >
                        {isAutoTob ? 'Wijzig naar: Zelf aangeven' : 'Wijzig naar: Broker houdt in'}
                      </button>
                    </div>

                    {/* Dividend 30% Belgische RV schakelaar */}
                    <div className="p-2.5 rounded-xl bg-white border border-slate-200/80 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-600">Dividend RV (30%)</span>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                          isAutoDivRv ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}>
                          {isAutoDivRv ? '✓ Ingehouden' : '⚠ Zelf (Code 1444)'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleBrokerAutoDivRv(b.name)}
                        className="w-full py-1 px-2.5 rounded-lg bg-[#F7F8FA] hover:bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 transition-colors"
                      >
                        {isAutoDivRv ? 'Wijzig naar: Zelf (Code 1444)' : 'Wijzig naar: Broker houdt RV in'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. Financiën & Beschikbaar Vermogen (enkel als gebruiker Budget-toegang heeft) */}
      {canViewBudget && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200/80">
          <AvailableBalance />
        </div>
      )}

      {/* 2. Valuta, Broker & Order Instellingen Formulier */}
      <form onSubmit={handleSavePortfolioSettings} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Valuta & Wisselkoers */}
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-3 pb-2 border-b border-gray-100">
                <i className="ph-fill ph-currency-circle-dollar text-blue-600 text-xl"></i>
                <h2 className="text-lg font-bold text-gray-900">Standaardvaluta &amp; Wisselkoers</h2>
              </div>
              <p className="text-xs text-gray-500 mb-4 leading-relaxed">
                Stel de basisvaluta in voor je portefeuilleoverzichten en analyses.
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                    Standaard Valuta
                  </label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none bg-white font-semibold text-gray-800"
                  >
                    <option value="EUR">EUR (€) — Euro</option>
                    <option value="USD">USD ($) — Amerikaanse Dollar</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                    Handmatige Wisselkoers (Conversiefactor)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Bijv. 1 USD = 0.86 EUR &rarr; vul 0.86 in. Wordt gebruikt voor historische wisselkoersomrekeningen.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Broker Regels: Deelaandelen */}
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-3 pb-2 border-b border-gray-100">
                <i className="ph-fill ph-chart-pie-slice text-indigo-600 text-xl"></i>
                <h2 className="text-lg font-bold text-gray-900">Orderberekening &amp; Deelaandelen</h2>
              </div>
              <p className="text-xs text-gray-500 mb-4 leading-relaxed">
                Kies of de Strategie Assistent hele of deelaandelen moet voorstellen op basis van jouw broker.
              </p>

              {/* Checkbox Deelaandelen */}
              <div className="p-4 bg-gray-50/80 rounded-xl border border-gray-200">
                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allowFractionalShares}
                    onChange={(e) => setAllowFractionalShares(e.target.checked)}
                    className="w-4 h-4 mt-0.5 text-blue-600 rounded focus:ring-blue-500 border-gray-300"
                  />
                  <div>
                    <span className="text-sm font-bold text-gray-900 block">
                      Deelaandelen (Fractionele Orders) Toestaan
                    </span>
                    <span className="text-xs text-gray-500 leading-relaxed block mt-1">
                      Wanneer ingeschakeld, worden aankoop- en verkooporders automatisch <strong>afgerond op 0,1 stuks</strong> (bv. bij Trade Republic of eToro). Zet dit uit als je broker enkel hele aandelen toestaat (bv. DEGIRO of Bolero).
                    </span>
                  </div>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Drempels & Kosten */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <div className="flex items-center gap-2 mb-3 pb-2 border-b border-gray-100">
            <i className="ph-fill ph-calculator text-emerald-600 text-xl"></i>
            <h2 className="text-lg font-bold text-gray-900">Orderdrempels &amp; Transactiekosten</h2>
          </div>
          <p className="text-xs text-gray-500 mb-5">
            Deze parameters zorgen ervoor dat er geen oneconomisch kleine orders worden berekend.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                Minimum Orderbedrag (€)
              </label>
              <input
                type="number"
                min="10"
                step="10"
                value={minOrderAmount}
                onChange={(e) => setMinOrderAmount(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Standaard <strong>€ 100</strong>. Orders net boven de ondergrens worden afgerond naar dit bedrag.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                Ondergrens / Niet Kopen onder (€)
              </label>
              <input
                type="number"
                min="5"
                step="5"
                value={minOrderSkipThreshold}
                onChange={(e) => setMinOrderSkipThreshold(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Standaard <strong>€ 50</strong>. Orders onder deze drempel worden overgeslagen.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                Transactiekost per Order (€)
              </label>
              <input
                type="number"
                min="0"
                step="0.5"
                value={transactionFee}
                onChange={(e) => setTransactionFee(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Vast tarief van je broker (bv. € 1 bij Trade Republic, € 2.50 bij DEGIRO).
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1.5">
                Beurstaks / TOB Tarief (%)
              </label>
              <input
                type="number"
                min="0"
                step="0.05"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Standaard <strong>0,35%</strong> (Belgische beurstaks voor aandelen).
              </p>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm rounded-xl transition-all shadow-sm flex items-center gap-2 disabled:opacity-50"
            >
              <i className="ph-bold ph-floppy-disk"></i>
              {saving ? 'Opslaan...' : 'Instellingen Opslaan'}
            </button>
          </div>
        </div>
      </form>

      {/* 3. Gebruiksmodus (enkel voor Admin) */}
      {isAdmin && (
      <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200/80">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 mb-4 border-b pb-3">
          <div>
            <h2 className="text-xl font-bold text-gray-900">Mijn Gebruiksmodus</h2>
            <p className="text-sm text-gray-500">
              Kies hoe je PortfolioVR wilt gebruiken: puur als portfolio tracker of inclusief datagedreven advies.
            </p>
          </div>
          {isAdmin && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300 self-start md:self-center">
              👑 Beheerder (User 1 — Volledige Toegang)
            </span>
          )}
        </div>

        {isAdmin ? (
          <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 text-sm text-amber-900">
            Als beheerder (<strong>User 1</strong>) heb je altijd toegang tot alle modules en formules. Voor overige gebruikers beheer je de rechten centraal via het <strong>Beheerderspaneel</strong> in de zijbalk.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Modus 1: Enkel Portfolio Tracking */}
            <button
              type="button"
              disabled={updatingMode}
              onClick={() => handleModeSwitch('portfolio_only')}
              className={`text-left p-5 rounded-xl border-2 transition-all flex flex-col justify-between ${
                strategyMode === 'portfolio_only'
                  ? 'border-blue-600 bg-blue-50/50 shadow-sm'
                  : 'border-gray-200 hover:border-gray-300 bg-white'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-base font-bold text-gray-900">📊 Modus 1: Enkel Portfolio Bijhouden</span>
                  {strategyMode === 'portfolio_only' && (
                    <span className="text-xs font-bold bg-blue-600 text-white px-2.5 py-0.5 rounded-full">Actief</span>
                  )}
                </div>
                <p className="text-xs text-gray-600 leading-relaxed">
                  Gebruik de app puur om je eigen aandelen, rendement, dividenden, spreiding, transacties en Belgische belastingen overzichtelijk bij te houden — zonder strategie-advies of koop/verkoopmeldingen.
                </p>
              </div>
            </button>

            {/* Modus 2: Portfolio + Advies */}
            <button
              type="button"
              disabled={updatingMode}
              onClick={() => handleModeSwitch('arne_advies')}
              className={`text-left p-5 rounded-xl border-2 transition-all flex flex-col justify-between ${
                strategyMode === 'arne_advies'
                  ? 'border-indigo-600 bg-indigo-50/50 shadow-sm'
                  : 'border-gray-200 hover:border-gray-300 bg-white'
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-base font-bold text-gray-900">⚡ Modus 2: Portfolio + Strategie Advies</span>
                  {strategyMode === 'arne_advies' && (
                    <span className="text-xs font-bold bg-indigo-600 text-white px-2.5 py-0.5 rounded-full">Actief</span>
                  )}
                </div>
                <p className="text-xs text-gray-600 leading-relaxed">
                  Alles uit Modus 1, aangevuld met objectieve, datagedreven koop-, verkoop- en herbalanceeradviezen berekend op jouw eigen portefeuille en cash.
                </p>
              </div>
            </button>
          </div>
        )}
      </div>
      )}
    </div>
  );
};

export default PortfolioSettings;
