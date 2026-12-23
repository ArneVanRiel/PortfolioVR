import React from 'react';

// Belgische brokers waarvoor géén CAP-melding nodig is (rekening staat in België)
const BELGIAN_BROKER_KEYWORDS = [
  'bolero', 'keytrade', 're=bel', 'rebel', 'belfius', 'kbc', 'ing', 'bnp',
  'fortis', 'argenta', 'medirect', 'saxo', 'binck', 'crelan', 'vdk', 'beobank'
];

// Buitenlandse brokers waarvoor wél een verplichte eenmalige NBB CAP-melding geldt
const FOREIGN_BROKER_KEYWORDS = [
  'etoro', 'degiro', 'trading 212', 'trading212', 'ibkr', 'interactive brokers',
  'trade republic', 'freedom24', 'bux', 'scalable', 'revolut', 'mexem', 'lynx',
  'mintos', 'bitvavo', 'coinbase', 'kraken', 'binance'
];

export const isForeignBroker = (brokerName) => {
  const b = String(brokerName || '').trim().toLowerCase();
  if (!b || b === 'onbekend' || b === 'broker' || b === 'cash') return false;
  if (BELGIAN_BROKER_KEYWORDS.some((kw) => b.includes(kw))) return false;
  if (FOREIGN_BROKER_KEYWORDS.some((kw) => b.includes(kw))) return true;
  return false;
};

export const getCapDeclaredStorageKey = () => {
  const uid = localStorage.getItem('userID') || 'default';
  return `cap_declared_brokers_${uid}`;
};

export const readCapDeclaredBrokers = () => {
  try {
    const raw = localStorage.getItem(getCapDeclaredStorageKey());
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

export const saveCapDeclaredBrokers = (map) => {
  try {
    localStorage.setItem(getCapDeclaredStorageKey(), JSON.stringify(map));
    window.dispatchEvent(new Event('capDeclaredUpdated'));
  } catch {}
};

const CapReminderModal = ({ isOpen, brokers = [], onMarkDeclared, onRemindLater }) => {
  if (!isOpen || !brokers || brokers.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
      onClick={onRemindLater}
    >
      <div
        className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center text-xl shrink-0">
              <i className="ph-fill ph-bank"></i>
            </span>
            <div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">
                BELGISCHE WETGEVING • CAP (NBB)
              </span>
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 mt-1 leading-snug">
                Buitenlandse broker gedetecteerd
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onRemindLater}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            title="Sluiten"
          >
            <i className="ph-bold ph-x text-lg"></i>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4 text-xs text-slate-600 leading-relaxed">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-700">Gedetecteerde buitenlandse rekening(en):</span>
            {brokers.map((b) => (
              <span
                key={b}
                className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-extrabold text-[11px]"
              >
                {b}
              </span>
            ))}
          </div>

          <p>
            De meeste buitenlandse brokers vermelden dit niet, maar als Belgisch inwoner ben je wettelijk verplicht om elke buitenlandse effecten- of brokerrekening <strong>eenmalig te melden</strong> bij het <strong>Centraal Aanspreekpunt (CAP)</strong> van de Nationale Bank van België.
          </p>

          <div className="p-3.5 rounded-2xl bg-[#F7F8FA] border border-slate-200 space-y-2">
            <div className="font-extrabold text-slate-900 text-xs">Zo is het in 2 minuten in orde:</div>
            <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600">
              <li>Meld je met <strong>itsme</strong> of eID aan op het officiële NBB CAP-portaal.</li>
              <li>Geef je rekeningnummer/account-ID en het land van de broker in (bv. Cyprus voor eToro, Nederland/Duitsland voor DEGIRO).</li>
              <li>Vink jaarlijks in je belastingaangifte (<strong>Tax-on-web, Vak XIII</strong>) aan dat je deze buitenlandse rekening bezit.</li>
            </ol>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <a
              href="https://cappcc.nbb.be/"
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-all text-center flex items-center justify-center gap-1.5"
            >
              <span>Open NBB CAP-portaal</span>
              <i className="ph-bold ph-arrow-square-out"></i>
            </a>
            <button
              type="button"
              onClick={() => onMarkDeclared(brokers)}
              className="py-2.5 px-4 bg-white hover:bg-emerald-50 text-emerald-700 font-bold rounded-xl border border-emerald-200 transition-all text-center"
            >
              ✓ Ik heb dit al gemeld
            </button>
          </div>

          <button
            type="button"
            onClick={onRemindLater}
            className="w-full py-1.5 text-[11px] font-semibold text-slate-400 hover:text-slate-600 transition-colors"
          >
            Herinner me later (blijft zichtbaar onder Fiscus &amp; TOB)
          </button>
        </div>
      </div>
    </div>
  );
};

export default CapReminderModal;
