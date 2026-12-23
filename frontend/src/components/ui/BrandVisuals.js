import React from 'react';

export const BrandLogoMark = ({ className = 'w-8 h-8' }) => (
  <svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect width="40" height="40" rx="12" fill="#059669" />
    <path
      d="M11 26.5L17.2 20.3L21.6 24.2L29 14.5"
      stroke="white"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M24.2 14.5H29V19.3"
      stroke="white"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="11" cy="26.5" r="2.2" fill="#A7F3D0" />
  </svg>
);

export const EmptyPortfolioIllustration = ({ className = 'w-44 h-36 mx-auto' }) => (
  <svg viewBox="0 0 220 170" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="16" y="22" width="188" height="126" rx="22" fill="#ECFDF5" />
    <rect x="34" y="40" width="152" height="90" rx="14" fill="#FFFFFF" stroke="#D1FAE5" strokeWidth="2" />
    <rect x="48" y="54" width="54" height="8" rx="4" fill="#0F172A" fillOpacity="0.12" />
    <rect x="48" y="68" width="34" height="6" rx="3" fill="#059669" fillOpacity="0.35" />
    <path
      d="M50 112C68 106 76 92 94 96C112 100 124 76 144 80C156 82 164 68 172 62"
      stroke="#059669"
      strokeWidth="3.5"
      strokeLinecap="round"
    />
    <circle cx="172" cy="62" r="5" fill="#10B981" stroke="#FFFFFF" strokeWidth="2.5" />
    <rect x="132" y="102" width="44" height="18" rx="9" fill="#059669" />
    <path d="M148 111H160M154 105V117" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const AuthHeroIllustration = ({ className = 'w-full max-w-sm mx-auto' }) => (
  <svg viewBox="0 0 360 250" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="10" y="14" width="340" height="222" rx="26" fill="#064E3B" />
    <circle cx="315" cy="48" r="56" fill="#059669" fillOpacity="0.35" />
    <circle cx="54" cy="212" r="48" fill="#10B981" fillOpacity="0.2" />

    {/* Hoofdkaart preview */}
    <rect x="34" y="40" width="210" height="118" rx="16" fill="#FFFFFF" />
    <rect x="50" y="56" width="76" height="8" rx="4" fill="#CBD5E1" />
    <text x="50" y="90" fill="#0F172A" fontSize="22" fontWeight="800" fontFamily="Plus Jakarta Sans, sans-serif">
      € 24.850,00
    </text>
    <rect x="50" y="102" width="74" height="20" rx="10" fill="#ECFDF5" />
    <text x="60" y="116" fill="#059669" fontSize="11" fontWeight="700" fontFamily="Plus Jakarta Sans, sans-serif">
      +12,4% YTD
    </text>
    <path
      d="M52 142C76 138 92 126 118 130C144 134 166 112 192 114C208 115 218 104 228 96"
      stroke="#10B981"
      strokeWidth="3"
      strokeLinecap="round"
    />

    {/* Fiscus & TOB zwevende kaart */}
    <rect x="170" y="132" width="156" height="82" rx="16" fill="#ECFDF5" stroke="#A7F3D0" strokeWidth="2" />
    <circle cx="192" cy="156" r="10" fill="#059669" />
    <path d="M188 156L191 159L196 153" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <text x="208" y="160" fill="#064E3B" fontSize="11" fontWeight="800" fontFamily="Plus Jakarta Sans, sans-serif">
      Belgische Fiscus
    </text>
    <text x="184" y="182" fill="#0F172A" fontSize="12" fontWeight="700" fontFamily="Plus Jakarta Sans, sans-serif">
      TOB &amp; Meerwaarde 2026
    </text>
    <text x="184" y="199" fill="#047857" fontSize="10" fontWeight="600" fontFamily="Plus Jakarta Sans, sans-serif">
      Vrijstelling €10.000 berekend
    </text>
  </svg>
);

export const BROKER_BADGE_STYLES = {
  degiro: { label: 'DEGIRO', bg: 'bg-sky-50 text-sky-800 border-sky-200' },
  etoro: { label: 'eToro', bg: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  bolero: { label: 'Bolero', bg: 'bg-amber-50 text-amber-800 border-amber-200' },
  saxo: { label: 'Saxo', bg: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  ibkr: { label: 'IBKR / Lynx', bg: 'bg-rose-50 text-rose-800 border-rose-200' },
  trading212: { label: 'Trading 212', bg: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
};
