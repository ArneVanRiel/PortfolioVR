import React from 'react';
import { Link } from 'react-router-dom';
import { BrandLogoMark, AuthHeroIllustration, BROKER_BADGE_STYLES } from '../components/ui/BrandVisuals';

const LandingPage = () => {
  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 overflow-y-auto">
      {/* Top Navigatie */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BrandLogoMark className="w-8 h-8" />
            <span className="text-lg font-extrabold tracking-tight text-slate-900">
              Portfolio<span className="text-emerald-600">VR</span>
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <Link
              to="/login"
              className="px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:text-slate-900 transition-colors"
            >
              Inloggen
            </Link>
            <Link
              to="/login"
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm transition-all"
            >
              Gratis starten
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Sectie */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-16">
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
          <div className="space-y-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
              Gemaakt voor Belgische &amp; Nederlandse beleggers
            </span>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 leading-[1.12]">
              Rust in je beleggingen én je <span className="text-emerald-600">Belgische fiscus</span>.
            </h1>

            <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
              Geen overweldigende Excel-sheets meer. Upload je broker-CSV of koppel via API en zie binnen 30 seconden je echte portefeuille, je tweemaandelijkse <strong>TOB-beurstaks</strong>, je <strong>dividenden</strong> en je <strong>meerwaardebelasting 2026 (FIFO)</strong>.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <Link
                to="/login"
                className="px-6 py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-all text-center text-sm"
              >
                Account aanmaken / Inloggen →
              </Link>
              <a
                href="#hoe-het-werkt"
                className="px-6 py-3.5 bg-white hover:bg-slate-50 text-slate-700 font-bold rounded-xl border border-slate-200 transition-all text-center text-sm"
              >
                Bekijk hoe het werkt
              </a>
            </div>

            <div className="pt-2 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Werkt met o.a.
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(BROKER_BADGE_STYLES).map(([k, b]) => (
                  <span key={k} className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${b.bg}`}>
                    {b.label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white p-4 sm:p-6 rounded-3xl border border-slate-200/80 shadow-sm">
            <AuthHeroIllustration />
          </div>
        </section>

        {/* 3 Kernvoordelen */}
        <section id="hoe-het-werkt" className="space-y-6">
          <div className="text-center max-w-xl mx-auto space-y-2">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Eenvoudig van opzet, sterk op lokale details
            </h2>
            <p className="text-sm text-slate-500">
              Kies zelf welke onderdelen je aanzet — start simpel met je portefeuille en fiscus, en breid uit wanneer jij dat wilt.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-2xl">
                <i className="ph-fill ph-receipt"></i>
              </div>
              <h3 className="text-base font-extrabold text-slate-900">Automatische TOB &amp; Betaalgids</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Direct per maand hoeveel beurstaks je zelf nog moet aangeven voor buitenlandse brokers, inclusief officiële MyMinfin-links en IBAN.
              </p>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-2xl">
                <i className="ph-fill ph-scales"></i>
              </div>
              <h3 className="text-base font-extrabold text-slate-900">Meerwaardebelasting 2026 (FIFO)</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Automatische FIFO-berekening met ijkprijzen op 31/12/2025, de €10.000 vrijstelling en de jaarlijkse €1.000 meeneemregeling.
              </p>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-2xl">
                <i className="ph-fill ph-sliders-horizontal"></i>
              </div>
              <h3 className="text-base font-extrabold text-slate-900">Kies zelf je modules</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Alleen je beleggingsportfolio zien, of later ook Budget &amp; Cashflow aanzetten? Jij kiest zelf hoe rustig je scherm blijft.
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white py-6 px-4 text-center text-xs text-slate-500">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>© {new Date().getFullYear()} PortfolioVR — Indicatief overzicht, geen officieel belasting- of beleggingsadvies.</span>
          <Link to="/login" className="font-bold text-emerald-700 hover:underline">
            Inloggen →
          </Link>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
