import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogoMark, BROKER_BADGE_STYLES } from '../components/ui/BrandVisuals';

const LandingPage = () => {
  const [previewMode, setPreviewMode] = useState('ok'); // 'ok' | 'action'

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 overflow-y-auto font-sans">
      {/* Top Navigatie */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <BrandLogoMark className="w-8 h-8" />
            <span className="text-lg font-extrabold tracking-tight text-slate-900">
              Portfolio<span className="text-emerald-600">VR</span>
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-bold text-slate-600">
            <a href="#beginners" className="hover:text-emerald-700 transition-colors">
              Voor beginners
            </a>
            <a href="#hoe" className="hover:text-emerald-700 transition-colors">
              Hoe werkt het?
            </a>
            <a href="#waarom" className="hover:text-emerald-700 transition-colors">
              Waarom PortfolioVR?
            </a>
          </nav>

          <div className="flex items-center gap-2">
            <Link
              to="/login"
              className="px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:text-slate-900 transition-colors"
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

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-20">
        {/* 1. HERO SECTIE: 1 duidelijke vraag + realistische app-preview (centjesapp-eenvoud in Emerald stijl) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
              Speciaal voor beginnende beleggers in België
            </span>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-slate-900 leading-[1.1]">
              Beginnen met beleggen zonder schrik voor de <span className="text-emerald-600">fiscus</span>.
            </h1>

            <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
              Weet in één oogopslag wat je moet aangeven, welke verborgen kosten je betaalt en of je helemaal in orde bent — ook als je net met je eerste <strong>€ 50</strong> begint.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <Link
                to="/login"
                className="px-6 py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-all text-center text-sm"
              >
                Gratis starten →
              </Link>
              <a
                href="#hoe"
                className="px-6 py-3.5 bg-white hover:bg-slate-50 text-slate-700 font-bold rounded-xl border border-slate-200 transition-all text-center text-sm"
              >
                Bekijk hoe het werkt
              </a>
            </div>

            <div className="pt-2 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Werkt met elke broker, waaronder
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

          {/* Interactieve iPhone-Mockup met 1-getal App-Preview (Calm FinTech Emerald) */}
          <div className="lg:col-span-6 flex flex-col items-center">
            {/* Subtiele toggle boven de iPhone om het verschil in 1 klik te voelen */}
            <div className="mb-3 inline-flex rounded-xl p-1 bg-white border border-slate-200/80 shadow-2xs text-xs font-bold">
              <button
                type="button"
                onClick={() => setPreviewMode('ok')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  previewMode === 'ok' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <i className="ph-fill ph-check-circle text-sm"></i>
                <span>Alles in orde</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('action')}
                className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                  previewMode === 'action' ? 'bg-amber-500 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <i className="ph-fill ph-clock text-sm"></i>
                <span>Aangifte nodig</span>
              </button>
            </div>

            {/* Realistische iPhone Behuizing */}
            <div className="w-full max-w-[340px] rounded-[3rem] bg-slate-900 p-3 shadow-2xl ring-1 ring-slate-800 relative">
              {/* Zijknoppen (subtiel) */}
              <div className="hidden sm:block absolute -left-[3px] top-24 w-[3px] h-8 bg-slate-700 rounded-l-sm"></div>
              <div className="hidden sm:block absolute -left-[3px] top-36 w-[3px] h-12 bg-slate-700 rounded-l-sm"></div>
              <div className="hidden sm:block absolute -right-[3px] top-32 w-[3px] h-14 bg-slate-700 rounded-r-sm"></div>

              {/* iPhone Scherm */}
              <div className="bg-[#F7F8FA] rounded-[2.35rem] overflow-hidden flex flex-col border border-slate-800/40">
                {/* iOS Statusbalk + Dynamic Island */}
                <div className="bg-white px-5 pt-2.5 pb-2 flex items-center justify-between text-[11px] font-bold text-slate-900">
                  <span className="tabular-nums">9:41</span>
                  <div className="w-20 h-5 bg-slate-900 rounded-full flex items-center justify-end pr-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-700"></span>
                  </div>
                  <div className="flex items-center gap-1 text-slate-800">
                    <i className="ph-fill ph-cell-signal-full text-xs"></i>
                    <i className="ph-fill ph-wifi-high text-xs"></i>
                    <i className="ph-fill ph-battery-full text-xs"></i>
                  </div>
                </div>

                {/* App Header in iPhone */}
                <div className="bg-white px-4 py-2 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <BrandLogoMark className="w-5 h-5" />
                    <span className="text-xs font-extrabold tracking-tight text-slate-900">
                      Portfolio<span className="text-emerald-600">VR</span>
                    </span>
                  </div>
                  <span className="text-[10px] font-bold text-slate-400">Overzicht</span>
                </div>

                {/* App Inhoud (identiek aan de echte app op GSM!) */}
                <div className="p-3.5 space-y-3">
                  {/* DE ENE VRAAG + HET ENE GETAL */}
                  <div className={`rounded-2xl p-4 border transition-colors ${
                    previewMode === 'ok'
                      ? 'bg-emerald-50/80 border-emerald-200/80'
                      : 'bg-amber-50/80 border-amber-200'
                  }`}>
                    <div className="text-[11px] font-bold text-slate-600">
                      Moet ik deze maand iets aangeven bij de fiscus?
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-3xl font-extrabold tracking-tight text-slate-900 tabular-nums">
                        {previewMode === 'ok' ? '€ 0,00' : '€ 4,20'}
                      </span>
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                        previewMode === 'ok'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-amber-100 text-amber-900 border-amber-300'
                      }`}>
                        <i className={`ph-fill ${previewMode === 'ok' ? 'ph-check-circle' : 'ph-clock'}`}></i>
                        <span>{previewMode === 'ok' ? 'Alles is in orde' : 'Vóór 31 mei'}</span>
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                      {previewMode === 'ok'
                        ? 'Je buitenlandse rekening is gemeld, je beurstaks staat op € 0 en je dividenden blijven onder € 833.'
                        : 'Je kocht 2 ETF’s bij DEGIRO. Open je 1-klik invulkaart voor DivTax of download je PDF.'}
                    </p>
                  </div>

                  {/* 3 Eenvoudige Controlepunten eronder */}
                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                          <i className="ph-fill ph-bank text-sm"></i>
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 text-[11px] truncate">Buitenlandse rekening (CAP)</div>
                          <div className="text-[10px] text-slate-500 truncate">Eenmalig melden bij NBB</div>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        Gemeld ✔
                      </span>
                    </div>

                    <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          previewMode === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                        }`}>
                          <i className="ph-fill ph-receipt text-sm"></i>
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 text-[11px] truncate">Beurstaks (TOB)</div>
                          <div className="text-[10px] text-slate-500 truncate">Elke 2 maanden via DivTax</div>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums border shrink-0 ${
                        previewMode === 'ok'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}>
                        {previewMode === 'ok' ? '€ 0,00' : '€ 4,20 open'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                          <i className="ph-fill ph-coins text-sm"></i>
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 text-[11px] truncate">Dividenden &amp; Winst</div>
                          <div className="text-[10px] text-slate-500 truncate">€ 833 div. + € 10.000 winst vrij</div>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        Vrijgesteld
                      </span>
                    </div>
                  </div>
                </div>

                {/* Mini GSM Duim-Navigatie onderaan in de iPhone */}
                <div className="bg-white border-t border-slate-200/80 px-4 pt-2 pb-3 flex items-center justify-around text-[10px] font-bold">
                  <div className="flex flex-col items-center gap-0.5 text-emerald-600">
                    <i className="ph-fill ph-chart-pie text-base"></i>
                    <span>Overzicht</span>
                  </div>
                  <div className="flex flex-col items-center gap-0.5 text-slate-400">
                    <i className="ph-fill ph-list-dashes text-base"></i>
                    <span>Transacties</span>
                  </div>
                  <div className="flex flex-col items-center gap-0.5 text-slate-400 relative">
                    <i className="ph-fill ph-receipt text-base"></i>
                    {previewMode === 'action' && (
                      <span className="absolute -top-0.5 right-1 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white"></span>
                    )}
                    <span>Belastingen</span>
                  </div>
                </div>

                {/* iOS Home Indicator */}
                <div className="bg-white pb-2 flex justify-center">
                  <div className="w-28 h-1 rounded-full bg-slate-900/20"></div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. VOOR BEGINNERS: DE 4 REGELS IN GEWONE MENSENTAAL */}
        <section id="beginners" className="space-y-8 scroll-mt-20">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <span className="inline-block px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200">
              Geen vakjargon
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Net begonnen met beleggen? Hier moet je op letten
            </h2>
            <p className="text-sm text-slate-500 leading-relaxed">
              Veel starters twijfelen om te beginnen omdat niemand helder uitlegt wat de fiscus verwacht. Dit zijn de 4 enige regels — en PortfolioVR regelt de opvolging voor jou.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
            <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-2.5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl shrink-0">
                  <i className="ph-fill ph-bank"></i>
                </div>
                <div>
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">Regel 1 • Eenmalig</div>
                  <h3 className="text-base font-extrabold text-slate-900">Buitenlandse rekening melden</h3>
                </div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Open je een rekening bij een buitenlandse app (zoals DEGIRO, eToro of Trade Republic)? Dan moet je die één keer online aangeven bij de Nationale Bank (CAP) en vermelden op je belastingbrief.
              </p>
              <div className="text-[11px] font-bold text-emerald-700 pt-1">
                ✓ PortfolioVR herkent buitenlandse brokers automatisch en geeft je de directe link.
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-2.5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl shrink-0">
                  <i className="ph-fill ph-receipt"></i>
                </div>
                <div>
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">Regel 2 • Per aankoop / verkoop</div>
                  <h3 className="text-base font-extrabold text-slate-900">Beurstaks (TOB)</h3>
                </div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Op elke aankoop of verkoop betaal je een kleine taks (meestal 0,12% voor ETF’s of 0,35% voor aandelen). Belgische brokers houden dit zelf in; bij buitenlandse brokers geef je dit binnen 2 maanden zelf aan.
              </p>
              <div className="text-[11px] font-bold text-emerald-700 pt-1">
                ✓ PortfolioVR rekent elke maand het exacte bedrag uit én vult je aangiftekaart in.
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-2.5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl shrink-0">
                  <i className="ph-fill ph-coins"></i>
                </div>
                <div>
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">Regel 3 • 1x per jaar</div>
                  <h3 className="text-base font-extrabold text-slate-900">Dividenden &amp; geld terugvragen</h3>
                </div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Krijg je dividend uitbetaald? De eerste <strong className="tabular-nums">€ 833 per jaar</strong> is vrijgesteld. Hield jouw broker al 30% belasting in, dan kun je dat geld gewoon terugvragen via je belastingbrief!
              </p>
              <div className="text-[11px] font-bold text-emerald-700 pt-1">
                ✓ PortfolioVR toont exact welk bedrag je mag invullen (Code 1437 of 1444).
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-2xs space-y-2.5">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl shrink-0">
                  <i className="ph-fill ph-scales"></i>
                </div>
                <div>
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">Regel 4 • Kosten &amp; Winst</div>
                  <h3 className="text-base font-extrabold text-slate-900">Brokerkosten &amp; Meerwaardebelasting</h3>
                </div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Let naast belastingen ook op transactie- en wisselkoerskosten. Vanaf 2026 geldt in België bovendien een meerwaardebelasting van 10%, maar de eerste <strong className="tabular-nums">€ 10.000 winst per jaar</strong> blijft volledig vrijgesteld.
              </p>
              <div className="text-[11px] font-bold text-emerald-700 pt-1">
                ✓ PortfolioVR houdt je vrijstelling én aankoopkosten automatisch voor je bij.
              </div>
            </div>
          </div>
        </section>

        {/* 3. HOE WERKT HET? (#hoe — exact de duidelijke 3-stappen opbouw van centjesapp.be/#hoe) */}
        <section id="hoe" className="space-y-8 scroll-mt-20">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <span className="inline-block px-3 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200">
              In 3 simpele stappen
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Hoe werkt PortfolioVR?
            </h2>
            <p className="text-sm text-slate-500">
              Geen ingewikkelde Excel-formules. Binnen 2 minuten weet je precies waar je staat.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-white p-6 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <span className="w-9 h-9 rounded-2xl bg-emerald-600 text-white font-extrabold text-sm flex items-center justify-center shadow-sm">
                  1
                </span>
                <i className="ph-fill ph-upload-simple text-2xl text-emerald-200"></i>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-extrabold text-slate-900">Breng je aankopen samen</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Voeg je eerste aankoop handmatig toe in 10 seconden, of upload het rekeningoverzicht (CSV / Excel) van je broker. Dubbele rijen worden automatisch herkend.
                </p>
              </div>
            </div>

            <div className="bg-white p-6 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <span className="w-9 h-9 rounded-2xl bg-emerald-600 text-white font-extrabold text-sm flex items-center justify-center shadow-sm">
                  2
                </span>
                <i className="ph-fill ph-sparkle text-2xl text-emerald-200"></i>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-extrabold text-slate-900">Zie direct of je in orde bent</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  De app herkent automatisch of jouw broker (zoals Bolero of Saxo) de belastingen al inhoudt, of dat je bij een buitenlandse app zelf nog iets moet aangeven.
                </p>
              </div>
            </div>

            <div className="bg-white p-6 rounded-3xl border border-slate-200/80 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <span className="w-9 h-9 rounded-2xl bg-emerald-600 text-white font-extrabold text-sm flex items-center justify-center shadow-sm">
                  3
                </span>
                <i className="ph-fill ph-file-pdf text-2xl text-emerald-200"></i>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-extrabold text-slate-900">Volg je 1-klik stappenplan</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Krijg op tijd een melding vóór de deadline, download je kant-en-klare PDF-rapport of kopieer de juiste vakken direct naar DivTax en Tax-on-web.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 4. WAAROM PORTFOLIOVR + VERTROUWEN & CTA */}
        <section id="waarom" className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 sm:p-10 space-y-8 scroll-mt-20">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 font-extrabold text-sm text-slate-900">
                <i className="ph-fill ph-device-mobile text-emerald-600 text-lg"></i>
                <span>Rustig op je gsm</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Geen druk beursplatform met 50 grafieken, maar 3 heldere schermen: Overzicht, Transacties en Belastingen.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 font-extrabold text-sm text-slate-900">
                <i className="ph-fill ph-shield-check text-emerald-600 text-lg"></i>
                <span>Veilig &amp; privacy-first</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Geen advertenties, geen verkoop van data en beveiligd met tweestapsverificatie (2FA) via je Authenticator-app.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 font-extrabold text-sm text-slate-900">
                <i className="ph-fill ph-gift text-emerald-600 text-lg"></i>
                <span>Gratis starten</span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Start volledig gratis met je portefeuille, CSV-imports en Belgische belastinghulp — zonder kredietkaart.
              </p>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div>
              <h3 className="text-lg sm:text-xl font-extrabold text-slate-900">
                Klaar om met een gerust hart te beleggen?
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Maak je gratis account aan en bekijk binnen 2 minuten je persoonlijke belastingstatus.
              </p>
            </div>
            <Link
              to="/login"
              className="w-full sm:w-auto px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-all text-center text-sm shrink-0"
            >
              Gratis account aanmaken →
            </Link>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-white py-6 px-4 text-center text-xs text-slate-500">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>© {new Date().getFullYear()} PortfolioVR — Indicatief hulpmiddel, geen officieel belasting- of beleggingsadvies.</span>
          <Link to="/login" className="font-bold text-emerald-700 hover:underline">
            Inloggen →
          </Link>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
