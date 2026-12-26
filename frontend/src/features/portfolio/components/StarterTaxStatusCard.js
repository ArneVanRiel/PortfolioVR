import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { isForeignBroker, readCapDeclaredBrokers } from '../../../components/ui/CapReminderModal';

const KNOWN_ETF_TOB_ISIN = {
  IE00B4L5Y983: 0.0012, IE00BFY0GT14: 0.0012, IE000716YHJ7: 0.0012, IE0003XJA0J9: 0.0012,
  IE00B5BMR087: 0.0012, IE00B3XXRP09: 0.0012, IE00BFMXXD54: 0.0012, IE00BKM4GZ66: 0.0012,
  IE00B3RBWM25: 0.0012, IE00B53SZB19: 0.0012, IE00B3WJKG14: 0.0012, IE00B3YLTY66: 0.0012,
  IE00B6R52259: 0.0012, IE00B8GKDB10: 0.0012, IE00BKX55T58: 0.0012, LU1781541179: 0.0012,
  IE000BI8OT95: 0.0012, IE000FJJZA01: 0.0012, IE00B4ND3602: 0.0012,
  IE00BK5BQT80: 0.0132, IE00BK5BR626: 0.0132, IE00BK5BQV03: 0.0132, IE00BK5BR733: 0.0132,
  IE00BK5BQX27: 0.0132, IE00B441G979: 0.0132, LU0274208692: 0.0132,
};

const KNOWN_ETF_TOB_TICKER = {
  IWDA: 0.0012, EUNL: 0.0012, SWRD: 0.0012, WEBN: 0.0012, CSPX: 0.0012, SXR8: 0.0012,
  VUSA: 0.0012, VUAA: 0.0012, EMIM: 0.0012, VWRL: 0.0012, VGWL: 0.0012, VGWD: 0.0012,
  VHYL: 0.0012, CNDX: 0.0012, SXRV: 0.0012, QDVE: 0.0012, IMIE: 0.0012, SPYI: 0.0012,
  IUSQ: 0.0012, FWIA: 0.0012, FWRA: 0.0012,
  VWCE: 0.0132, VGWE: 0.0132, VHVE: 0.0132, VFEA: 0.0132, IWDE: 0.0132,
};

const resolveEffectiveTobRate = ({ ticker, isin, assetType, dbRate }) => {
  const typeUpper = String(assetType || '').toUpperCase();
  const cleanIsin = String(isin || '').trim().toUpperCase();
  const baseTicker = String(ticker || '').trim().toUpperCase().split('.')[0];
  const isCrypto = typeUpper.includes('CRYPTO');
  const isEtf = typeUpper.includes('ETF') || typeUpper.includes('FUND');
  const parsedDb = dbRate !== undefined && dbRate !== null && !isNaN(parseFloat(dbRate)) ? parseFloat(dbRate) : null;

  if (parsedDb !== null && Math.abs(parsedDb - 0.0035) > 0.00005) return parsedDb;
  if (isCrypto) return 0;
  if (cleanIsin && KNOWN_ETF_TOB_ISIN[cleanIsin] !== undefined) return KNOWN_ETF_TOB_ISIN[cleanIsin];
  if (baseTicker && KNOWN_ETF_TOB_TICKER[baseTicker] !== undefined) return KNOWN_ETF_TOB_TICKER[baseTicker];
  if (isEtf && (cleanIsin.startsWith('IE') || cleanIsin.startsWith('LU'))) return 0.0012;
  return parsedDb !== null ? parsedDb : 0.0035;
};

// Exact dezelfde TOB-deadline berekening als TaxesTab.js: laatste dag van de 2e maand na transactiemaand
const getTobDeadlineDate = (monthKey) => {
  if (!monthKey || !monthKey.includes('-')) return null;
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr); // 1..12
  return new Date(y, m + 2, 0, 23, 59, 59);
};

const getTobDeadlineLabel = (monthKey) => {
  const deadlineDate = getTobDeadlineDate(monthKey);
  if (!deadlineDate) return '';
  return deadlineDate.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' });
};

const StarterTaxStatusCard = ({
  rawTransactions = [],
  rawHoldings = [],
  displayCurrency = 'EUR',
  formatCurrency,
  onOpenTaxesTab,
  onOpenTaxGuide,
  isIncognito = false,
}) => {
  const uidKey = localStorage.getItem('userID') || 'default';
  const [capDeclaredMap, setCapDeclaredMap] = useState(readCapDeclaredBrokers);
  const [brokerAutoTobOverrides, setBrokerAutoTobOverrides] = useState(() => {
    try {
      const raw = localStorage.getItem(`broker_auto_tob_overrides_${uidKey}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [stockTobOverrides, setStockTobOverrides] = useState(() => {
    try {
      const raw = localStorage.getItem(`stock_tob_overrides_${uidKey}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [showDetails, setShowDetails] = useState(() => {
    return localStorage.getItem(`starter_checklist_collapsed_${uidKey}`) !== 'true';
  });

  useEffect(() => {
    const syncCap = () => setCapDeclaredMap(readCapDeclaredBrokers());
    const syncAutoTob = () => {
      try {
        const raw = localStorage.getItem(`broker_auto_tob_overrides_${uidKey}`);
        setBrokerAutoTobOverrides(raw ? JSON.parse(raw) : {});
      } catch {}
    };
    const syncStockTob = () => {
      try {
        const raw = localStorage.getItem(`stock_tob_overrides_${uidKey}`);
        setStockTobOverrides(raw ? JSON.parse(raw) : {});
      } catch {}
    };
    window.addEventListener('capDeclaredUpdated', syncCap);
    window.addEventListener('brokerAutoTobUpdated', syncAutoTob);
    window.addEventListener('stockTobOverridesUpdated', syncStockTob);
    return () => {
      window.removeEventListener('capDeclaredUpdated', syncCap);
      window.removeEventListener('brokerAutoTobUpdated', syncAutoTob);
      window.removeEventListener('stockTobOverridesUpdated', syncStockTob);
    };
  }, [uidKey]);

  const statusSummary = useMemo(() => {
    const tobRates = {};
    (rawHoldings || []).forEach((h) => {
      const tk = String(h.ticker || '').toUpperCase();
      if (!tk) return;
      tobRates[tk] = resolveEffectiveTobRate({
        ticker: tk,
        isin: h.isin,
        assetType: h.asset_type,
        dbRate: h.tob_rate,
      });
    });
    (rawTransactions || []).forEach((t) => {
      const tk = String(t.ticker_symbol || '').toUpperCase();
      if (!tk) return;
      if (tobRates[tk] === undefined) {
        tobRates[tk] = resolveEffectiveTobRate({
          ticker: tk,
          isin: t.isin || t.stock_isin,
          assetType: t.asset_type,
          dbRate: t.tob_rate,
        });
      }
    });
    Object.entries(stockTobOverrides || {}).forEach(([tk, r]) => {
      const parsed = parseFloat(r);
      if (!isNaN(parsed)) tobRates[String(tk).toUpperCase()] = parsed;
    });

    const foreignBrokersSet = new Set();
    const monthlyData = {};
    const currentYear = new Date().getFullYear();
    let dividendsThisYearEur = 0;

    (rawTransactions || []).forEach((t) => {
      const rawBrokerLabel = t.broker_name || t._brokerName || (Number(t.broker_id) === 1 ? 'eToro' : 'Broker');
      const bKey = String(rawBrokerLabel).trim().toLowerCase();
      if (rawBrokerLabel && isForeignBroker(rawBrokerLabel)) {
        foreignBrokersSet.add(rawBrokerLabel);
      }

      const txType = String(t.transaction_type || '').trim().toUpperCase();
      const quantity = Math.abs(parseFloat(t.quantity) || 0);
      const price = Math.abs(parseFloat(t.price) || 0);
      const tTaxes = Math.abs(parseFloat(t.taxes) || 0);
      const isUsd = String(t.currency || '').toUpperCase() === 'USD';
      let exRate = parseFloat(t.exchange_rate);
      if (isUsd && (!exRate || exRate === 1 || exRate === 0)) {
        exRate = parseFloat(t.historical_exchange_rate) || 1;
      } else if (!exRate) {
        exRate = 1;
      }

      const valueNative = quantity * price;
      const valueEur = isUsd ? (valueNative / exRate) : valueNative;
      const dateObj = new Date(t.purchase_time);
      if (isNaN(dateObj.getTime())) return;

      if (txType === 'DIVIDEND' && dateObj.getFullYear() === currentYear) {
        const taxesEur = isUsd ? (tTaxes / exRate) : tTaxes;
        dividendsThisYearEur += Math.max(0, valueEur - taxesEur);
        return;
      }

      if (txType !== 'BUY' && txType !== 'SELL') return;

      const isManualTobBroker = brokerAutoTobOverrides[bKey] !== undefined
        ? !Boolean(brokerAutoTobOverrides[bKey])
        : isForeignBroker(rawBrokerLabel);
      if (!isManualTobBroker) return;

      const tkUpper = String(t.ticker_symbol || '').toUpperCase();
      const rate = tobRates[tkUpper] !== undefined ? tobRates[tkUpper] : 0.0035;
      const tobCostEur = valueEur * rate;
      const tobCostDisplay = displayCurrency === 'EUR' ? tobCostEur : (tobCostEur * exRate);
      const monthKey = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;

      if (!monthlyData[monthKey]) {
        monthlyData[monthKey] = { month: monthKey, amount: 0, allPaid: true };
      }
      monthlyData[monthKey].amount += tobCostDisplay;
      if (!t.tob_paid) monthlyData[monthKey].allPaid = false;
    });

    const nowDate = new Date();
    const monthlyArr = Object.values(monthlyData)
      .sort((a, b) => b.month.localeCompare(a.month))
      .map((m) => {
        const deadlineDate = getTobDeadlineDate(m.month);
        const isOverdue = !m.allPaid && m.amount > 0 && deadlineDate && deadlineDate < nowDate;
        return { ...m, deadlineDate, isOverdue };
      });

    const unpaidMonths = monthlyArr.filter((m) => !m.allPaid && m.amount > 0);
    const currentUnpaidMonths = unpaidMonths.filter((m) => !m.isOverdue);
    const overdueMonths = unpaidMonths.filter((m) => m.isOverdue);

    const totalCurrentUnpaid = currentUnpaidMonths.reduce((s, m) => s + m.amount, 0);
    const nextActionMonth = currentUnpaidMonths.length > 0
      ? currentUnpaidMonths[currentUnpaidMonths.length - 1]
      : null;

    const foreignBrokers = Array.from(foreignBrokersSet);
    const undeclaredCapBrokers = foreignBrokers.filter((b) => !capDeclaredMap[String(b).trim().toLowerCase()]);

    return {
      foreignBrokers,
      undeclaredCapBrokers,
      totalCurrentUnpaid,
      currentUnpaidCount: currentUnpaidMonths.length,
      overdueCount: overdueMonths.length,
      nextActionMonthKey: nextActionMonth?.month || null,
      nextDeadlineLabel: nextActionMonth ? getTobDeadlineLabel(nextActionMonth.month) : '',
      dividendsThisYearEur,
      dividendsUnderExemption: dividendsThisYearEur <= 833,
      allGood: totalCurrentUnpaid < 0.01 && undeclaredCapBrokers.length === 0,
    };
  }, [rawTransactions, rawHoldings, displayCurrency, capDeclaredMap, brokerAutoTobOverrides, stockTobOverrides]);

  const toggleDetails = () => {
    setShowDetails((prev) => {
      const next = !prev;
      localStorage.setItem(`starter_checklist_collapsed_${uidKey}`, String(!next));
      return next;
    });
  };

  const formatAmt = (val) => {
    if (isIncognito) return '€ ••••';
    if (formatCurrency) return formatCurrency(val);
    return new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(val || 0);
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-4 sm:p-5 space-y-3.5">
      {/* Exact dezelfde krachtige 1-vraag-1-getal kaart als op /welcome! */}
      <div
        className={`rounded-2xl p-4 sm:p-5 border transition-colors ${
          statusSummary.allGood
            ? 'bg-emerald-50/70 border-emerald-200/80'
            : 'bg-amber-50/70 border-amber-200'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1.5">
            <div className="text-xs font-bold text-slate-600">
              Moet ik deze maand iets aangeven bij de fiscus?
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 tabular-nums privacy-blur">
                {formatAmt(statusSummary.totalCurrentUnpaid)}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${
                  statusSummary.allGood
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}
              >
                <i className={`ph-fill ${statusSummary.allGood ? 'ph-check-circle' : 'ph-clock'}`}></i>
                <span>
                  {statusSummary.allGood
                    ? 'Alles is in orde'
                    : statusSummary.nextDeadlineLabel
                      ? `Vóór ${statusSummary.nextDeadlineLabel}`
                      : 'Actie nodig'}
                </span>
              </span>
              {statusSummary.overdueCount > 0 && (
                <span className="text-[11px] font-bold text-rose-600">
                  + {statusSummary.overdueCount} vervallen
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
              {statusSummary.allGood
                ? 'Je buitenlandse rekening is gemeld, je actuele beurstaks staat op € 0 en je bent volledig bij.'
                : statusSummary.totalCurrentUnpaid >= 0.01
                  ? `${statusSummary.currentUnpaidCount} actuele TOB-${statusSummary.currentUnpaidCount === 1 ? 'maand' : 'maanden'} open. Open je 1-klik invulkaart voor DivTax of download je ingevulde PDF.`
                  : `Je hebt nog een buitenlandse rekening (${statusSummary.undeclaredCapBrokers.join(', ')}) die eenmalig gemeld moet worden bij de NBB (CAP).`}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
            {onOpenTaxesTab && (
              <button
                type="button"
                onClick={onOpenTaxesTab}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center gap-1.5"
              >
                <span>{statusSummary.allGood ? 'Open Belastingen' : 'Bekijk stappenplan'}</span>
                <i className="ph-bold ph-arrow-right text-xs"></i>
              </button>
            )}
            <button
              type="button"
              onClick={toggleDetails}
              className="p-2.5 bg-white/90 hover:bg-white text-slate-600 border border-slate-200/80 rounded-xl transition-all"
              title={showDetails ? 'Details inklappen' : 'Details uitklappen'}
            >
              <i className={`ph-bold ${showDetails ? 'ph-caret-up' : 'ph-caret-down'} text-xs`}></i>
            </button>
          </div>
        </div>
      </div>

      {/* Exact dezelfde 3 controlepunten als op /welcome (op GSM onder elkaar, op desktop 3 naast elkaar) */}
      {showDetails && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          {/* 1. Buitenlandse rekening (CAP) */}
          <Link
            to="/profile?tab=portfolio_settings"
            className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-[#F7F8FA] hover:bg-slate-100/80 border border-slate-200/70 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                statusSummary.undeclaredCapBrokers.length === 0
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                <i className="ph-fill ph-bank text-base"></i>
              </span>
              <div className="min-w-0">
                <div className="font-bold text-slate-900 truncate">Buitenlandse rekening (CAP)</div>
                <div className="text-[11px] text-slate-500 truncate">Eenmalig melden bij Nationale Bank</div>
              </div>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${
              statusSummary.undeclaredCapBrokers.length === 0
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}>
              {statusSummary.undeclaredCapBrokers.length === 0 ? 'Gemeld ✔' : 'Melden →'}
            </span>
          </Link>

          {/* 2. Beurstaks (TOB) */}
          <button
            type="button"
            onClick={onOpenTaxesTab}
            className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-[#F7F8FA] hover:bg-slate-100/80 border border-slate-200/70 transition-colors text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                statusSummary.totalCurrentUnpaid < 0.01
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                <i className="ph-fill ph-receipt text-base"></i>
              </span>
              <div className="min-w-0">
                <div className="font-bold text-slate-900 truncate">Beurstaks (TOB)</div>
                <div className="text-[11px] text-slate-500 truncate">Elke 2 maanden bij buitenlandse broker</div>
              </div>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums border shrink-0 privacy-blur ${
              statusSummary.totalCurrentUnpaid < 0.01
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}>
              {statusSummary.totalCurrentUnpaid < 0.01 ? '€ 0,00' : `${formatAmt(statusSummary.totalCurrentUnpaid)} open`}
            </span>
          </button>

          {/* 3. Dividenden & Winstvrijstelling */}
          <button
            type="button"
            onClick={onOpenTaxesTab || onOpenTaxGuide}
            className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-[#F7F8FA] hover:bg-slate-100/80 border border-slate-200/70 transition-colors text-left"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                statusSummary.dividendsUnderExemption
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                <i className="ph-fill ph-coins text-base"></i>
              </span>
              <div className="min-w-0">
                <div className="font-bold text-slate-900 truncate">Dividenden &amp; Winstvrijstelling</div>
                <div className="text-[11px] text-slate-500 truncate">€ 833 dividend + € 10.000 meerwaarde vrij</div>
              </div>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${
              statusSummary.dividendsUnderExemption
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}>
              {statusSummary.dividendsUnderExemption ? 'Vrijgesteld' : 'Aangeven'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
};

export default StarterTaxStatusCard;
