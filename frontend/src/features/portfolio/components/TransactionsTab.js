import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import http from '../../../http-common';

const TransactionsTab = ({
  transTypeFilter,
  setTransTypeFilter,
  transPlatformFilter,
  setTransPlatformFilter,
  availablePlatforms,
  transSearch,
  setTransSearch,
  transSort,
  handleTransSort,
  getSortIcon,
  currentTransactions,
  processedTransactions,
  transCurrentPage,
  setTransCurrentPage,
  totalTransPages,
  transPerPage,
  potentialDuplicates,
  handleDismissDuplicate,
  setTransactionToDelete,
  setTransactionToEdit,
  setIsEditModalOpen,
  isIncognito,
  formatCurrency,
  displayCurrency = 'EUR',
  isDemo,
  loading,
  onOpenBrokerSync,
  onOpenAddModal
}) => {
  const navigate = useNavigate();
  const [ledgerMeta, setLedgerMeta] = useState(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [showDuplicatesPanel, setShowDuplicatesPanel] = useState(false);
  const [showCsvTimeline, setShowCsvTimeline] = useState(false);

  const uid = localStorage.getItem('userID') || 1;

  // Bereken per broker een groene CSV-tijdlijn (welke maanden al gedekt zijn door geïmporteerde CSV/API-transacties)
  const brokerCsvTimelines = useMemo(() => {
    const byBroker = {};
    (processedTransactions || []).forEach((t) => {
      const isImported = t.import_source && t.import_source !== 'manual';
      if (!isImported || !t.purchase_time) return;
      const d = new Date(t.purchase_time);
      if (isNaN(d.getTime())) return;
      const bName = String(t.broker_name || 'Broker').trim();
      const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (!byBroker[bName]) {
        byBroker[bName] = { name: bName, minDate: d, maxDate: d, monthsSet: new Set(), count: 0 };
      }
      if (d < byBroker[bName].minDate) byBroker[bName].minDate = d;
      if (d > byBroker[bName].maxDate) byBroker[bName].maxDate = d;
      byBroker[bName].monthsSet.add(mKey);
      byBroker[bName].count += 1;
    });

    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth(); // 0..11

    return Object.values(byBroker).map((b) => {
      // Bouw de laatste 12 maanden (of vanaf eerste import als die recenter is) als visuele blokjes
      const months = [];
      for (let i = 11; i >= 0; i--) {
        const dt = new Date(curYear, curMonth - i, 1);
        const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const inRange = dt >= new Date(b.minDate.getFullYear(), b.minDate.getMonth(), 1) &&
                        dt <= new Date(b.maxDate.getFullYear(), b.maxDate.getMonth(), 1);
        const hasTx = b.monthsSet.has(key);
        const afterLastImport = dt > new Date(b.maxDate.getFullYear(), b.maxDate.getMonth(), 1);
        months.push({
          key,
          shortLabel: dt.toLocaleDateString('nl-BE', { month: 'short' }).replace('.', ''),
          year: dt.getFullYear(),
          covered: inRange || hasTx,
          hasTx,
          afterLastImport,
        });
      }
      return {
        ...b,
        minLabel: b.minDate.toLocaleDateString('nl-BE', { month: 'short', year: 'numeric' }),
        maxLabel: b.maxDate.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' }),
        months,
      };
    });
  }, [processedTransactions]);

  const fetchLedgerMeta = async () => {
    try {
      setMetaLoading(true);
      const res = await http.get(`/brokers/ledger-metadata?userId=${uid}`);
      setLedgerMeta(res.data);
    } catch (err) {
      console.error('Fout bij ophalen grootboek metadata:', err);
    } finally {
      setMetaLoading(false);
    }
  };

  useEffect(() => {
    fetchLedgerMeta();
  }, [processedTransactions.length]);

  const formatDate = (dateStr) => {
    if (!dateStr) return 'Nog niet gesynchroniseerd';
    const d = new Date(dateStr);
    return isNaN(d.getTime()) ? dateStr : `${d.toLocaleDateString('nl-BE')} om ${d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })}`;
  };

  // Bereken herkomst statistieken over de huidige dataset
  const manualRowsCount = ledgerMeta?.manual_count ?? processedTransactions.filter(t => !t.import_source || t.import_source === 'manual').length;
  const manualBuyCount = ledgerMeta?.manual_buy_count ?? processedTransactions.filter(t => (!t.import_source || t.import_source === 'manual') && t.transaction_type === 'BUY').length;
  const manualSellCount = ledgerMeta?.manual_sell_count ?? processedTransactions.filter(t => (!t.import_source || t.import_source === 'manual') && t.transaction_type === 'SELL').length;
  const manualOtherCount = ledgerMeta?.manual_other_count ?? processedTransactions.filter(t => (!t.import_source || t.import_source === 'manual') && !['BUY', 'SELL'].includes(t.transaction_type)).length;

  return (
    <div className="space-y-3.5">
      {/* 1. COMPACTE BOVENBALK: Titel, Zoeken, Filters & Acties in 1 strakke kaart */}
      <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200/80 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <i className="ph-fill ph-list-dashes text-lg text-emerald-600"></i>
            <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900">
              Transacties
            </h2>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 tabular-nums">
              {processedTransactions.length}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {onOpenBrokerSync && (
              <button
                type="button"
                onClick={onOpenBrokerSync}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-sm transition-all flex items-center gap-1.5"
              >
                <i className="ph-bold ph-upload-simple text-sm"></i>
                <span>CSV / Import</span>
              </button>
            )}
            {onOpenAddModal && (
              <button
                type="button"
                onClick={onOpenAddModal}
                className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 font-bold rounded-xl text-xs border border-slate-200 transition-all flex items-center gap-1.5"
              >
                <i className="ph-bold ph-plus text-sm"></i>
                <span>Toevoegen</span>
              </button>
            )}
          </div>
        </div>

        {/* Zoek- & Filterbalk direct eronder */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2.5 border-t border-slate-100">
          <div className="relative flex-1 min-w-[180px]">
            <i className="ph ph-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"></i>
            <input 
              type="text" 
              placeholder="Zoek aandeel, ticker of ISIN..." 
              value={transSearch} 
              onChange={(e) => {
                setTransSearch(e.target.value);
                setTransCurrentPage(1);
              }} 
              className="pl-9 pr-4 py-1.5 w-full bg-[#F7F8FA] border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              value={transTypeFilter}
              onChange={(e) => {
                setTransTypeFilter(e.target.value);
                setTransCurrentPage(1);
              }}
              className="flex-1 sm:flex-none px-3 py-1.5 bg-[#F7F8FA] border border-slate-200 rounded-xl text-xs font-bold text-slate-600 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 cursor-pointer"
            >
              <option value="">Alle Types</option>
              <option value="BUY">BUY</option>
              <option value="SELL">SELL</option>
              <option value="DIVIDEND">DIVIDEND</option>
              <option value="DEPOSIT">DEPOSIT</option>
              <option value="WITHDRAWAL">WITHDRAWAL</option>
            </select>

            <select
              value={transPlatformFilter}
              onChange={(e) => {
                setTransPlatformFilter(e.target.value);
                setTransCurrentPage(1);
              }}
              className="flex-1 sm:flex-none px-3 py-1.5 bg-[#F7F8FA] border border-slate-200 rounded-xl text-xs font-bold text-slate-600 outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 cursor-pointer"
            >
              <option value="">Alle Brokers</option>
              {availablePlatforms.map(plat => (
                <option key={plat} value={plat}>{plat}</option>
              ))}
            </select>

            {brokerCsvTimelines.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCsvTimeline((p) => !p)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 shrink-0 ${
                  showCsvTimeline
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
                title="Toon welke maanden al door CSV/API zijn gedekt"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span className="hidden sm:inline">CSV Tijdlijn</span>
                <i className={`ph-bold ${showCsvTimeline ? 'ph-caret-up' : 'ph-caret-down'} text-[11px]`}></i>
              </button>
            )}
          </div>
        </div>

        {/* Uitklapbare groene CSV-tijdlijn (standaard ingeklapt zodat de tabel direct bovenaan staat!) */}
        {showCsvTimeline && brokerCsvTimelines.length > 0 && (
          <div className="pt-3 border-t border-slate-100 space-y-2.5 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
              <span className="font-bold text-slate-700">CSV &amp; Import Dekking (laatste 12 maanden)</span>
              <span>Groen = al opgeladen • Dubbele rijen worden automatisch overgeslagen.</span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
              {brokerCsvTimelines.map((bt) => (
                <div key={bt.name} className="p-3 rounded-xl bg-[#F7F8FA] border border-slate-200/80 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-slate-900">{bt.name}</span>
                    <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                      {bt.minLabel} → {bt.maxLabel} ({bt.count})
                    </span>
                  </div>
                  <div className="grid grid-cols-12 gap-1">
                    {bt.months.map((m) => (
                      <div
                        key={m.key}
                        title={`${m.shortLabel} ${m.year}: ${m.covered ? (m.hasTx ? 'CSV opgeladen (met transacties)' : 'Binnen opgeladen CSV-periode') : 'Nog geen CSV voor deze maand'}`}
                        className="flex flex-col items-center gap-0.5"
                      >
                        <div
                          className={`w-full h-2 rounded-full transition-colors ${
                            m.covered
                              ? (m.hasTx ? 'bg-emerald-600' : 'bg-emerald-300')
                              : 'bg-slate-200'
                          }`}
                        />
                        <span className="text-[9px] font-bold text-slate-400 uppercase">{m.shortLabel.slice(0, 1)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. COMPACTE MELDING VOOR MOGELIJKE DUPLICATEN (Enkel zichtbaar als er echt iets na te kijken is) */}
      {!loading && potentialDuplicates.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl overflow-hidden shadow-2xs">
          <button
            type="button"
            onClick={() => setShowDuplicatesPanel((p) => !p)}
            className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-amber-50 transition-colors"
          >
            <div className="flex items-center gap-2.5 text-xs">
              <i className="ph-fill ph-warning-circle text-amber-600 text-lg shrink-0"></i>
              <span className="font-extrabold text-amber-950">
                {potentialDuplicates.length} mogelijke {potentialDuplicates.length === 1 ? 'duplicaat' : 'duplicaten'} gevonden
              </span>
              <span className="hidden sm:inline text-amber-800/80">
                (bijv. handmatig ingevoerd én later via CSV opgeladen)
              </span>
            </div>
            <span className="text-xs font-bold text-amber-800 shrink-0">
              {showDuplicatesPanel ? 'Verbergen ▲' : 'Nakijken ▼'}
            </span>
          </button>

          {showDuplicatesPanel && (
            <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-amber-200/70">
              <div className="overflow-x-auto rounded-xl border border-amber-200/70 bg-white mt-2">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-amber-50/60 border-b border-amber-100">
                      <th className="px-3 py-2.5 text-[11px] font-bold text-amber-900 uppercase">Datum</th>
                      <th className="px-3 py-2.5 text-[11px] font-bold text-amber-900 uppercase">Asset</th>
                      <th className="px-3 py-2.5 text-[11px] font-bold text-amber-900 uppercase">Herkomst</th>
                      <th className="px-3 py-2.5 text-[11px] font-bold text-amber-900 uppercase">Aantal / Prijs</th>
                      {!isDemo && <th className="px-3 py-2.5 text-right text-[11px] font-bold text-amber-900 uppercase">Actie</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-50 text-xs">
                    {potentialDuplicates.map((t, idx) => (
                      <tr key={idx} className="hover:bg-amber-50/30">
                        <td className="px-3 py-2.5 whitespace-nowrap font-semibold text-slate-600 tabular-nums">
                          {new Date(t.purchase_time).toLocaleDateString('nl-BE')}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap font-extrabold text-slate-900">
                          {['DEPOSIT', 'WITHDRAWAL'].includes(t.transaction_type) ? 'Cash' : t.ticker_symbol}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-500">
                          {t.import_source && t.import_source !== 'manual' ? '🔒 CSV / API' : 'Handmatig'}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap font-semibold text-slate-700 tabular-nums privacy-blur">
                          {isIncognito ? '••••' : t.quantity} @ {formatCurrency(t.price, t.currency || 'EUR')}
                        </td>
                        {!isDemo && (
                          <td className="px-3 py-2.5 whitespace-nowrap text-right">
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDismissDuplicate(t.id)}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-emerald-700 hover:border-emerald-200 font-bold text-[11px]"
                              >
                                Geen duplicaat
                              </button>
                              <button
                                type="button"
                                onClick={() => setTransactionToDelete(t)}
                                className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 font-bold text-[11px]"
                              >
                                Verwijder
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. MAIN TRANSACTIONS TABLE (Mobiele kaarten op GSM, volledige tabel op desktop) */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden">
        {loading ? (
          <div className="flex justify-center items-center py-16">
            <div className="animate-spin rounded-full h-8 w-8 border-4 border-slate-100 border-t-emerald-600"></div>
          </div>
        ) : (
          <>
            {/* Mobiele Kaartweergave (GSM-first: geen horizontaal scrollen!) */}
            <div className="md:hidden divide-y divide-gray-100">
              {currentTransactions.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs font-bold text-gray-400">
                  Geen transacties gevonden voor de huidige filter.
                </div>
              ) : (
                currentTransactions.map((t) => {
                  const txType = String(t.transaction_type || '').toUpperCase();
                  const isCash = txType === 'DEPOSIT' || txType === 'WITHDRAWAL';
                  const isImported = t.import_source && t.import_source !== 'manual';
                  const txCurrency = t.currency || 'EUR';
                  const totalNative = (parseFloat(t.quantity) || 0) * (parseFloat(t.price) || 0);
                  const typeBadge =
                    txType === 'BUY' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                    txType === 'SELL' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                    txType === 'DIVIDEND' ? 'bg-amber-50 text-amber-800 border-amber-200' :
                    'bg-slate-100 text-slate-700 border-slate-200';
                  const dateLabel = t.purchase_time
                    ? new Date(t.purchase_time).toLocaleDateString('nl-BE', { day: '2-digit', month: 'short', year: 'numeric' })
                    : '-';

                  return (
                    <div key={`mob-${t.id}`} className="p-3.5 space-y-2 bg-white active:bg-gray-50">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${typeBadge}`}>
                              {txType}
                            </span>
                            <span className="font-black text-sm text-gray-900 truncate">
                              {isCash ? (t.broker_name || 'Cash') : (t.ticker_symbol || `ID: ${t.aandeel_id}`)}
                            </span>
                          </div>
                          <div className="text-[11px] text-gray-500 mt-0.5 truncate">
                            {dateLabel} • {t.broker_name || 'Broker'} {isImported ? '• 🔒 Import' : '• Handmatig'}
                          </div>
                        </div>
                        <div className="text-right shrink-0 privacy-blur tabular-nums">
                          <div className="text-sm font-extrabold text-slate-900">
                            {isIncognito ? '••••' : formatCurrency(totalNative, txCurrency)}
                          </div>
                          {!isCash && (
                            <div className="text-[11px] text-slate-500">
                              {isIncognito ? '••' : `${t.quantity} × ${formatCurrency(t.price, txCurrency)}`}
                            </div>
                          )}
                        </div>
                      </div>

                      {!isDemo && !isImported && (
                        <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-50">
                          <button
                            type="button"
                            onClick={() => { setTransactionToEdit(t); setIsEditModalOpen(true); }}
                            className="px-2.5 py-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 rounded-lg"
                          >
                            Bewerken
                          </button>
                          <button
                            type="button"
                            onClick={() => setTransactionToDelete(t)}
                            className="px-2.5 py-1 text-[11px] font-bold text-rose-600 bg-rose-50 rounded-lg"
                          >
                            Verwijderen
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Tabelweergave */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F7F8FA] border-b border-slate-200/80">
                  <th 
                    className="px-5 py-3.5 text-left text-[11px] font-bold text-slate-400 uppercase tracking-wider cursor-pointer hover:text-slate-700 select-none transition-colors" 
                    onClick={() => handleTransSort('purchase_time')}
                  >
                    Datum{getSortIcon(transSort, 'purchase_time')}
                  </th>
                  <th 
                    className="px-4 py-3.5 text-left text-[11px] font-bold text-slate-400 uppercase tracking-wider cursor-pointer hover:text-slate-700 select-none transition-colors" 
                    onClick={() => handleTransSort('transaction_type')}
                  >
                    Type{getSortIcon(transSort, 'transaction_type')}
                  </th>
                  <th 
                    className="px-5 py-3.5 text-left text-[11px] font-bold text-slate-400 uppercase tracking-wider cursor-pointer hover:text-slate-700 select-none transition-colors" 
                    onClick={() => handleTransSort('ticker_symbol')}
                  >
                    Asset{getSortIcon(transSort, 'ticker_symbol')}
                  </th>
                  <th className="px-4 py-3.5 text-left text-[11px] font-bold text-slate-400 uppercase tracking-wider select-none">
                    Herkomst / Bron
                  </th>
                  <th className="px-4 py-3.5 text-left text-[11px] font-bold text-slate-400 uppercase tracking-wider select-none">
                    Platform
                  </th>
                  <th 
                    className="px-4 py-3.5 text-right text-[11px] font-bold text-slate-400 uppercase tracking-wider cursor-pointer hover:text-slate-700 select-none transition-colors" 
                    onClick={() => handleTransSort('quantity')}
                  >
                    Aantal{getSortIcon(transSort, 'quantity')}
                  </th>
                  <th 
                    className="px-4 py-3.5 text-right text-[11px] font-bold text-slate-400 uppercase tracking-wider cursor-pointer hover:text-slate-700 select-none transition-colors" 
                    onClick={() => handleTransSort('price')}
                  >
                    Prijs{getSortIcon(transSort, 'price')}
                  </th>
                  <th 
                    className="px-5 py-3.5 text-right text-[11px] font-bold text-slate-400 uppercase tracking-wider cursor-pointer hover:text-slate-700 select-none transition-colors" 
                    onClick={() => handleTransSort('total_value')}
                  >
                    Totaal{getSortIcon(transSort, 'total_value')}
                  </th>
                  {!isDemo && <th className="px-5 py-3.5 text-right text-[11px] font-bold text-slate-400 uppercase tracking-wider">Acties</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentTransactions.map((t, idx) => {
                  const isCash = ['DEPOSIT', 'WITHDRAWAL'].includes(t.transaction_type);
                  const isImported = t.import_source && t.import_source !== 'manual';
                  const isEtoroApi = t.import_source === 'etoro_api';
                  const isEtoroStatement = t.import_source === 'etoro_statement' || (t.broker_name && t.broker_name.toLowerCase().includes('etoro') && isImported && !isEtoroApi);
                  const isDegiro = t.import_source === 'degiro_upload' || (t.broker_name && t.broker_name.toLowerCase().includes('degiro') && isImported);
                  const isNativeEur = t.ticker_symbol && (t.ticker_symbol.endsWith('.DE') || t.ticker_symbol.endsWith('.AS') || t.ticker_symbol.endsWith('.BR') || t.ticker_symbol.endsWith('.PA'));
                  const txCurrency = t.currency ? String(t.currency).trim().toUpperCase() : (isNativeEur ? 'EUR' : 'USD');
                  const isForeign = txCurrency !== displayCurrency;
                  const fx = Number(t.historical_exchange_rate || 1.10);
                  const convertedPrice = txCurrency === 'USD' ? (t.price / fx) : (t.price * fx);
                  const convertedTotal = txCurrency === 'USD' ? ((t.quantity * t.price) / fx) : ((t.quantity * t.price) * fx);

                  return (
                    <tr key={idx} className="hover:bg-emerald-50/30 transition-colors">
                      {/* Datum */}
                      <td className="px-5 py-4 whitespace-nowrap text-xs font-semibold text-slate-500 tabular-nums">
                        <div>{new Date(t.purchase_time).toLocaleDateString('nl-BE')}</div>
                        {t.updated_at && (
                          <div className="text-[10px] text-slate-400 font-normal">
                            bijgewerkt {new Date(t.updated_at).toLocaleDateString('nl-BE')}
                          </div>
                        )}
                      </td>

                      {/* Type */}
                      <td className="px-4 py-4 whitespace-nowrap">
                        <span className={`px-2.5 py-0.5 inline-flex text-[10px] font-extrabold rounded-full border ${
                          t.transaction_type === 'BUY' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                          t.transaction_type === 'SELL' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                          t.transaction_type === 'DEPOSIT' ? 'bg-slate-100 text-slate-700 border-slate-200' :
                          t.transaction_type === 'WITHDRAWAL' ? 'bg-slate-100 text-slate-600 border-slate-200' :
                          t.transaction_type === 'DIVIDEND' ? 'bg-amber-50 text-amber-800 border-amber-200' :
                          'bg-slate-50 text-slate-600 border-slate-200'
                        }`}>
                          {t.transaction_type}
                        </span>
                      </td>

                      {/* Asset */}
                      <td className="px-5 py-4 whitespace-nowrap">
                        {isCash ? (
                          <span className="text-xs text-gray-400 font-semibold">CASH BALANCE</span>
                        ) : (
                          <div className="flex flex-col">
                            <span 
                              className="cursor-pointer text-xs font-extrabold text-emerald-700 hover:text-emerald-800 transition-colors hover:underline"
                              onClick={() => navigate(`/analysis?ticker=${t.ticker_symbol}`)}
                            >
                              {t.ticker_symbol || `ID: ${t.aandeel_id}`}
                            </span>
                            <span className="text-[10px] text-slate-400 font-medium max-w-[150px] truncate">{t.stock_name}</span>
                          </div>
                        )}
                      </td>

                      {/* Herkomst / Bron Badge (De Belegger stijl) */}
                      <td className="px-4 py-4 whitespace-nowrap">
                        {isEtoroApi ? (
                          <div className="flex flex-col">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md w-fit">
                              <i className="ph-bold ph-arrows-clockwise text-xs"></i>
                              eToro API
                            </span>
                            <span className="text-[10px] text-emerald-600/80 font-medium mt-0.5">
                              via live API koppeling
                            </span>
                          </div>
                        ) : isEtoroStatement ? (
                          <div className="flex flex-col">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md w-fit">
                              <i className="ph-bold ph-file-xls text-xs"></i>
                              eToro Afschrift
                            </span>
                            <span className="text-[10px] text-teal-700/80 font-medium mt-0.5">
                              uit rekeningoverzicht
                            </span>
                          </div>
                        ) : isDegiro ? (
                          <div className="flex flex-col">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md w-fit">
                              <i className="ph-bold ph-file-csv text-xs"></i>
                              DeGiro
                            </span>
                            <span className="text-[10px] text-blue-600/80 font-medium mt-0.5">
                              uit rekeningoverzicht
                            </span>
                          </div>
                        ) : isImported ? (
                          <div className="flex flex-col">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md w-fit">
                              <i className="ph-bold ph-upload-simple text-xs"></i>
                              Import
                            </span>
                            <span className="text-[10px] text-indigo-600/80 font-medium mt-0.5">
                              uit bestandsupload
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-col">
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md w-fit">
                              <i className="ph-bold ph-pencil-simple text-xs"></i>
                              Handmatig
                            </span>
                            <span className="text-[10px] text-slate-500 font-medium mt-0.5">
                              zelf geboekt
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Platform */}
                      <td className="px-4 py-4 whitespace-nowrap text-xs font-bold text-gray-600">
                        {t.broker_name || <span className="text-gray-300 font-medium">Onbekend</span>}
                      </td>

                      {/* Aantal */}
                      <td className="px-4 py-4 whitespace-nowrap text-xs font-semibold text-slate-600 text-right tabular-nums privacy-blur">
                        {isIncognito ? '••••••' : isCash ? '-' : t.quantity}
                      </td>

                      {/* Prijs */}
                      <td className="px-4 py-4 whitespace-nowrap text-xs font-semibold text-slate-600 text-right tabular-nums privacy-blur">
                        {isCash ? '-' : (
                          <div>
                            <span className="font-bold text-slate-900">{formatCurrency(t.price, txCurrency)}</span>
                            {isForeign && (
                              <span className="block text-[10px] text-slate-400 font-medium">
                                ({formatCurrency(convertedPrice, displayCurrency)})
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Totaal */}
                      <td className="px-5 py-4 whitespace-nowrap text-xs font-extrabold text-slate-900 text-right tabular-nums privacy-blur">
                        <div>
                          <span>{formatCurrency(t.quantity * t.price, txCurrency)}</span>
                          {isForeign && (
                            <span className="block text-[10px] text-slate-400 font-medium">
                              ({formatCurrency(convertedTotal, displayCurrency)})
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Acties & Vergrendeling */}
                      {!isDemo && (
                        <td className="px-5 py-4 whitespace-nowrap text-right text-xs">
                          {isImported ? (
                            <div className="flex items-center justify-end">
                              <span 
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400 bg-slate-100/80 border border-slate-200 px-2 py-1 rounded cursor-help"
                                title="Geïmporteerd via broker / API. Kan niet direct gewijzigd worden om het grootboek zuiver te houden. Boek eventueel een correctie via + Toevoegen."
                              >
                                <i className="ph-fill ph-lock-simple text-xs text-slate-500"></i>
                                Vergrendeld
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-1.5">
                              <button 
                                onClick={() => { setTransactionToEdit(t); setIsEditModalOpen(true); }} 
                                className="text-slate-400 hover:text-emerald-600 p-1.5 rounded-lg hover:bg-emerald-50 transition-all" 
                                title="Bewerken"
                              >
                                <i className="ph-fill ph-pencil-simple text-base"></i>
                              </button>
                              <button 
                                onClick={() => setTransactionToDelete(t)} 
                                className="text-gray-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50 transition-all" 
                                title="Verwijderen"
                              >
                                <i className="ph-fill ph-trash text-base"></i>
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {processedTransactions.length === 0 && (
                  <tr>
                    <td colSpan="9" className="px-6 py-12 text-center text-xs font-bold text-gray-400">
                      Geen transacties gevonden voor de huidige filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </>
        )}

        {/* Pagination Bar */}
        {!loading && processedTransactions.length > 0 && (
          <div className="flex flex-col sm:flex-row justify-between items-center px-6 py-4 border-t border-slate-200/80 bg-[#F7F8FA] text-xs text-slate-500 font-bold gap-3 tabular-nums">
            <div>
              Toont {(transCurrentPage - 1) * transPerPage + 1} tot {Math.min(transCurrentPage * transPerPage, processedTransactions.length)} van de {processedTransactions.length} transacties
            </div>
            <div className="flex items-center gap-1.5">
              <button 
                onClick={() => setTransCurrentPage(p => Math.max(1, p - 1))} 
                disabled={transCurrentPage === 1}
                className="px-3.5 py-2 bg-white border border-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-2xs"
              >
                Vorige
              </button>
              <span className="px-3.5 py-2 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl font-extrabold">
                {transCurrentPage} / {totalTransPages}
              </span>
              <button 
                onClick={() => setTransCurrentPage(p => Math.min(totalTransPages, p + 1))} 
                disabled={transCurrentPage === totalTransPages}
                className="px-3.5 py-2 bg-white border border-slate-200 text-slate-700 font-bold rounded-xl hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-2xs"
              >
                Volgende
              </button>
            </div>
          </div>
        )}
      </div>

    </div>
  );
};

export default TransactionsTab;
