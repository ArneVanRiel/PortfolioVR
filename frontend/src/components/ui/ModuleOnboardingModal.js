import React, { useState } from 'react';
import http from '../../http-common';
import toast from 'react-hot-toast';
import { BrandLogoMark } from './BrandVisuals';

export const MODULE_CATALOG = [
  {
    key: 'portfolio',
    permKey: 'canViewPortfolio',
    title: 'Portfolio & Belgische Fiscus',
    subtitle: 'Gratis basis + Premium extra’s',
    desc: 'Volg je beleggingen op, importeer CSV-bestanden en bereken automatisch TOB, dividenden en meerwaardebelasting 2026.',
    freeFeatures: ['Overzicht van je posities & broker-cash', 'Transacties handmatig & via CSV/Excel import', 'Volledig Belgisch Fiscus & TOB dashboard + betaalgids'],
    proFeatures: ['Automatische Broker API-koppeling (eToro / DEGIRO Sync)', 'Spreiding, Groei (XIRR), Dividenden-kalender & Metrics'],
    icon: 'ph-briefcase',
    defaultOn: true,
  },
  {
    key: 'budget',
    permKey: 'canViewBudget',
    title: 'Budget & Cashflow',
    subtitle: 'Premium module',
    desc: 'Beheer je zicht- en spaarrekeningen, vaste kosten, noodbuffer en gedeelde gezinsrekeningen.',
    freeFeatures: ['Koppeling met vrije broker-cash op de achtergrond'],
    proFeatures: ['Onbeperkte rekeningen & spaardoelen', '62-dagen cashflow-prognose & gedeelde partnerrekening'],
    icon: 'ph-wallet',
    defaultOn: false,
  },
  {
    key: 'analysis',
    permKey: 'canViewAnalysis',
    title: 'Aandelen & ETF Analyse',
    subtitle: 'Premium module',
    desc: 'Koersgrafieken, technische indicatoren (MACD) en uitgebreide aandelencatalogus.',
    freeFeatures: ['Basis koersopvolging van je eigen posities'],
    proFeatures: ['MACD-signalen & uitgebreide koersgrafieken', 'Volledige aandelencatalogus & kwartaalcijfers'],
    icon: 'ph-chart-line-up',
    defaultOn: false,
  },
  {
    key: 'strategy',
    permKey: 'canViewStrategyBuilder',
    title: 'Strategie & Backtest',
    subtitle: 'Premium module',
    desc: 'Bouw je eigen beleggingsregels (DCA, herbalanceren, dip-buying) en test ze historisch.',
    freeFeatures: [],
    proFeatures: ['Eigen strategie-regels & maandelijkse koopadviezen', 'Historische backtester t.o.v. S&P 500 / MSCI World'],
    icon: 'ph-sliders-horizontal',
    defaultOn: false,
  },
];

const DEFAULT_ORDER = MODULE_CATALOG.map((m) => m.key);

const ModuleOnboardingModal = ({ isOpen, permissions = {}, appCatalog = null, proFeatures = null, initialModules = null, onComplete }) => {
  const [selected, setSelected] = useState(() => ({
    portfolio: true,
    budget: Boolean(initialModules?.budget && permissions.canViewBudget),
    analysis: Boolean(initialModules?.analysis && permissions.canViewAnalysis),
    strategy: Boolean(initialModules?.strategy && permissions.canViewStrategyBuilder),
    dashboard: Boolean(initialModules?.dashboard && permissions.canViewDashboard),
  }));
  const [order, setOrder] = useState(() => {
    const raw = Array.isArray(initialModules?.order) ? initialModules.order.filter((k) => DEFAULT_ORDER.includes(k)) : [...DEFAULT_ORDER];
    DEFAULT_ORDER.forEach((k) => { if (!raw.includes(k)) raw.push(k); });
    return raw;
  });
  const [defaultStart, setDefaultStart] = useState(() => initialModules?.defaultStart || 'portfolio');
  const [expandedInfoKey, setExpandedInfoKey] = useState(null);
  const [saving, setSaving] = useState(false);

  if (!isOpen) return null;

  const isAllowed = (mod) => {
    if (mod.key === 'portfolio') return permissions.canViewPortfolio !== false;
    return Boolean(permissions[mod.permKey]);
  };

  const toggleModule = (mod) => {
    if (!isAllowed(mod)) {
      setExpandedInfoKey((prev) => (prev === mod.key ? null : mod.key));
      toast('Dit tabblad is onderdeel van Premium. Bekijk hieronder wat erin zit!', { icon: '⚡' });
      return;
    }
    setSelected((prev) => {
      const next = { ...prev, [mod.key]: !prev[mod.key] };
      if (!Object.values(next).some(Boolean)) {
        toast.error('Minstens één tabblad moet actief blijven.');
        return prev;
      }
      if (!next[defaultStart]) {
        const firstActive = order.find((k) => next[k]) || 'portfolio';
        setDefaultStart(firstActive);
      }
      return next;
    });
  };

  const moveOrder = (key, direction) => {
    setOrder((prev) => {
      const idx = prev.indexOf(key);
      if (idx === -1) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[targetIdx]] = [copy[targetIdx], copy[idx]];
      return copy;
    });
  };

  const saveAndClose = async (modulesToSave, customOrder = order, customStart = defaultStart) => {
    setSaving(true);
    try {
      const payload = {
        portfolio: modulesToSave.portfolio !== false,
        budget: Boolean(modulesToSave.budget && permissions.canViewBudget),
        analysis: Boolean(modulesToSave.analysis && permissions.canViewAnalysis),
        strategy: Boolean(modulesToSave.strategy && permissions.canViewStrategyBuilder),
        dashboard: Boolean(modulesToSave.dashboard && permissions.canViewDashboard),
        order: customOrder,
        defaultStart: modulesToSave[customStart] ? customStart : 'portfolio',
      };
      if (!['portfolio', 'budget', 'analysis', 'strategy', 'dashboard'].some((k) => payload[k])) {
        payload.portfolio = true;
      }
      await http.put('/auth/modules', { enabled_modules: payload });
      localStorage.setItem('enabled_modules', JSON.stringify(payload));
      localStorage.setItem('onboarding_completed', 'true');
      if (onComplete) onComplete(payload);
    } catch (err) {
      const fallback = { portfolio: true, budget: false, analysis: false, strategy: false, dashboard: false, order: [...DEFAULT_ORDER], defaultStart: 'portfolio' };
      localStorage.setItem('enabled_modules', JSON.stringify(fallback));
      localStorage.setItem('onboarding_completed', 'true');
      if (onComplete) onComplete(fallback);
    } finally {
      setSaving(false);
    }
  };

  // Filter eerst op Niveau 1 (appCatalog) en toon vergrendelde PRO-modules enkel als ze in een ACTIEVE hogere rol (proFeatures) staan!
  const hasAnyActivePro = Boolean(proFeatures && Object.values(proFeatures).some(Boolean));
  const orderedCatalog = order
    .map((k) => MODULE_CATALOG.find((m) => m.key === k))
    .filter((m) => {
      if (!m) return false;
      if (appCatalog && !appCatalog[m.permKey]) return false;
      if (isAllowed(m)) return true;
      return Boolean(proFeatures && proFeatures[m.permKey]);
    });

  const activeChoices = orderedCatalog.filter((m) => isAllowed(m) && selected[m.key]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4">
      <div className="bg-white w-full max-w-xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 flex items-start justify-between gap-3 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-3">
            <BrandLogoMark className="w-10 h-10 shrink-0" />
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Stel jouw Portfolio<span className="text-emerald-600">VR</span> in
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Kies welke tabbladen je wilt zien, bepaal de volgorde en kies je startpagina.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => saveAndClose({ portfolio: true, budget: false, analysis: false, strategy: false, dashboard: false }, [...DEFAULT_ORDER], 'portfolio')}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            title="Overslaan (start met standaard Portfolio)"
          >
            <i className="ph-bold ph-x text-lg"></i>
          </button>
        </div>

        {/* Modules lijst met volgorde & Gratis/Premium uitleg */}
        <div className="p-4 sm:p-6 space-y-2.5 overflow-y-auto flex-1">
          {orderedCatalog.map((mod, idx) => {
            const allowed = isAllowed(mod);
            const checked = allowed && Boolean(selected[mod.key]);
            const isExpanded = expandedInfoKey === mod.key;
            return (
              <div
                key={mod.key}
                className={`rounded-2xl border transition-all overflow-hidden ${
                  checked
                    ? 'bg-emerald-50/50 border-emerald-500 ring-1 ring-emerald-500/20'
                    : allowed
                      ? 'bg-white border-slate-200 hover:border-slate-300'
                      : 'bg-slate-50/80 border-slate-200/80'
                }`}
              >
                <div className="p-3.5 flex items-start justify-between gap-2.5">
                  <div
                    onClick={() => toggleModule(mod)}
                    className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer"
                  >
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      checked ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'
                    }`}>
                      <i className={`ph-fill ${mod.icon} text-lg`}></i>
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">{mod.title}</span>
                        {!allowed && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">
                            🔒 PRO
                          </span>
                        )}
                        {mod.key === 'portfolio' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800">
                            Standaard
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{mod.desc}</p>
                    </div>
                  </div>

                  {/* Acties rechts: Info, Volgorde ↑↓ en Checkbox */}
                  <div className="flex items-center gap-1 shrink-0 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setExpandedInfoKey(isExpanded ? null : mod.key)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 transition-colors"
                      title="Bekijk gratis & premium functies van dit tabblad"
                    >
                      <i className="ph-bold ph-info text-base"></i>
                    </button>
                    {allowed && (
                      <div className="flex flex-col">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveOrder(mod.key, 'up')}
                          className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                          title="Omhoog verplaatsen"
                        >
                          <i className="ph-bold ph-caret-up text-xs"></i>
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedCatalog.length - 1}
                          onClick={() => moveOrder(mod.key, 'down')}
                          className="p-0.5 text-slate-400 hover:text-slate-800 disabled:opacity-25"
                          title="Omlaag verplaatsen"
                        >
                          <i className="ph-bold ph-caret-down text-xs"></i>
                        </button>
                      </div>
                    )}
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!allowed}
                      onChange={() => toggleModule(mod)}
                      className="w-4 h-4 ml-1 text-emerald-600 rounded border-slate-300 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Uitklapbare uitleg per tabblad: Gratis vs. Premium */}
                {isExpanded && (
                  <div className="px-4 pb-3.5 pt-2 border-t border-slate-200/70 bg-white/80 text-xs space-y-2">
                    {mod.freeFeatures.length > 0 && (
                      <div>
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 mb-1">
                          ✓ Inbegrepen in Gratis
                        </div>
                        <ul className="space-y-0.5 text-slate-600">
                          {mod.freeFeatures.map((f, i) => <li key={i}>• {f}</li>)}
                        </ul>
                      </div>
                    )}
                    {hasAnyActivePro && mod.proFeatures.length > 0 && (
                      <div>
                        <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-700 mb-1">
                          ⚡ Extra in Premium
                        </div>
                        <ul className="space-y-0.5 text-slate-600">
                          {mod.proFeatures.map((f, i) => <li key={i}>• {f}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Standaard startpagina kiezen (wanneer gebruiker meerdere actieve tabbladen heeft) */}
          {activeChoices.length > 1 && (
            <div className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 mt-2">
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <i className="ph-fill ph-house text-emerald-600 text-base"></i>
                <span>Open app standaard op:</span>
              </div>
              <select
                value={defaultStart}
                onChange={(e) => setDefaultStart(e.target.value)}
                className="px-3 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded-xl outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {activeChoices.map((m) => (
                  <option key={m.key} value={m.key}>{m.title}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Footer knoppen */}
        <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={() => saveAndClose({ portfolio: true, budget: false, analysis: false, strategy: false, dashboard: false }, [...DEFAULT_ORDER], 'portfolio')}
            className="text-xs font-bold text-slate-500 hover:text-slate-800"
          >
            Overslaan (standaard)
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => saveAndClose(selected, order, defaultStart)}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm transition-all disabled:opacity-50"
          >
            {saving ? 'Opslaan...' : 'Opslaan & starten →'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ModuleOnboardingModal;
