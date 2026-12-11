import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import http from '../../http-common';
import { useIncognito } from '../../hooks/useIncognito';

const HeaderBalanceDisplay = ({ budgetOnly = false }) => {
  const navigate = useNavigate();
  const [balance, setBalance] = useState(0); // Netto belegbaar cash
  const [totalAllCash, setTotalAllCash] = useState(0); // Alle cash samen incl. noodbuffer/spaarrekening
  const [bufferShortfall, setBufferShortfall] = useState(0);
  const [investedValue, setInvestedValue] = useState(0);
  const isIncognito = useIncognito();

  const fetchInvestedValue = useCallback(async () => {
    if (budgetOnly) return;
    try {
      const res = await http.get('/portfolio/holdings');
      if (Array.isArray(res.data)) {
        const sum = res.data.reduce((acc, h) => acc + (Number(h.value) || 0), 0);
        setInvestedValue(sum);
      }
    } catch (err) {
      console.warn('Kon belegd vermogen niet ophalen:', err);
    }
  }, [budgetOnly]);

  const fetchLatestBalanceOnly = useCallback(async () => {
    try {
      const balRes = await http.get('/balance/available/latest-balance');
      setBalance(balRes.data?.totalAmount || 0);
      setTotalAllCash(balRes.data?.totalAllCash || balRes.data?.totalAmount || 0);
      setBufferShortfall(balRes.data?.bufferShortfall || 0);
    } catch (err) {
      console.error('Failed to fetch available balance:', err);
    }
  }, []);

  useEffect(() => {
    fetchLatestBalanceOnly();
    fetchInvestedValue();

    const handleRefresh = () => {
      fetchLatestBalanceOnly();
      fetchInvestedValue();
    };
    window.addEventListener('balanceUpdated', handleRefresh);
    window.addEventListener('availableBalanceUpdated', handleRefresh);
    return () => {
      window.removeEventListener('balanceUpdated', handleRefresh);
      window.removeEventListener('availableBalanceUpdated', handleRefresh);
    };
  }, [fetchLatestBalanceOnly, fetchInvestedValue]);

  const handleOpenBudgetAccounts = () => {
    navigate('/budget?tab=accounts');
  };

  if (budgetOnly) {
    return (
      <div
        onClick={handleOpenBudgetAccounts}
        className="cursor-pointer select-none group text-right sm:text-left"
        title="Klik om je rekeningen & buffers te openen"
      >
        <span className="text-[10px] sm:text-xs font-semibold text-gray-400 group-hover:text-blue-600 uppercase tracking-wider block transition-colors">
          Totaal Cash
        </span>
        <p className="text-xs sm:text-sm md:text-base font-black text-gray-900 group-hover:text-blue-700 privacy-blur leading-tight transition-colors">
          {isIncognito ? '€ ••••••' : `€${totalAllCash.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </p>
      </div>
    );
  }

  return (
    <>
      {/* Desktop Layout: Belegd en Belegbaar Cash naast elkaar */}
      <div className="hidden sm:flex items-center gap-2 sm:gap-3.5 select-none">
        <div className="text-left">
          <span className="text-[10px] sm:text-xs font-semibold text-gray-400 uppercase tracking-wider block">Belegd</span>
          <p className="text-sm md:text-base font-black text-gray-900 privacy-blur leading-tight">
            {isIncognito ? '€ ••••••' : `€${investedValue.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
        </div>

        <div className="h-6 w-px bg-gray-200"></div>

        <div
          onClick={handleOpenBudgetAccounts}
          className="cursor-pointer select-none group"
          title={
            bufferShortfall > 0
              ? `Belegbaar overschot: €0,00 (eerst €${bufferShortfall.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} tekort op buffers/vaste kosten aanvullen) | Totaal cash: €${totalAllCash.toFixed(2)}`
              : `Belegbaar overschot: €${balance.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} | Totaal cash: €${totalAllCash.toFixed(2)} — Klik om Budget & Rekeningen te openen`
          }
        >
          <span className="text-[10px] sm:text-xs font-semibold text-gray-400 group-hover:text-blue-600 uppercase tracking-wider block transition-colors">
            Belegbaar Cash
          </span>
          <p className={`text-sm md:text-base font-black privacy-blur leading-tight transition-colors ${
            bufferShortfall > 0 ? 'text-amber-600 group-hover:text-amber-700' : 'text-emerald-600 group-hover:text-emerald-700'
          }`}>
            {isIncognito ? '€ ••••••' : `€${balance.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </p>
        </div>
      </div>

      {/* Mobiel / GSM Layout */}
      <div
        onClick={handleOpenBudgetAccounts}
        className="flex sm:hidden flex-col items-end justify-center select-none cursor-pointer leading-tight py-0.5 px-0.5"
        title="Open Budget & Rekeningen"
      >
        <span className="text-xs font-black text-gray-900 privacy-blur leading-none">
          {isIncognito ? '€ ••••••' : `€${investedValue.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </span>
        <span className="text-xs font-black text-emerald-600 privacy-blur leading-none mt-1">
          {isIncognito ? '€ ••••••' : `€${balance.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
        </span>
      </div>
    </>
  );
};

export default HeaderBalanceDisplay;
