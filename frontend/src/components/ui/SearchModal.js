import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import http from '../../http-common';
import { useIncognito } from '../../hooks/useIncognito';
import StockLogo from './StockLogo';

const SearchModal = ({ onClose }) => {
  const navigate = useNavigate();
  const isIncognito = useIncognito();
  const inputRef = useRef(null);

  const [query, setQuery] = useState('');
  const [holdings, setHoldings] = useState([]);
  const [loading, setLoading] = useState(true);

  const uid = localStorage.getItem('userID') || 1;
  const displayCurrency = localStorage.getItem('preferred_currency') || 'EUR';

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    http
      .get(`/portfolio/holdings?userId=${uid}&period=1Y&currency=${displayCurrency}`)
      .then((res) => {
        if (mounted && Array.isArray(res.data)) {
          setHoldings(res.data);
        }
      })
      .catch(() => {
        if (mounted) setHoldings([]);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [uid, displayCurrency]);

  const formatCur = (val) => {
    if (isIncognito) return '€ ••••';
    return new Intl.NumberFormat(displayCurrency === 'EUR' ? 'nl-BE' : 'en-US', {
      style: 'currency',
      currency: displayCurrency,
    }).format(Number(val || 0));
  };

  const filteredHoldings = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...holdings].sort((a, b) => Number(b.value || 0) - Number(a.value || 0));
    if (!q) return sorted.slice(0, 12);
    return sorted.filter((h) => {
      const ticker = String(h.ticker || '').toLowerCase();
      const name = String(h.name || '').toLowerCase();
      const isin = String(h.isin || '').toLowerCase();
      const broker = String(h.primary_broker || h.broker_name || '').toLowerCase();
      return ticker.includes(q) || name.includes(q) || isin.includes(q) || broker.includes(q);
    });
  }, [holdings, query]);

  const handleSelectHolding = (holding) => {
    const ticker = String(holding.ticker || '').trim();
    if (!ticker) return;
    localStorage.setItem('portfolioActiveTab', 'common');
    navigate('/portfolio');
    // Stuur direct signaal naar PortfolioManager & OverviewTab om te filteren op deze holding
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('setPortfolioTab', { detail: 'common' }));
      window.dispatchEvent(new CustomEvent('filterOverviewByHolding', { detail: { ticker, name: holding.name || ticker } }));
    }, 50);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-xs flex items-start justify-center pt-16 sm:pt-24 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[78vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Zoekbalk Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex items-center gap-3">
          <i className="ph-bold ph-magnifying-glass text-emerald-600 text-lg shrink-0"></i>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Zoek in je holdings (ticker, naam, ISIN of broker)..."
            className="flex-1 text-sm font-semibold text-slate-900 placeholder-slate-400 outline-none bg-transparent"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-xs font-bold text-slate-400 hover:text-slate-600 px-1.5 py-0.5 rounded-lg"
            >
              Wis
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            title="Sluiten (Esc)"
          >
            <i className="ph-bold ph-x text-base"></i>
          </button>
        </div>

        {/* Resultatenlijst */}
        <div className="overflow-y-auto flex-1 divide-y divide-slate-100">
          {loading ? (
            <div className="py-10 text-center text-xs font-semibold text-slate-400">
              Holdings laden...
            </div>
          ) : filteredHoldings.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-1">
              <div className="text-sm font-bold text-slate-700">Geen holdings gevonden</div>
              <p className="text-xs text-slate-400">
                Probeer te zoeken op een ticker (bv. VWCE, AAPL), naam of ISIN-code uit je portefeuille.
              </p>
            </div>
          ) : (
            filteredHoldings.map((h) => {
              const val = Number(h.value || 0);
              const inv = Number(h.total_invested || 0);
              const gain = h.gainLoss !== undefined ? Number(h.gainLoss) : (val - inv);
              const isPos = gain >= 0;
              return (
                <button
                  key={h.ticker}
                  type="button"
                  onClick={() => handleSelectHolding(h)}
                  className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-emerald-50/50 transition-colors text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <StockLogo ticker={h.ticker} isin={h.isin} name={h.name} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-extrabold text-slate-900">{h.ticker}</span>
                        {h.primary_broker && (
                          <span className="px-2 py-0.2 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                            {h.primary_broker}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {h.name || h.ticker} {h.isin ? `• ${h.isin}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-sm font-extrabold text-slate-900 privacy-blur">
                      {formatCur(val)}
                    </div>
                    <div className={`text-[11px] font-bold ${isPos ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {isPos ? '+' : ''}{formatCur(gain)}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer tip */}
        <div className="px-4 sm:px-5 py-2.5 bg-[#F7F8FA] border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>Klik op een holding om je <strong>Overzicht</strong> direct te filteren.</span>
          <span className="hidden sm:inline font-mono text-[10px] text-slate-400">ESC om te sluiten</span>
        </div>
      </div>
    </div>
  );
};

export default SearchModal;
