// config/tobCatalog.js
// Slimme Belgische TOB-inschatting:
// - Gewone aandelen (STOCK): altijd 0,35% (0.0035)
// - Crypto (CRYPTO): altijd 0,00% (0.0000)
// - ETF's: eerst exacte match op bekende BE/NL ISIN of ticker, anders veilige EER-fallback 0,12% (0.0012)

const KNOWN_ETF_TOB_BY_ISIN = {
  // === 0,12% (Niet-FSMA geregistreerde EER kapitaliserende of distribuerende ETF's) ===
  'IE00B4L5Y983': 0.0012, // IWDA / EUNL - iShares Core MSCI World (Acc)
  'IE00BFY0GT14': 0.0012, // SWRD - SPDR MSCI World (Acc)
  'IE000716YHJ7': 0.0012, // WEBN - Amundi Prime All Country World (Acc)
  'IE0003XJA0J9': 0.0012, // WEBN - Amundi Prime All Country World (Acc, alt ISIN)
  'IE00B3WJKG14': 0.0012, // QDVE - iShares S&P 500 Information Technology (Acc)
  'IE00B5BMR087': 0.0012, // CSPX / SXR8 - iShares Core S&P 500 (Acc)
  'IE00B3XXRP09': 0.0012, // VUSA / VUSD - Vanguard S&P 500 (Dist)
  'IE00BFMXXD54': 0.0012, // VUAA - Vanguard S&P 500 (Acc)
  'IE00BKM4GZ66': 0.0012, // EMIM - iShares Core MSCI EM IMI (Acc)
  'IE00B3RBWM25': 0.0012, // VWRL - Vanguard FTSE All-World (Dist)
  'IE00B53SZB19': 0.0012, // CNDX / SXRV - iShares Nasdaq 100 (Acc)
  'IE00B4L5YC18': 0.0012, // IEMA - iShares MSCI EM (Acc)
  'IE00B4L5YX21': 0.0012, // IMAE / EUNK - iShares Core MSCI Europe (Acc)
  'IE00B1XNHC34': 0.0012, // INRG - iShares Global Clean Energy (Dist)
  'IE00B4ND3602': 0.0012, // SGLN / IGLN - iShares Physical Gold ETC
  'IE00B3YLTY66': 0.0012, // SPYI / IMIE - SPDR MSCI ACWI IMI (Acc)
  'IE00B6R52259': 0.0012, // IUSQ / SSAC - iShares MSCI ACWI (Acc)
  'IE00B8GKDB10': 0.0012, // VHYL / VGWD - Vanguard FTSE All-World High Dividend Yield (Dist)
  'IE00BKX55T58': 0.0012, // VGWL / VEVE - Vanguard FTSE Developed World (Dist)
  'LU1781541179': 0.0012, // LCUW - Amundi MSCI World (Acc)
  'IE000BI8OT95': 0.0012, // MWRD - Amundi MSCI World (Acc)
  'IE00B3ZW0K18': 0.0012, // IUSE - iShares S&P 500 EUR Hedged (Acc)
  'IE00B4K48X80': 0.0012, // IMEU - iShares Core MSCI Europe (Dist)
  'IE000FJJZA01': 0.0012, // FWIA / FWRA - Invesco FTSE All-World (Acc)

  // === 1,32% (FSMA-geregistreerde kapitaliserende ETF's in België) ===
  'IE00BK5BQT80': 0.0132, // VWCE - Vanguard FTSE All-World (Acc)
  'IE00BK5BR626': 0.0132, // VGWE - Vanguard FTSE All-World High Dividend Yield (Acc)
  'IE00BK5BQV03': 0.0132, // VHVE - Vanguard FTSE Developed World (Acc)
  'IE00BK5BR733': 0.0132, // VFEA - Vanguard FTSE Emerging Markets (Acc)
  'IE00BK5BQX27': 0.0132, // VGVF / VGEA - Vanguard FTSE Developed Europe (Acc)
  'IE00B441G979': 0.0132, // IWDE - iShares MSCI World EUR Hedged (Acc)
  'LU0274208692': 0.0132, // XMWO - Xtrackers MSCI World Swap (Acc)
  'LU0392494562': 0.0132, // C001 - ComStage / Amundi MSCI World (Acc)
};

const KNOWN_ETF_TOB_BY_TICKER = {
  IWDA: 0.0012,
  EUNL: 0.0012,
  SWRD: 0.0012,
  WEBN: 0.0012,
  CSPX: 0.0012,
  SXR8: 0.0012,
  VUSA: 0.0012,
  VUAA: 0.0012,
  EMIM: 0.0012,
  VWRL: 0.0012,
  VGWL: 0.0012,
  VGWD: 0.0012,
  VHYL: 0.0012,
  CNDX: 0.0012,
  SXRV: 0.0012,
  IMIE: 0.0012,
  SPYI: 0.0012,
  IUSQ: 0.0012,
  FWIA: 0.0012,
  FWRA: 0.0012,
  VWCE: 0.0132,
  VHVE: 0.0132,
  VFEA: 0.0132,
  IWDE: 0.0132,
};

function inferDefaultTobRate({ assetTypeId = 1, assetTypeName = '', ticker = '', isin = '' } = {}) {
  const cleanIsin = String(isin || '').trim().toUpperCase();
  const baseTicker = String(ticker || '').trim().toUpperCase().split('.')[0];
  const typeUpper = String(assetTypeName || '').trim().toUpperCase();
  const typeId = Number(assetTypeId);

  // 1. Crypto: geen Belgische TOB (0%)
  if (typeId === 3 || typeUpper.includes('CRYPTO')) {
    return { rate: 0.0, verified: true, reason: 'Crypto is vrijgesteld van Belgische TOB (0%).' };
  }

  // 2. Exacte match op bekende ETF ISIN
  if (cleanIsin && KNOWN_ETF_TOB_BY_ISIN[cleanIsin] !== undefined) {
    return {
      rate: KNOWN_ETF_TOB_BY_ISIN[cleanIsin],
      verified: true,
      reason: `Bekende ETF ISIN (${cleanIsin}).`,
    };
  }

  // 3. Exacte match op bekende ETF ticker
  if (baseTicker && KNOWN_ETF_TOB_BY_TICKER[baseTicker] !== undefined) {
    return {
      rate: KNOWN_ETF_TOB_BY_TICKER[baseTicker],
      verified: true,
      reason: `Bekende ETF ticker (${baseTicker}).`,
    };
  }

  // 4. Overige ETF's / fondsen: veilige standaard 0,12% (gebruiker kan 1-klik aanpassen naar 1,32% indien FSMA-Acc)
  if (typeId === 2 || typeUpper.includes('ETF') || typeUpper.includes('FUND')) {
    return {
      rate: 0.0012,
      verified: false,
      reason: 'Standaard EER ETF-tarief (0,12%). Controleer of deze ETF niet onder 1,32% valt.',
    };
  }

  // 5. Gewone aandelen (STOCK): altijd 0,35%
  return {
    rate: 0.0035,
    verified: true,
    reason: 'Gewone aandelen vallen in België standaard onder 0,35% TOB.',
  };
}

module.exports = {
  KNOWN_ETF_TOB_BY_ISIN,
  KNOWN_ETF_TOB_BY_TICKER,
  inferDefaultTobRate,
};
