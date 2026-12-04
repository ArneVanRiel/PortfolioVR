// Catalogus van alle bekende aandeel- & ETF-parameters in PortfolioVR
// Gebruikt door de Strategie Builder om elke strategie vrij te kunnen samenstellen op basis van regels.

export const PARAMETER_CATEGORIES = [
  { id: 'FUNDAMENTAL', label: 'Fundamenteel & Kwaliteit', icon: 'ph-chart-bar' },
  { id: 'VALUATION', label: 'Waardering & Intrinsiek', icon: 'ph-scales' },
  { id: 'TECHNICAL', label: 'Technisch & Momentum', icon: 'ph-trend-up' },
  { id: 'ETF_ASSET', label: 'ETF & Asset Eigenschappen', icon: 'ph-globe' }
];

export const STRATEGY_PARAMETERS_CATALOG = [
  // 1. Fundamenteel & Kwaliteit
  {
    key: 'selectiecriteria',
    label: 'Kwaliteitsscore (0–5)',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '/ 5',
    min: 0,
    max: 5,
    step: 1,
    defaultOp: '>=',
    defaultValue: 5,
    description: 'Aantal behaalde kwaliteitscriteria (0 t/m 5)'
  },
  {
    key: 'waarde_verdeling',
    label: 'Waardeverdeling Score',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '',
    step: 0.1,
    defaultOp: '>',
    defaultValue: 0,
    description: 'Samengestelde kwaliteits- en schuldscore voor weging'
  },
  {
    key: 'waarde_verdeling_rising',
    label: 'Waardeverdeling stijgt (t.o.v. vorig kwartaal)',
    category: 'FUNDAMENTAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'Waar als de waardeverdeling hoger ligt dan het vorige kwartaal'
  },
  {
    key: 'all_fcf_positive',
    label: 'Alle 10j Free Cash Flow (FCF) positief',
    category: 'FUNDAMENTAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'Elk jaar van de afgelopen 10 jaar positieve vrije kasstroom'
  },
  {
    key: 'fcf_growth_positive',
    label: 'FCF Groei > 0%',
    category: 'FUNDAMENTAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'Gemiddelde jaarlijkse groei van vrije kasstroom is positief'
  },
  {
    key: 'gem_groeipercentage_FCF',
    label: 'Gem. FCF Groeipercentage',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '%',
    step: 1,
    defaultOp: '>=',
    defaultValue: 8,
    description: 'Gemiddelde jaarlijkse groeivoet van de Free Cash Flow (%)'
  },
  {
    key: 'standaard_deviatie_FCF',
    label: 'FCF Volatiliteit (Standaarddeviatie)',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '%',
    step: 1,
    defaultOp: '<=',
    defaultValue: 25,
    description: 'Stabiliteit/spreiding van de FCF-groei over 10 jaar'
  },
  {
    key: 'waardefactor_FCF',
    label: 'Waardefactor FCF',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '',
    step: 0.1,
    defaultOp: '>',
    defaultValue: 0,
    description: 'FCF-groei gedeeld door volatiliteit kwadraat'
  },
  {
    key: 'latest_fcf_yearly_ttm',
    label: 'Laatste Jaar-FCF (TTM)',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: 'M',
    step: 10,
    defaultOp: '>',
    defaultValue: 0,
    description: 'Meest recente 12-maands Free Cash Flow'
  },
  {
    key: 'avg_roe_10y_gt_15',
    label: 'Gem. 10j ROE >= 15%',
    category: 'FUNDAMENTAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: '10-jaars gemiddeld rendement op eigen vermogen minstens 15%'
  },
  {
    key: 'gemiddelde_stijging_ROE_10_Y',
    label: 'Gem. 10j ROE (%)',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '%',
    step: 1,
    defaultOp: '>=',
    defaultValue: 15,
    description: 'Gemiddelde Return on Equity over de laatste 10 jaar (%)'
  },
  {
    key: 'standaard_deviatie_ROE',
    label: 'ROE Volatiliteit (Standaarddeviatie)',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '%',
    step: 1,
    defaultOp: '<=',
    defaultValue: 10,
    description: 'Spreiding/stabiliteit van ROE over 10 jaar'
  },
  {
    key: 'waardefactor_ROE',
    label: 'Waardefactor ROE (Gem. ROE - StdDev)',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: '',
    step: 0.05,
    defaultOp: '>',
    defaultValue: 0,
    description: 'Risico-gecorrigeerde ROE score'
  },
  {
    key: 'ltd_equity_lt_1',
    label: 'Schuldgraad LTD / Equity < 1',
    category: 'FUNDAMENTAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'Langlopende schuld is kleiner dan het eigen vermogen'
  },
  {
    key: 'waardefactor_LTD_equity',
    label: 'Schuldgraad (LTD / Eigen Vermogen)',
    category: 'FUNDAMENTAL',
    valueType: 'number',
    unit: 'x',
    step: 0.1,
    defaultOp: '<=',
    defaultValue: 1.0,
    description: 'Gemiddelde verhouding langlopende schuld op eigen vermogen'
  },

  // 2. Waardering & Intrinsiek
  {
    key: 'price_to_intrinsic',
    label: 'Prijs / Intrinsieke Waarde Ratio',
    category: 'VALUATION',
    valueType: 'number',
    unit: 'x',
    step: 0.05,
    defaultOp: '<=',
    defaultValue: 1.3,
    description: 'Koers gedeeld door berekende intrinsieke waarde (1.0 = exact faire waarde)'
  },
  {
    key: 'intrinsieke_waarde',
    label: 'Intrinsieke Waarde (DCF)',
    category: 'VALUATION',
    valueType: 'number',
    unit: '€/$',
    step: 1,
    defaultOp: '>',
    defaultValue: 0,
    description: 'Berekende intrinsieke waarde per aandeel o.b.v. 10j DCF'
  },
  {
    key: 'current_price',
    label: 'Huidige Koers',
    category: 'VALUATION',
    valueType: 'number',
    unit: '€/$',
    step: 1,
    defaultOp: '>',
    defaultValue: 1,
    description: 'Laatste bekende marktprijs van het aandeel of de ETF'
  },

  // 3. Technisch & Momentum
  {
    key: 'macd_above_signal',
    label: 'MACD boven Signaallijn',
    category: 'TECHNICAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'Technisch momentum: MACD-lijn ligt boven de signaallijn'
  },
  {
    key: 'macd_bullish_crossover',
    label: 'MACD Bullish Crossover (Koopsignaal)',
    category: 'TECHNICAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'MACD kruist opwaarts door de signaallijn'
  },
  {
    key: 'macd_bearish_crossover',
    label: 'MACD Bearish Crossover (Verkoopsignaal)',
    category: 'TECHNICAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'MACD kruist neerwaarts door de signaallijn'
  },
  {
    key: 'above_200_sma',
    label: 'Koers boven 200-daags gemiddelde (200-SMA)',
    category: 'TECHNICAL',
    valueType: 'boolean',
    defaultOp: '==',
    defaultValue: true,
    description: 'Langetermijn opwaartse prijstrend actief'
  },
  {
    key: 'ath_distance_pct',
    label: 'Afstand onder All-Time High (%)',
    category: 'TECHNICAL',
    valueType: 'number',
    unit: '%',
    step: 1,
    defaultOp: '>=',
    defaultValue: 5,
    description: 'Hoeveel procent de koers onder de hoogste koers ooit noteert (0% = op ATH)'
  },

  // 4. ETF & Asset Eigenschappen
  {
    key: 'asset_type',
    label: 'Asset Type',
    category: 'ETF_ASSET',
    valueType: 'select',
    options: [
      { value: 'STOCK', label: 'Aandeel (Stock)' },
      { value: 'ETF', label: 'ETF' },
      { value: 'CRYPTO', label: 'Crypto' }
    ],
    defaultOp: '==',
    defaultValue: 'STOCK',
    description: 'Filter op type beleggingsproduct'
  },
  {
    key: 'ter_pct',
    label: 'Lopende Kosten (TER %)',
    category: 'ETF_ASSET',
    valueType: 'number',
    unit: '%',
    step: 0.01,
    defaultOp: '<=',
    defaultValue: 0.25,
    description: 'Jaarlijkse fondskosten van de ETF in %'
  },
  {
    key: 'tob_pct',
    label: 'Beurstaks (TOB %)',
    category: 'ETF_ASSET',
    valueType: 'number',
    unit: '%',
    step: 0.01,
    defaultOp: '<=',
    defaultValue: 0.12,
    description: 'Belgische beurstaks op transacties (%)'
  },
  {
    key: 'historical_return_pct',
    label: 'Historisch / Verwacht Jaarrendement (%)',
    category: 'ETF_ASSET',
    valueType: 'number',
    unit: '%',
    step: 0.5,
    defaultOp: '>=',
    defaultValue: 7,
    description: 'Gemiddeld jaarlijks rendement op basis van historie'
  }
];

export const NUMERIC_OPERATORS = [
  { value: '>=', label: '≥ (minstens)' },
  { value: '<=', label: '≤ (hoogstens)' },
  { value: '>', label: '> (groter dan)' },
  { value: '<', label: '< (kleiner dan)' },
  { value: '==', label: '= (gelijk aan)' }
];

export const createRuleFromParam = (paramKey) => {
  const param = STRATEGY_PARAMETERS_CATALOG.find(p => p.key === paramKey) || STRATEGY_PARAMETERS_CATALOG[0];
  return {
    id: `${param.key}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    paramKey: param.key,
    operator: param.defaultOp,
    value: param.defaultValue
  };
};
