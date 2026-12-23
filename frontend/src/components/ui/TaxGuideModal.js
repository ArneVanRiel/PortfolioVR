import React, { useState } from 'react';

const TaxGuideModal = ({ isOpen, onClose }) => {
  const [copiedIban, setCopiedIban] = useState(false);

  if (!isOpen) return null;

  const handleCopyIban = () => {
    navigator.clipboard.writeText('BE39 6792 0022 9319');
    setCopiedIban(true);
    setTimeout(() => setCopiedIban(false), 2500);
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-3xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center text-xl shrink-0">
              <i className="ph-fill ph-bank"></i>
            </span>
            <div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">
                BELGISCHE BELEGGERSGIDS
              </span>
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 mt-1">
                Hoe &amp; waar belastingen aangeven in België?
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Alles wat je als Belgische belegger moet weten over TOB, CAP (NBB), dividenden en meerwaarde 2026.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            title="Sluiten"
          >
            <i className="ph-bold ph-x text-lg"></i>
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {/* 1. TOB */}
            <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200 space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-slate-900 font-extrabold text-sm">
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[10px] flex items-center justify-center shrink-0">1</span>
                  <span>Beurstaks (TOB)</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Bij buitenlandse brokers (eToro, Trading 212, IBKR...) dien je de TOB zelf in via <strong>MyMinfin (DivTax)</strong> uiterlijk de laatste werkdag van de <strong>2e maand</strong> na de transactiemaand.
                </p>
                <div className="p-2.5 bg-white rounded-xl border border-slate-200 space-y-1">
                  <div className="text-[10px] font-bold uppercase text-slate-400">IBAN FOD Financiën</div>
                  <div className="flex items-center justify-between gap-2">
                    <code className="font-mono font-bold text-slate-900 text-xs">BE39 6792 0022 9319</code>
                    <button
                      type="button"
                      onClick={handleCopyIban}
                      className="px-2 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-[10px] shrink-0"
                    >
                      {copiedIban ? '✓ Gekopieerd' : 'Kopieer'}
                    </button>
                  </div>
                  <div className="text-[10px] text-slate-500">
                    BIC: <strong>GEBABEBB</strong> • Inningscentrum Diverse Taksen.
                  </div>
                </div>
              </div>
              <div className="space-y-1.5 pt-1">
                <a
                  href="https://divtax.minfin.fgov.be/mainPageManualDeclaration/taxpayer"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block w-full text-center px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-[11px]"
                >
                  Open DivTax ↗
                </a>
                <a
                  href="https://financien.belgium.be/nl/ondernemingen/overige-belastingen/diverse-taksen/taks-%20beursverrichtingen#q8"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block w-full text-center px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold rounded-xl text-[11px]"
                >
                  FOD Info &amp; Teruggave ↗
                </a>
              </div>
            </div>

            {/* 2. CAP (NBB) */}
            <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200 space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-slate-900 font-extrabold text-sm">
                  <span className="w-5 h-5 rounded-full bg-slate-800 text-white text-[10px] flex items-center justify-center shrink-0">2</span>
                  <span>Buitenlandse Rekening (CAP)</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Elke Belgische belegger met een buitenlandse broker (DEGIRO, eToro, Trading 212, IBKR, Trade Republic...) moet deze rekening <strong>eenmalig melden</strong> bij het Centraal Aanspreekpunt (CAP) van de Nationale Bank (met itsme) én jaarlijks aanvinken in <strong>Vak XIII</strong> van Tax-on-web.
                </p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Je kunt onder <strong>Beleggingsinstellingen</strong> per broker afvinken of je deze melding al gedaan hebt.
                </p>
              </div>
              <a
                href="https://cappcc.nbb.be/"
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full text-center px-3 py-2 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold rounded-xl text-[11px]"
              >
                Melden bij NBB (CAP) ↗
              </a>
            </div>

            {/* 3. Dividenden & Meerwaarde 2026 */}
            <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200 space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-slate-900 font-extrabold text-sm">
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[10px] flex items-center justify-center shrink-0">3</span>
                  <span>Dividenden &amp; Meerwaarde</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  <strong>Dividenden:</strong> Ingehouden Belgische RV op losse aandelen kun je terugvragen tot <strong>€249,90</strong> via <strong>Code 1437 / 2437</strong> (vrijstelling €833). Buitenlandse dividenden zonder Belgische inhouding boven €833 geef je aan in <strong>Code 1444</strong>.
                </p>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  <strong>Meerwaarde (2026+):</strong> 10% op gerealiseerde winsten boven <strong>€10.000 vrijstelling</strong> per jaar (FIFO met ijkkoers 31/12/2025).
                </p>
              </div>
              <a
                href="https://www.minfin.fgov.be/myminfin-web/"
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full text-center px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-[11px]"
              >
                Naar Tax-on-web ↗
              </a>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-[#F7F8FA] flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
          >
            Sluiten
          </button>
        </div>
      </div>
    </div>
  );
};

export default TaxGuideModal;
