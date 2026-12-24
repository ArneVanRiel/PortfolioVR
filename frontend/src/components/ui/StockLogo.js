import React, { useState, useEffect } from 'react';

/**
 * Laadt echte bedrijfs- en ETF-logo's gratis via publieke CDN's (zonder eigen database-opslag):
 * 1. Parqet ISIN Logo CDN (werkt voor zowel EU/US aandelen als ETF's op basis van ISIN)
 * 2. Financial Modeling Prep ticker CDN (fallback voor US/wereldwijde aandelen op basis van ticker)
 * 3. Nette Calm FinTech Emerald/Slate 2-letter avatar als geen logo beschikbaar is.
 */
const StockLogo = ({ ticker = '', isin = '', name = '', size = 'md', className = '' }) => {
  const cleanIsin = String(isin || '').trim().toUpperCase();
  const baseTicker = String(ticker || '').trim().toUpperCase().split('.')[0];

  const sources = [];
  if (cleanIsin && cleanIsin.length === 12) {
    sources.push(`https://assets.parqet.com/logos/isin/${encodeURIComponent(cleanIsin)}?format=png`);
  }
  if (baseTicker && /^[A-Z0-9-]+$/.test(baseTicker)) {
    sources.push(`https://financialmodelingprep.com/image-stock/${encodeURIComponent(baseTicker)}.png`);
  }

  const [srcIdx, setSrcIdx] = useState(0);

  useEffect(() => {
    setSrcIdx(0);
  }, [cleanIsin, baseTicker]);

  const sizeClass =
    size === 'lg'
      ? 'w-11 h-11 rounded-2xl text-sm'
      : size === 'sm'
        ? 'w-7 h-7 rounded-lg text-[10px]'
        : 'w-9 h-9 rounded-xl text-xs';

  const currentUrl = sources[srcIdx];

  if (!currentUrl) {
    return (
      <div
        className={`${sizeClass} bg-emerald-50 text-emerald-700 border border-emerald-200 font-extrabold uppercase flex items-center justify-center shrink-0 select-none ${className}`}
        title={name || ticker}
      >
        {(baseTicker || name || '•').substring(0, 2)}
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} bg-white border border-slate-200/90 flex items-center justify-center overflow-hidden shrink-0 p-1 shadow-2xs ${className}`}
      title={name || ticker}
    >
      <img
        src={currentUrl}
        alt={ticker || name}
        loading="lazy"
        onError={() => setSrcIdx((i) => i + 1)}
        className="w-full h-full object-contain"
      />
    </div>
  );
};

export default StockLogo;
