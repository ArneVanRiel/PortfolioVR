import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const TOB_CAPS_EUR = {
  '0.12': 1300,
  '0.35': 1600,
  '1.32': 4000,
};

/**
 * Groepeert alle TOB-transacties van een maand exact volgens het Belgische 120-TA / DivTax model:
 * - Uitgesplitst per tarief: 0,12% (plafond €1.300), 0,35% (plafond €1.600), 1,32% (plafond €4.000)
 * - Gescheiden in Tabel A (plafond niet bereikt) en Tabel B (plafond wel bereikt)
 */
export function computeDivTaxBreakdown(monthGroup) {
  const makeBucket = () => ({
    '0.12': { count: 0, base: 0, tax: 0 },
    '0.35': { count: 0, base: 0, tax: 0 },
    '1.32': { count: 0, base: 0, tax: 0 },
  });

  const tableA = makeBucket(); // plafond niet bereikt
  const tableB = makeBucket(); // plafond wel bereikt

  const txs = monthGroup?.transactions || [];
  txs.forEach((tx) => {
    const rawRatePct = (Number(tx.rate || 0.0035) * 100);
    let rateKey = '0.35';
    if (Math.abs(rawRatePct - 0.12) < 0.05) rateKey = '0.12';
    else if (Math.abs(rawRatePct - 1.32) < 0.15) rateKey = '1.32';

    const baseEur = Number(tx.valueEur !== undefined ? tx.valueEur : tx.value) || 0;
    const rawTaxEur = baseEur * (Number(rateKey) / 100);
    const cap = TOB_CAPS_EUR[rateKey];
    const hitCap = rawTaxEur >= cap;
    const actualTaxEur = hitCap ? cap : rawTaxEur;

    const target = hitCap ? tableB[rateKey] : tableA[rateKey];
    target.count += 1;
    target.base += baseEur;
    target.tax += actualTaxEur;
  });

  const totalA = tableA['0.12'].tax + tableA['0.35'].tax + tableA['1.32'].tax;
  const totalB = tableB['0.12'].tax + tableB['0.35'].tax + tableB['1.32'].tax;
  const grandTotal = totalA + totalB;

  return {
    tableA,
    tableB,
    totalA,
    totalB,
    grandTotal,
    totalCount: txs.length,
  };
}

const fmtBeNum = (num) =>
  Number(num || 0).toLocaleString('nl-BE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const BRAND_INK = rgb(0.06, 0.09, 0.16);       // Slate-900 #0F172A
const BRAND_MUTED = rgb(0.39, 0.45, 0.55);     // Slate-500 #64748B
const BRAND_EMERALD = rgb(0.02, 0.59, 0.41);   // Emerald-600 #059669
const BRAND_EMERALD_BG = rgb(0.93, 0.99, 0.96);// Emerald-50
const BRAND_SURFACE = rgb(0.97, 0.97, 0.98);   // #F7F8FA
const BRAND_LINE = rgb(0.88, 0.91, 0.94);      // Slate-200
const BRAND_WHITE = rgb(1, 1, 1);

/**
 * Tekent het officiële PortfolioVR Emerald-logo + koptekst op elk fiscaal PDF-rapport.
 */
function drawPortfolioVrBrandHeader(page, { title, subtitle, font, fontBold }) {
  const topY = 800;

  // 1. PortfolioVR Smaragdgroen icoon-blokje (26 x 26)
  const boxX = 42;
  const boxY = topY - 12;
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: 26,
    height: 26,
    color: BRAND_EMERALD,
  });
  // Witte opwaartse groeipijl in het logo
  page.drawLine({ start: { x: boxX + 5, y: boxY + 8 }, end: { x: boxX + 11, y: boxY + 14 }, thickness: 2.2, color: BRAND_WHITE });
  page.drawLine({ start: { x: boxX + 11, y: boxY + 14 }, end: { x: boxX + 15, y: boxY + 11 }, thickness: 2.2, color: BRAND_WHITE });
  page.drawLine({ start: { x: boxX + 15, y: boxY + 11 }, end: { x: boxX + 21, y: boxY + 19 }, thickness: 2.2, color: BRAND_WHITE });
  // Pijlpunt
  page.drawLine({ start: { x: boxX + 17, y: boxY + 19 }, end: { x: boxX + 21, y: boxY + 19 }, thickness: 2, color: BRAND_WHITE });
  page.drawLine({ start: { x: boxX + 21, y: boxY + 15 }, end: { x: boxX + 21, y: boxY + 19 }, thickness: 2, color: BRAND_WHITE });

  // 2. Merknaam "PortfolioVR" naast het logo
  page.drawText('Portfolio', { x: boxX + 34, y: topY - 1, size: 15, font: fontBold, color: BRAND_INK });
  page.drawText('VR', { x: boxX + 98, y: topY - 1, size: 15, font: fontBold, color: BRAND_EMERALD });
  page.drawText('Belgische Fiscus & Beleggingsrapport', { x: boxX + 34, y: topY - 12, size: 7.5, font, color: BRAND_MUTED });

  // Datum rechtsboven
  const dateStr = `Opgemaakt: ${new Date().toLocaleDateString('nl-BE')}`;
  page.drawText(dateStr, { x: 455, y: topY - 2, size: 8.5, font, color: BRAND_MUTED });

  // Scheidingslijn onder logo-balk
  page.drawLine({ start: { x: 42, y: topY - 22 }, end: { x: 553, y: topY - 22 }, thickness: 1, color: BRAND_EMERALD });

  // Rapporttitel & subtitel
  page.drawText(title, { x: 42, y: topY - 42, size: 13.5, font: fontBold, color: BRAND_INK });
  if (subtitle) {
    page.drawText(subtitle, { x: 42, y: topY - 57, size: 9, font, color: BRAND_MUTED });
  }

  return topY - 78;
}

function drawPortfolioVrFooter(page, { font, pageNum = 1 }) {
  page.drawLine({ start: { x: 42, y: 42 }, end: { x: 553, y: 42 }, thickness: 0.6, color: BRAND_LINE });
  page.drawText('Gegenereerd met PortfolioVR — Indicatief fiscaal overzicht ter ondersteuning van uw aangifte bij FOD Financien.', {
    x: 42,
    y: 28,
    size: 7.5,
    font,
    color: BRAND_MUTED,
  });
  page.drawText(`Pagina ${pageNum}`, {
    x: 515,
    y: 28,
    size: 7.5,
    font,
    color: BRAND_MUTED,
  });
}

function triggerPdfDownload(pdfBytes, filename) {
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Vult het officiële FOD Financiën PDF-formulier (120-TA-2025) 100% client-side in met pdf-lib
 * en voegt een overzichtelijke bijlagepagina met alle onderliggende transacties toe.
 */
export async function downloadFilledTobPdf(monthGroup, taxpayer = {}) {
  const response = await fetch('/124-taks-beursverrichtingen.pdf');
  if (!response.ok) {
    throw new Error('Kon het officiële FOD Financiën PDF-formulier niet laden.');
  }
  const existingPdfBytes = await response.arrayBuffer();
  const pdfDoc = await PDFDocument.load(existingPdfBytes);
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.06, 0.09, 0.16);
  const emerald = rgb(0.02, 0.59, 0.41);

  const breakdown = computeDivTaxBreakdown(monthGroup);
  const [yearStr = '', monthStr = ''] = String(monthGroup?.month || '').split('-');

  // === PAGINA 1 (Portrait: 595.32 x 841.92) ===
  const page1 = pdfDoc.getPage(0);
  // Maand & Jaar op "gedurende de maand __ __ / __ __ __ __"
  if (monthStr) {
    page1.drawText(monthStr, { x: 414, y: 690, size: 11, font: fontBold, color: ink });
  }
  if (yearStr) {
    page1.drawText(yearStr, { x: 448, y: 690, size: 11, font: fontBold, color: ink });
  }
  // Vinkje bij "ordergever"
  page1.drawText('X', { x: 200, y: 589, size: 11, font: fontBold, color: ink });

  // Optionele identificatiegegevens (blijven 100% lokaal in browser!)
  if (taxpayer.nationalNumber) {
    page1.drawText(String(taxpayer.nationalNumber).trim(), { x: 300, y: 556, size: 10, font, color: ink });
  }
  if (taxpayer.fullName) {
    page1.drawText(String(taxpayer.fullName).trim(), { x: 300, y: 525, size: 10, font, color: ink });
  }
  if (taxpayer.addressLine1) {
    page1.drawText(String(taxpayer.addressLine1).trim(), { x: 300, y: 468, size: 10, font, color: ink });
  }
  if (taxpayer.addressLine2) {
    page1.drawText(String(taxpayer.addressLine2).trim(), { x: 300, y: 448, size: 10, font, color: ink });
  }

  // === PAGINA 2 (Landscape: 841.92 x 595.32) ===
  const page2 = pdfDoc.getPage(1);
  const drawRow = (rowObj, y) => {
    if (!rowObj || rowObj.count === 0) return;
    page2.drawText(String(rowObj.count), { x: 342, y, size: 10, font: fontBold, color: ink });
    page2.drawText(`EUR ${fmtBeNum(rowObj.base)}`, { x: 418, y, size: 10, font, color: ink });
    page2.drawText(`EUR ${fmtBeNum(rowObj.tax)}`, { x: 588, y, size: 10, font: fontBold, color: ink });
  };

  // Tabel A (Plafond niet bereikt)
  drawRow(breakdown.tableA['0.12'], 446);
  drawRow(breakdown.tableA['0.35'], 425);
  drawRow(breakdown.tableA['1.32'], 404);
  if (breakdown.totalA > 0) {
    page2.drawText(`EUR ${fmtBeNum(breakdown.totalA)}`, { x: 588, y: 358, size: 10, font: fontBold, color: ink });
  }

  // Tabel B (Plafond wel bereikt)
  drawRow(breakdown.tableB['0.12'], 268);
  drawRow(breakdown.tableB['0.35'], 247);
  drawRow(breakdown.tableB['1.32'], 226);
  if (breakdown.totalB > 0) {
    page2.drawText(`EUR ${fmtBeNum(breakdown.totalB)}`, { x: 588, y: 180, size: 10, font: fontBold, color: ink });
  }

  // Totaal TE BETALEN taks (A + B)
  page2.drawText(`EUR ${fmtBeNum(breakdown.grandTotal)}`, { x: 432, y: 122, size: 11, font: fontBold, color: ink });

  // === PAGINA 3 (Ondertekening) ===
  const page3 = pdfDoc.getPage(2);
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = String(now.getFullYear());

  if (taxpayer.city) {
    page3.drawText(String(taxpayer.city).trim(), { x: 96, y: 691, size: 10, font, color: ink });
  }
  page3.drawText(dd, { x: 85, y: 666, size: 10, font: fontBold, color: ink });
  page3.drawText(mm, { x: 118, y: 666, size: 10, font: fontBold, color: ink });
  page3.drawText(yyyy, { x: 150, y: 666, size: 10, font: fontBold, color: ink });

  if (taxpayer.fullName) {
    page3.drawText(String(taxpayer.fullName).trim(), { x: 175, y: 575, size: 10, font, color: ink });
  }
  page3.drawText('Ordergever', { x: 148, y: 552, size: 10, font, color: ink });
  if (taxpayer.email) {
    page3.drawText(String(taxpayer.email).trim(), { x: 125, y: 529, size: 10, font, color: ink });
  }

  // === PAGINA 6 (Bijlage: Detailoverzicht transacties voor eigen archief / FOD) ===
  const appendix = pdfDoc.addPage([595.32, 841.92]);
  let y = drawPortfolioVrBrandHeader(appendix, {
    title: `BIJLAGE TOB-AANGIFTE — PERIODE ${monthStr}/${yearStr}`,
    subtitle: `Verrichtingen: ${breakdown.totalCount}   |   Totaal verschuldigde TOB: EUR ${fmtBeNum(breakdown.grandTotal)}`,
    font,
    fontBold,
  });

  // Tabelkop
  appendix.drawText('Datum', { x: 42, y, size: 8.5, font: fontBold, color: ink });
  appendix.drawText('Asset', { x: 112, y, size: 8.5, font: fontBold, color: ink });
  appendix.drawText('Type', { x: 215, y, size: 8.5, font: fontBold, color: ink });
  appendix.drawText('Grondslag (EUR)', { x: 280, y, size: 8.5, font: fontBold, color: ink });
  appendix.drawText('Tarief', { x: 395, y, size: 8.5, font: fontBold, color: ink });
  appendix.drawText('TOB (EUR)', { x: 470, y, size: 8.5, font: fontBold, color: ink });
  y -= 14;

  const sortedTxs = [...(monthGroup?.transactions || [])].sort(
    (a, b) => new Date(a.date) - new Date(b.date)
  );
  sortedTxs.slice(0, 40).forEach((t) => {
    const dLabel = t.date ? new Date(t.date).toLocaleDateString('nl-BE') : '-';
    const baseEur = Number(t.valueEur !== undefined ? t.valueEur : t.value) || 0;
    const ratePct = (Number(t.rate || 0.0035) * 100).toFixed(2);
    const taxEur = Number(t.tobCostEur !== undefined ? t.tobCostEur : t.tobCost) || 0;

    appendix.drawText(dLabel, { x: 42, y, size: 8.5, font, color: ink });
    appendix.drawText(String(t.ticker || '-').slice(0, 16), { x: 112, y, size: 8.5, font: fontBold, color: ink });
    appendix.drawText(String(t.type || '-'), { x: 215, y, size: 8.5, font, color: ink });
    appendix.drawText(fmtBeNum(baseEur), { x: 280, y, size: 8.5, font, color: ink });
    appendix.drawText(`${ratePct}%`, { x: 395, y, size: 8.5, font, color: ink });
    appendix.drawText(fmtBeNum(taxEur), { x: 470, y, size: 8.5, font: fontBold, color: ink });
    y -= 15;
  });
  drawPortfolioVrFooter(appendix, { font, pageNum: 6 });

  const pdfBytes = await pdfDoc.save();
  triggerPdfDownload(pdfBytes, `TOB-Aangifte-120-TA-${monthGroup?.month || 'overzicht'}.pdf`);
}

/**
 * Genereert een strakke, losse 1-pagina PDF-bijlage (met PortfolioVR logo)
 * speciaal om direct op te laden bij Stap 3 ("Bijlagen") in DivTax online!
 */
export async function downloadDivTaxAppendixPdf(monthGroup) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const ink = BRAND_INK;
  const muted = BRAND_MUTED;
  const emerald = BRAND_EMERALD;
  const lineCol = BRAND_LINE;

  const breakdown = computeDivTaxBreakdown(monthGroup);
  const [yearStr = '', monthStr = ''] = String(monthGroup?.month || '').split('-');
  const sortedTxs = [...(monthGroup?.transactions || [])].sort(
    (a, b) => new Date(a.date) - new Date(b.date)
  );

  let pageNum = 1;
  let page = pdfDoc.addPage([595.32, 841.92]);
  let y = drawPortfolioVrBrandHeader(page, {
    title: `DIVTAX BIJLAGE — TOB VERRICHTINGEN (${monthStr}/${yearStr})`,
    subtitle: `Verrichtingen: ${breakdown.totalCount}   |   Totaal verschuldigde TOB: EUR ${fmtBeNum(breakdown.grandTotal)}`,
    font,
    fontBold,
  });

  // Samenvatting per tarief (1-op-1 met DivTax Stap 2)
  page.drawText('1. Samenvatting per tarief (DivTax)', { x: 42, y, size: 10, font: fontBold, color: ink });
  y -= 15;
  page.drawText('Tarief', { x: 42, y, size: 8.5, font: fontBold, color: muted });
  page.drawText('Aantal', { x: 140, y, size: 8.5, font: fontBold, color: muted });
  page.drawText('Belastbare grondslag (EUR)', { x: 220, y, size: 8.5, font: fontBold, color: muted });
  page.drawText('Verschuldigde taks (EUR)', { x: 410, y, size: 8.5, font: fontBold, color: muted });
  y -= 6;
  page.drawLine({ start: { x: 42, y }, end: { x: 553, y }, thickness: 0.7, color: lineCol });
  y -= 14;

  ['0.12', '0.35', '1.32'].forEach((rk) => {
    const cnt = breakdown.tableA[rk].count + breakdown.tableB[rk].count;
    const base = breakdown.tableA[rk].base + breakdown.tableB[rk].base;
    const tax = breakdown.tableA[rk].tax + breakdown.tableB[rk].tax;
    page.drawText(`${rk.replace('.', ',')} %`, { x: 42, y, size: 9, font: fontBold, color: ink });
    page.drawText(String(cnt), { x: 140, y, size: 9, font, color: ink });
    page.drawText(`EUR ${fmtBeNum(base)}`, { x: 220, y, size: 9, font, color: ink });
    page.drawText(`EUR ${fmtBeNum(tax)}`, { x: 410, y, size: 9, font: fontBold, color: cnt > 0 ? emerald : muted });
    y -= 15;
  });

  // Onderliggende transacties
  y -= 16;
  page.drawText('2. Onderliggende transacties', { x: 42, y, size: 10, font: fontBold, color: ink });
  y -= 15;

  const drawTxHeader = (targetPage, posY) => {
    targetPage.drawText('Datum', { x: 42, y: posY, size: 8, font: fontBold, color: muted });
    targetPage.drawText('Broker', { x: 102, y: posY, size: 8, font: fontBold, color: muted });
    targetPage.drawText('Asset', { x: 175, y: posY, size: 8, font: fontBold, color: muted });
    targetPage.drawText('Type', { x: 260, y: posY, size: 8, font: fontBold, color: muted });
    targetPage.drawText('Grondslag (EUR)', { x: 315, y: posY, size: 8, font: fontBold, color: muted });
    targetPage.drawText('Tarief', { x: 415, y: posY, size: 8, font: fontBold, color: muted });
    targetPage.drawText('TOB (EUR)', { x: 480, y: posY, size: 8, font: fontBold, color: muted });
    targetPage.drawLine({ start: { x: 42, y: posY - 5 }, end: { x: 553, y: posY - 5 }, thickness: 0.7, color: lineCol });
  };

  drawTxHeader(page, y);
  y -= 18;

  sortedTxs.forEach((t) => {
    if (y < 65) {
      drawPortfolioVrFooter(page, { font, pageNum });
      pageNum += 1;
      page = pdfDoc.addPage([595.32, 841.92]);
      y = 790;
      drawTxHeader(page, y);
      y -= 18;
    }
    const dLabel = t.date ? new Date(t.date).toLocaleDateString('nl-BE') : '-';
    const brokerLabel = String(t.broker || 'Buitenlands').slice(0, 12);
    const baseEur = Number(t.valueEur !== undefined ? t.valueEur : t.value) || 0;
    const ratePct = (Number(t.rate || 0.0035) * 100).toFixed(2).replace('.', ',');
    const taxEur = Number(t.tobCostEur !== undefined ? t.tobCostEur : t.tobCost) || 0;

    page.drawText(dLabel, { x: 42, y, size: 8.5, font, color: ink });
    page.drawText(brokerLabel, { x: 102, y, size: 8.5, font, color: muted });
    page.drawText(String(t.ticker || '-').slice(0, 14), { x: 175, y, size: 8.5, font: fontBold, color: ink });
    page.drawText(String(t.type || '-'), { x: 260, y, size: 8.5, font, color: ink });
    page.drawText(fmtBeNum(baseEur), { x: 315, y, size: 8.5, font, color: ink });
    page.drawText(`${ratePct}%`, { x: 415, y, size: 8.5, font, color: ink });
    page.drawText(fmtBeNum(taxEur), { x: 480, y, size: 8.5, font: fontBold, color: ink });
    y -= 15;
  });

  drawPortfolioVrFooter(page, { font, pageNum });

  const pdfBytes = await pdfDoc.save();
  triggerPdfDownload(pdfBytes, `PortfolioVR-DivTax-Bijlage-TOB-${monthGroup?.month || 'overzicht'}.pdf`);
}

/**
 * Genereert een professioneel PortfolioVR Dividendbelasting Jaarrapport PDF (Tax-on-web Code 1444 & Code 1437).
 */
export async function downloadDividendTaxReportPdf(yearRow) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const year = String(yearRow?.year || new Date().getFullYear());
  let pageNum = 1;
  let page = pdfDoc.addPage([595.32, 841.92]);
  let y = drawPortfolioVrBrandHeader(page, {
    title: `DIVIDENDBELASTING JAARRAPPORT — INKOMSTENJAAR ${year}`,
    subtitle: 'Overzicht voor uw Belgische personenbelasting (Tax-on-web Vak VII: Code 1444 / 2444 en Code 1437 / 2437)',
    font,
    fontBold,
  });

  // Samenvattingskaarten (2x2 grid)
  const cardW = 248;
  const cardH = 54;
  const drawSummaryBox = (x, topY, label, value, hint, highlight = false) => {
    page.drawRectangle({
      x,
      y: topY - cardH,
      width: cardW,
      height: cardH,
      color: highlight ? BRAND_EMERALD_BG : BRAND_SURFACE,
      borderColor: highlight ? BRAND_EMERALD : BRAND_LINE,
      borderWidth: 0.8,
    });
    page.drawText(label, { x: x + 12, y: topY - 15, size: 8, font: fontBold, color: BRAND_MUTED });
    page.drawText(value, { x: x + 12, y: topY - 33, size: 13, font: fontBold, color: highlight ? BRAND_EMERALD : BRAND_INK });
    page.drawText(hint, { x: x + 12, y: topY - 46, size: 7.5, font, color: BRAND_MUTED });
  };

  drawSummaryBox(42, y, 'TOTAAL NETTO DIVIDENDEN', `EUR ${fmtBeNum(yearRow?.amount)}`, `Zonder RV: EUR ${fmtBeNum(yearRow?.manualAmount)} | Met RV: EUR ${fmtBeNum(yearRow?.withheldAmount)}`);
  drawSummaryBox(305, y, 'CODE 1444 GRONDSLAG (BOVEN EUR 833)', `EUR ${fmtBeNum(yearRow?.code1444Base)}`, 'Aan te geven in Vak VII van Tax-on-web');
  y -= cardH + 10;
  drawSummaryBox(42, y, 'TE BETALEN BELASTING (30% RV)', `EUR ${fmtBeNum(yearRow?.taxDue30)}`, '30% tarief op Code 1444 grondslag', (yearRow?.taxDue30 || 0) === 0);
  drawSummaryBox(305, y, 'TERUGVRAAGBAAR VIA CODE 1437', `EUR ${fmtBeNum(yearRow?.reclaimable1437)}`, 'Max EUR 249,90 (enkel losse aandelen met Belgische RV)');

  y -= cardH + 24;
  page.drawText(`Uitsplitsing per Aandeel / ETF (${year})`, { x: 42, y, size: 10.5, font: fontBold, color: BRAND_INK });
  y -= 16;

  const drawDivTableHeader = (targetPage, posY) => {
    targetPage.drawText('Ticker / Asset', { x: 42, y: posY, size: 8.5, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Aantal uitbetalingen', { x: 260, y: posY, size: 8.5, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Netto dividend (EUR)', { x: 430, y: posY, size: 8.5, font: fontBold, color: BRAND_MUTED });
    targetPage.drawLine({ start: { x: 42, y: posY - 5 }, end: { x: 553, y: posY - 5 }, thickness: 0.7, color: BRAND_LINE });
  };

  drawDivTableHeader(page, y);
  y -= 18;

  const stocks = yearRow?.stocks || [];
  stocks.forEach((s) => {
    if (y < 70) {
      drawPortfolioVrFooter(page, { font, pageNum });
      pageNum += 1;
      page = pdfDoc.addPage([595.32, 841.92]);
      y = 790;
      drawDivTableHeader(page, y);
      y -= 18;
    }
    page.drawText(String(s.ticker || '-').slice(0, 28), { x: 42, y, size: 9, font: fontBold, color: BRAND_INK });
    page.drawText(`${s.count || 0}x`, { x: 260, y, size: 9, font, color: BRAND_MUTED });
    page.drawText(`EUR ${fmtBeNum(s.amount)}`, { x: 430, y, size: 9, font: fontBold, color: BRAND_EMERALD });
    y -= 16;
  });

  drawPortfolioVrFooter(page, { font, pageNum });
  const pdfBytes = await pdfDoc.save();
  triggerPdfDownload(pdfBytes, `PortfolioVR-Dividendbelasting-${year}.pdf`);
}

/**
 * Genereert een professioneel PortfolioVR Meerwaardebelasting (2026+ FIFO) Jaarrapport PDF.
 */
export async function downloadCapitalGainsReportPdf(cgSummary) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const year = String(cgSummary?.year || '2026');
  let pageNum = 1;
  let page = pdfDoc.addPage([595.32, 841.92]);
  let y = drawPortfolioVrBrandHeader(page, {
    title: `MEERWAARDEBELASTING (FIFO) JAARRAPPORT — ${year}`,
    subtitle: 'Belgische meerwaardebelasting op financiele activa (10% boven vrijstelling, met 31/12/2025 ijkkoers)',
    font,
    fontBold,
  });

  const cardW = 248;
  const cardH = 54;
  const drawSummaryBox = (x, topY, label, value, hint, highlight = false) => {
    page.drawRectangle({
      x,
      y: topY - cardH,
      width: cardW,
      height: cardH,
      color: highlight ? BRAND_EMERALD_BG : BRAND_SURFACE,
      borderColor: highlight ? BRAND_EMERALD : BRAND_LINE,
      borderWidth: 0.8,
    });
    page.drawText(label, { x: x + 12, y: topY - 15, size: 8, font: fontBold, color: BRAND_MUTED });
    page.drawText(value, { x: x + 12, y: topY - 33, size: 13, font: fontBold, color: highlight ? BRAND_EMERALD : BRAND_INK });
    page.drawText(hint, { x: x + 12, y: topY - 46, size: 7.5, font, color: BRAND_MUTED });
  };

  drawSummaryBox(42, y, 'NETTO GEREALISEERDE MEERWAARDE', `EUR ${fmtBeNum(cgSummary?.netGain)}`, `Winst: +EUR ${fmtBeNum(cgSummary?.totalGains)} | Verlies: -EUR ${fmtBeNum(cgSummary?.totalLosses)}`);
  drawSummaryBox(305, y, 'BESCHIKBARE VRIJSTELLING', `EUR ${fmtBeNum(cgSummary?.availableExemption)}`, `Benut: EUR ${fmtBeNum(cgSummary?.usedExemption)} | Overdracht: +EUR ${fmtBeNum(cgSummary?.yearCarryOver)}`);
  y -= cardH + 10;
  drawSummaryBox(42, y, 'BELASTBARE BASIS (BOVEN VRIJSTELLING)', `EUR ${fmtBeNum(cgSummary?.taxableBase)}`, 'Netto meerwaarde minus vrijstelling');
  drawSummaryBox(305, y, 'TE BETALEN BELASTING (10%)', `EUR ${fmtBeNum(cgSummary?.taxDue)}`, (cgSummary?.taxDue || 0) === 0 ? 'Volledig vrijgesteld in dit jaar' : 'Aan te geven via Tax-on-web', (cgSummary?.taxDue || 0) === 0);

  y -= cardH + 24;
  page.drawText(`Verkooptransacties in ${year} (${cgSummary?.salesCount || 0})`, { x: 42, y, size: 10.5, font: fontBold, color: BRAND_INK });
  y -= 16;

  const drawCgTableHeader = (targetPage, posY) => {
    targetPage.drawText('Datum', { x: 42, y: posY, size: 8, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Asset', { x: 100, y: posY, size: 8, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Broker', { x: 175, y: posY, size: 8, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Stuks', { x: 245, y: posY, size: 8, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Verkoop (EUR)', { x: 300, y: posY, size: 8, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Aankoop (EUR)', { x: 385, y: posY, size: 8, font: fontBold, color: BRAND_MUTED });
    targetPage.drawText('Winst/Verlies', { x: 475, y: posY, size: 8, font: fontBold, color: BRAND_MUTED });
    targetPage.drawLine({ start: { x: 42, y: posY - 5 }, end: { x: 553, y: posY - 5 }, thickness: 0.7, color: BRAND_LINE });
  };

  drawCgTableHeader(page, y);
  y -= 18;

  const sales = cgSummary?.sales || [];
  if (sales.length === 0) {
    page.drawText(`Geen verkooptransacties geregistreerd in ${year}.`, { x: 42, y, size: 9, font, color: BRAND_MUTED });
  } else {
    sales.forEach((s) => {
      if (y < 70) {
        drawPortfolioVrFooter(page, { font, pageNum });
        pageNum += 1;
        page = pdfDoc.addPage([595.32, 841.92]);
        y = 790;
        drawCgTableHeader(page, y);
        y -= 18;
      }
      const dLabel = s.date ? new Date(s.date).toLocaleDateString('nl-BE') : '-';
      const gainVal = Number(s.gainEur || 0);
      const gainColor = gainVal >= 0 ? BRAND_EMERALD : rgb(0.88, 0.11, 0.28);

      page.drawText(dLabel, { x: 42, y, size: 8.5, font, color: BRAND_INK });
      page.drawText(String(s.ticker || '-').slice(0, 12), { x: 100, y, size: 8.5, font: fontBold, color: BRAND_INK });
      page.drawText(String(s.broker || '-').slice(0, 11), { x: 175, y, size: 8.5, font, color: BRAND_MUTED });
      page.drawText(Number(s.qty || 0).toLocaleString('nl-BE', { maximumFractionDigits: 4 }), { x: 245, y, size: 8.5, font, color: BRAND_INK });
      page.drawText(fmtBeNum(s.proceedsEur), { x: 300, y, size: 8.5, font, color: BRAND_INK });
      page.drawText(`${fmtBeNum(s.costEur)}${s.hadBaselineLots ? '*' : ''}`, { x: 385, y, size: 8.5, font, color: BRAND_MUTED });
      page.drawText(`${gainVal >= 0 ? '+' : ''}${fmtBeNum(gainVal)}`, { x: 475, y, size: 8.5, font: fontBold, color: gainColor });
      y -= 15;
    });
    if (sales.some((s) => s.hadBaselineLots) && y > 65) {
      y -= 6;
      page.drawText('* Berekend met officiele ijkkoers 31/12/2025 (historische winst voor 2026 belastingvrij).', {
        x: 42,
        y,
        size: 7.5,
        font,
        color: BRAND_MUTED,
      });
    }
  }

  drawPortfolioVrFooter(page, { font, pageNum });
  const pdfBytes = await pdfDoc.save();
  triggerPdfDownload(pdfBytes, `PortfolioVR-Meerwaardebelasting-${year}.pdf`);
}
