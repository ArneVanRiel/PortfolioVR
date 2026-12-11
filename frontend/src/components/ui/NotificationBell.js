import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import http from '../../http-common';

function computeBudgetAlerts(cashflowData) {
  if (!cashflowData) return [];
  const alerts = [];

  // 1. Openstaande uitnodigingen voor gemeenschappelijke rekeningen
  (cashflowData.pendingInvitations || []).forEach(inv => {
    alerts.push({
      key: `invite-${inv.member_id}`,
      kind: 'INVITE',
      title: `Uitnodiging: ${inv.account_name}`,
      message: `${inv.invited_by_username} nodigt je uit voor een gemeenschappelijke rekening.`,
      target: '/budget'
    });
  });

  // 2. Rekeningen waarvan vaste posten vervallen zijn sinds de laatste saldocontrole
  const accounts = cashflowData.accounts || [];
  const items = (cashflowData.items || []).filter(it => it.is_active && Number(it.amount) > 0);
  const today = new Date();
  const endDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const maxLookback = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - 31);

  accounts.forEach(acc => {
    if (!acc.balance_updated_at) return;
    const lastUpd = new Date(acc.balance_updated_at);
    if (isNaN(lastUpd.getTime())) return;

    const startDay = new Date(lastUpd.getFullYear(), lastUpd.getMonth(), lastUpd.getDate() + 1);
    if (startDay > endDay) return;
    const iterStart = startDay < maxLookback ? maxLookback : startDay;

    const accItems = items.filter(it =>
      Number(it.account_id) === Number(acc.account_id) ||
      (it.item_type === 'TRANSFER' && Number(it.target_account_id) === Number(acc.account_id))
    );
    if (accItems.length === 0) return;

    const dueNames = [];
    for (let d = new Date(iterStart); d <= endDay; d.setDate(d.getDate() + 1)) {
      const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      const month1To12 = d.getMonth() + 1;
      for (const it of accItems) {
        const targetDay = Math.min(Number(it.day_of_month || 1), daysInMonth);
        if (d.getDate() !== targetDay) continue;
        const freq = it.frequency || 'MONTHLY';
        let matches = freq === 'MONTHLY';
        if (!matches) {
          const diff = ((month1To12 - Number(it.billing_month || 1)) % 12 + 12) % 12;
          if (freq === 'QUARTERLY') matches = diff % 3 === 0;
          else if (freq === 'SEMI_ANNUAL') matches = diff % 6 === 0;
          else if (freq === 'ANNUAL') matches = diff === 0;
        }
        if (matches) dueNames.push(it.description);
      }
    }

    if (dueNames.length > 0) {
      alerts.push({
        key: `balance-${acc.account_id}`,
        kind: 'BALANCE_CHECK',
        title: `Saldo controleren: ${acc.name}`,
        message: `${dueNames.slice(0, 2).join(', ')}${dueNames.length > 2 ? ` +${dueNames.length - 2} meer` : ''} zijn vervallen sinds je laatste update.`,
        target: '/budget?tab=cashflow'
      });
    }
  });

  return alerts;
}

const NotificationBell = ({ budgetOnly = false, showStrategyAlerts = true }) => {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState([]);
  const [budgetAlerts, setBudgetAlerts] = useState([]);
  const [isOpen, setIsOpen] = useState(false);
  const [filterTab, setFilterTab] = useState('ALL'); // 'ALL' | 'STOCKS' | 'ETF' | 'HISTORY'
  const dropdownRef = useRef(null);

  const fetchNotifications = useCallback(async () => {
    try {
      const tasks = [http.get('/cashflow').catch(() => null)];
      if (!budgetOnly && showStrategyAlerts) {
        tasks.push(http.get('/notifications').catch(() => null));
      }
      const [cfRes, notifRes] = await Promise.all(tasks);
      if (cfRes?.data) {
        setBudgetAlerts(computeBudgetAlerts(cfRes.data));
      }
      if (!budgetOnly && showStrategyAlerts && notifRes?.data) {
        setNotifications(notifRes.data || []);
      } else if (budgetOnly || !showStrategyAlerts) {
        setNotifications([]);
      }
    } catch (error) {
      console.error('Fout bij ophalen meldingen:', error);
    }
  }, [budgetOnly, showStrategyAlerts]);

  const markAllAsRead = async () => {
    try {
      await http.put('/notifications/read', {});
      setNotifications([]);
      setIsOpen(false);
    } catch (error) {
      console.error('Fout bij markeren meldingen:', error);
    }
  };

  const markOneAsRead = async (id) => {
    try {
      await http.put('/notifications/read', { id });
      setNotifications(prev => prev.filter(n => n.id !== id));
    } catch (error) {
      console.error('Fout bij markeren melding:', error);
    }
  };

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 300000);
    window.addEventListener('balanceUpdated', fetchNotifications);
    return () => {
      clearInterval(interval);
      window.removeEventListener('balanceUpdated', fetchNotifications);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const strategyList = (!budgetOnly && showStrategyAlerts) ? notifications : [];
  const totalCount = budgetAlerts.length + strategyList.length;
  const hasActionRequired = budgetAlerts.length > 0 || strategyList.some(n => n.action_required);
  const actionCount = budgetAlerts.length + strategyList.filter(n => n.action_required).length;

  const filteredNotifications = strategyList.filter(n => {
    if (filterTab === 'ALL') return true;
    if (filterTab === 'HISTORY') return n.is_from_old_strategy || n.action_type === 'STRATEGY_SWITCH';
    if (filterTab === 'ETF') return n.strategy_type === 'ETF' && !n.is_from_old_strategy;
    if (filterTab === 'STOCKS') return n.strategy_type !== 'ETF' && n.action_type !== 'STRATEGY_SWITCH' && !n.is_from_old_strategy;
    return true;
  });

  const renderStrategyBadge = (notif) => {
    if (notif.action_type === 'STRATEGY_SWITCH') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 border border-purple-300">
          🔄 Strategiewissel ({notif.strategy_type === 'ETF' ? 'ETF' : 'Aandelen'})
        </span>
      );
    }
    if (notif.is_from_old_strategy) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300" title="Deze melding stamt van een vorige strategie vóór je strategiewissel en blijft bewaard.">
          🕰️ Vorige Strategie: {notif.strategy_name || 'Oude Strategie'}
        </span>
      );
    }
    if (notif.strategy_type === 'ETF' || notif.action_type === 'ETF_BUY_OPPORTUNITY') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-md bg-teal-100 text-teal-900 border border-teal-300">
          📈 ETF Strategie: {notif.strategy_name || 'Arne ETF DCA'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-900 border border-indigo-300">
        🎯 Aandelen Strategie: {notif.strategy_name || 'Huidige Live Strategie'}
      </span>
    );
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => {
          if (!isOpen) fetchNotifications();
          setIsOpen(!isOpen);
        }}
        className="relative p-2 text-gray-500 hover:text-blue-600 hover:bg-gray-100 rounded-full transition-all duration-200 focus:outline-none"
        title={hasActionRequired ? `${actionCount} actie(s) vereist!` : 'Meldingen'}
      >
        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
        {totalCount > 0 && (
          <span className={`absolute top-1 right-1 inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-bold leading-none text-white rounded-full ${hasActionRequired ? 'bg-red-600 animate-pulse ring-2 ring-red-300' : 'bg-red-500'}`}>
            {hasActionRequired && <span className="mr-0.5">⚡</span>}
            {totalCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-88 sm:w-[420px] max-w-[94vw] bg-white rounded-2xl shadow-2xl border border-gray-200 z-50 overflow-hidden transform origin-top-right transition-all duration-200">
          <div className="p-3.5 border-b border-gray-100 bg-gray-50/90 space-y-2.5">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <h4 className="font-extrabold text-gray-900 text-sm">
                  {budgetOnly ? `Budget Meldingen (${totalCount})` : `Persoonlijke Meldingen (${totalCount})`}
                </h4>
                {actionCount > 0 && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700 animate-pulse border border-red-200">
                    ⚡ {actionCount} {actionCount === 1 ? 'actie' : 'acties'}
                  </span>
                )}
              </div>
              {!budgetOnly && strategyList.length > 0 && (
                <button
                  onClick={markAllAsRead}
                  className="text-xs text-blue-600 hover:text-blue-800 font-bold"
                >
                  Alles gelezen
                </button>
              )}
            </div>

            {/* Budget-meldingen (Saldo-check & Uitnodigingen) */}
            {budgetAlerts.length > 0 && (
              <div className="space-y-1.5">
                {budgetAlerts.map(a => (
                  <button
                    key={a.key}
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      navigate(a.target);
                    }}
                    className={`w-full text-left p-2.5 rounded-xl border transition-colors text-xs ${
                      a.kind === 'INVITE'
                        ? 'bg-indigo-50 hover:bg-indigo-100/80 border-indigo-200 text-indigo-950'
                        : 'bg-amber-50 hover:bg-amber-100/80 border-amber-200 text-amber-950'
                    }`}
                  >
                    <div className="font-black flex items-center justify-between gap-2">
                      <span>{a.kind === 'INVITE' ? '👥' : '🔔'} {a.title}</span>
                      <span className="text-[10px] text-blue-700 font-extrabold shrink-0">Openen →</span>
                    </div>
                    <p className="text-[11px] opacity-85 mt-0.5">{a.message}</p>
                  </button>
                ))}
              </div>
            )}

            {budgetOnly && budgetAlerts.length === 0 && (
              <div className="py-6 text-center text-xs text-gray-500">
                <div className="text-2xl mb-1">✅</div>
                <div className="font-bold text-gray-700">Alles up-to-date!</div>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Zodra een vaste post is vervallen, krijg je hier een seintje om je saldo te controleren.
                </p>
              </div>
            )}

            {/* Filter tabs per strategie (enkel voor gebruikers met strategie-meldingen) */}
            {!budgetOnly && showStrategyAlerts && (
            <div className="flex items-center gap-1 bg-gray-200/70 p-1 rounded-xl text-[10px] font-bold">
              <button
                onClick={() => setFilterTab('ALL')}
                className={`flex-1 py-1 px-2 rounded-lg transition-all ${filterTab === 'ALL' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-600 hover:text-gray-900'}`}
              >
                Alle ({notifications.length})
              </button>
              <button
                onClick={() => setFilterTab('STOCKS')}
                className={`flex-1 py-1 px-2 rounded-lg transition-all ${filterTab === 'STOCKS' ? 'bg-indigo-600 text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'}`}
              >
                💎 Aandelen
              </button>
              <button
                onClick={() => setFilterTab('ETF')}
                className={`flex-1 py-1 px-2 rounded-lg transition-all ${filterTab === 'ETF' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'}`}
              >
                📈 ETF DCA
              </button>
              <button
                onClick={() => setFilterTab('HISTORY')}
                className={`flex-1 py-1 px-2 rounded-lg transition-all ${filterTab === 'HISTORY' ? 'bg-purple-600 text-white shadow-2xs' : 'text-gray-600 hover:text-gray-900'}`}
              >
                🕰️ Wissels
              </button>
            </div>
            )}
          </div>

          {!budgetOnly && showStrategyAlerts && (
          <div className="max-h-[420px] overflow-y-auto divide-y divide-gray-100">
            {filteredNotifications.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-400">
                <p className="font-semibold text-gray-500">Geen meldingen in deze weergave</p>
                <span className="text-xs text-gray-400 mt-1 block">Jouw gekozen strategieën zijn volledig gesynchroniseerd.</span>
              </div>
            ) : (
              filteredNotifications.map((notif) => {
                if (notif.action_type === 'STRATEGY_SWITCH') {
                  return (
                    <div
                      key={notif.id}
                      className="p-3.5 bg-gradient-to-br from-purple-50/90 to-indigo-50/50 border-l-4 border-l-purple-600 hover:bg-purple-50 transition-colors flex justify-between gap-3 items-start"
                    >
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {renderStrategyBadge(notif)}
                        </div>
                        <div className="text-xs font-extrabold text-purple-950">
                          {notif.action_title || '🔄 Strategie Gewijzigd'}
                        </div>
                        <p className="text-xs text-gray-700 whitespace-pre-line leading-relaxed">
                          {notif.message}
                        </p>
                        <span className="text-[10px] text-purple-600/80 font-bold mt-1.5 block font-mono">
                          Gewijzigd op: {new Date(notif.created_at).toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <button
                        onClick={() => markOneAsRead(notif.id)}
                        className="text-gray-400 hover:text-gray-600 p-1 hover:bg-white rounded transition-colors shrink-0"
                        title="Markeer als gelezen"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  );
                }

                const isBuyAction = notif.action_type === 'BUY_OPPORTUNITY' || notif.action_type === 'ETF_BUY_OPPORTUNITY';
                const isSellAction = notif.action_required && !isBuyAction;
                const isSmallSell = notif.action_type === 'PARTIAL_SELL_TOO_SMALL';
                const isHold = notif.action_type === 'HOLD';

                if (isBuyAction && !isHold) {
                  return (
                    <div
                      key={notif.id}
                      className={`p-3.5 border-l-4 transition-colors flex justify-between gap-3 items-start ${
                        notif.is_from_old_strategy
                          ? 'bg-amber-50/40 border-l-amber-500 hover:bg-amber-50/70'
                          : 'bg-gradient-to-br from-emerald-50/90 to-teal-50/50 border-l-emerald-500 hover:bg-emerald-50'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="mb-1.5">
                          {renderStrategyBadge(notif)}
                        </div>
                        <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                          <span className="text-xs font-bold px-2 py-0.5 bg-white border border-emerald-300 text-emerald-800 rounded shadow-xs">
                            {notif.ticker}
                          </span>
                          <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-200">
                            {notif.action_title || '🟢 Koopkans'}
                          </span>
                        </div>

                        <div className="my-2 p-2 bg-white rounded-lg border border-emerald-200 shadow-xs">
                          <div className="text-xs font-bold text-emerald-700 flex items-center gap-1.5">
                            <span className="text-sm">⚡</span>
                            <span>
                              KOOP {notif.action_shares} {notif.action_shares === 1 ? 'STUK' : 'STUKS'} ({notif.ticker})
                            </span>
                          </div>
                        </div>

                        <p className="text-xs text-gray-700 whitespace-pre-line leading-relaxed">
                          {notif.message}
                        </p>

                        <span className="text-[10px] text-gray-400 mt-2 block font-mono">
                          {new Date(notif.created_at).toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <button
                        onClick={() => markOneAsRead(notif.id)}
                        className="text-gray-400 hover:text-gray-600 p-1 hover:bg-white rounded transition-colors shrink-0"
                        title="Markeer als gelezen"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  );
                }

                if (isSellAction && !isHold) {
                  return (
                    <div
                      key={notif.id}
                      className={`p-3.5 border-l-4 transition-colors flex justify-between gap-3 items-start ${
                        notif.is_from_old_strategy
                          ? 'bg-amber-50/40 border-l-amber-500 hover:bg-amber-50/70'
                          : 'bg-gradient-to-br from-red-50/90 to-amber-50/50 border-l-red-500 hover:bg-red-50'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="mb-1.5">
                          {renderStrategyBadge(notif)}
                        </div>
                        <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                          <span className="text-xs font-bold px-2 py-0.5 bg-white border border-red-300 text-red-700 rounded shadow-xs">
                            {notif.ticker}
                          </span>
                          <span className="text-[11px] font-semibold text-red-700 bg-red-100 px-2 py-0.5 rounded-full">
                            {notif.action_title || '⚡ Verkoop Actie Vereist'}
                          </span>
                        </div>

                        <div className="my-2 p-2 bg-white rounded-lg border border-red-200 shadow-xs">
                          <div className="text-xs font-bold text-red-700 flex items-center gap-1.5">
                            <span className="text-sm">⚡</span>
                            <span>
                              VERKOOP {notif.action_shares} STUKS ({notif.action_pct}%)
                            </span>
                          </div>
                        </div>

                        <p className="text-xs text-gray-700 whitespace-pre-line leading-relaxed">
                          {notif.message}
                        </p>

                        <span className="text-[10px] text-gray-400 mt-2 block font-mono">
                          {new Date(notif.created_at).toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <button
                        onClick={() => markOneAsRead(notif.id)}
                        className="text-gray-400 hover:text-gray-600 p-1 hover:bg-white rounded transition-colors shrink-0"
                        title="Markeer als gelezen"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  );
                }

                if (isSmallSell && !isHold) {
                  return (
                    <div
                      key={notif.id}
                      className="p-3.5 bg-amber-50/50 border-l-4 border-l-amber-400 hover:bg-amber-50/80 transition-colors flex justify-between gap-3 items-start"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="mb-1.5">
                          {renderStrategyBadge(notif)}
                        </div>
                        <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                          <span className="text-xs font-bold px-2 py-0.5 bg-white border border-amber-300 text-amber-900 rounded shadow-xs">
                            {notif.ticker}
                          </span>
                          <span className="text-[11px] font-semibold text-amber-900 bg-amber-100 px-2 py-0.5 rounded-full border border-amber-200">
                            {notif.action_title || '🟡 Deelverkoop Te Klein (< €50)'}
                          </span>
                        </div>

                        <div className="my-1.5 p-2 bg-white/90 rounded-lg border border-amber-200 text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                          <span>🟡</span>
                          <span>ADVIES: NIET VERKOPEN (bedrag &lt; € 50)</span>
                        </div>

                        <p className="text-xs text-gray-700 whitespace-pre-line leading-relaxed">
                          {notif.message}
                        </p>

                        <span className="text-[10px] text-gray-400 mt-2 block font-mono">
                          {new Date(notif.created_at).toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <button
                        onClick={() => markOneAsRead(notif.id)}
                        className="text-gray-400 hover:text-gray-600 p-1 hover:bg-white rounded transition-colors shrink-0"
                        title="Markeer als gelezen"
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  );
                }

                return (
                  <div
                    key={notif.id}
                    className="p-3.5 bg-emerald-50/30 border-l-4 border-l-emerald-400 hover:bg-emerald-50/60 transition-colors flex justify-between gap-3 items-start"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="mb-1.5">
                        {renderStrategyBadge(notif)}
                      </div>
                      <div className="flex items-center gap-1.5 mb-1.5 flex-wrap">
                        <span className="text-xs font-bold px-2 py-0.5 bg-white border border-emerald-300 text-emerald-800 rounded shadow-xs">
                          {notif.ticker}
                        </span>
                        <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-200">
                          {notif.action_title || '✅ Positie Behouden'}
                        </span>
                      </div>

                      <p className="text-xs text-gray-700 whitespace-pre-line leading-relaxed">
                        {notif.message}
                      </p>

                      <span className="text-[10px] text-gray-400 mt-2 block font-mono">
                        {new Date(notif.created_at).toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>

                    <button
                      onClick={() => markOneAsRead(notif.id)}
                      className="text-gray-400 hover:text-gray-600 p-1 hover:bg-white rounded transition-colors shrink-0"
                      title="Markeer als gelezen"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                );
              })
            )}
          </div>
          )}
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
