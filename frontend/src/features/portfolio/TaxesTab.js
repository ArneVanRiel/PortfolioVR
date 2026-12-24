import React, { useMemo, useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import http from '../../http-common';
import { useIncognito } from '../../hooks/useIncognito';
import {
    computeDivTaxBreakdown,
    downloadFilledTobPdf,
    downloadDivTaxAppendixPdf,
    downloadDividendTaxReportPdf,
    downloadCapitalGainsReportPdf
} from '../../utils/tobPdfGenerator';
import { isForeignBroker, readCapDeclaredBrokers } from '../../components/ui/CapReminderModal';
import toast from 'react-hot-toast';

// Slimme Belgische TOB-resolver voor ETF's & Crypto (als Stocks.tob_rate nog op SQL-default 0.0035 staat)
const KNOWN_ETF_TOB_ISIN = {
    'IE00B4L5Y983': 0.0012, 'IE00BFY0GT14': 0.0012, 'IE000716YHJ7': 0.0012, 'IE0003XJA0J9': 0.0012,
    'IE00B5BMR087': 0.0012, 'IE00B3XXRP09': 0.0012, 'IE00BFMXXD54': 0.0012, 'IE00BKM4GZ66': 0.0012,
    'IE00B3RBWM25': 0.0012, 'IE00B53SZB19': 0.0012, 'IE00B3WJKG14': 0.0012, 'IE00B3YLTY66': 0.0012,
    'IE00B6R52259': 0.0012, 'IE00B8GKDB10': 0.0012, 'IE00BKX55T58': 0.0012, 'LU1781541179': 0.0012,
    'IE000BI8OT95': 0.0012, 'IE000FJJZA01': 0.0012, 'IE00B4ND3602': 0.0012,
    'IE00BK5BQT80': 0.0132, 'IE00BK5BR626': 0.0132, 'IE00BK5BQV03': 0.0132, 'IE00BK5BR733': 0.0132,
    'IE00BK5BQX27': 0.0132, 'IE00B441G979': 0.0132, 'LU0274208692': 0.0132,
};
const KNOWN_ETF_TOB_TICKER = {
    IWDA: 0.0012, EUNL: 0.0012, SWRD: 0.0012, WEBN: 0.0012, CSPX: 0.0012, SXR8: 0.0012,
    VUSA: 0.0012, VUAA: 0.0012, EMIM: 0.0012, VWRL: 0.0012, VGWL: 0.0012, VGWD: 0.0012,
    VHYL: 0.0012, CNDX: 0.0012, SXRV: 0.0012, QDVE: 0.0012, IMIE: 0.0012, SPYI: 0.0012,
    IUSQ: 0.0012, FWIA: 0.0012, FWRA: 0.0012,
    VWCE: 0.0132, VGWE: 0.0132, VHVE: 0.0132, VFEA: 0.0132, IWDE: 0.0132,
};

const resolveEffectiveTobRate = ({ ticker, isin, assetType, dbRate }) => {
    const typeUpper = String(assetType || '').toUpperCase();
    const cleanIsin = String(isin || '').trim().toUpperCase();
    const baseTicker = String(ticker || '').trim().toUpperCase().split('.')[0];
    const isCrypto = typeUpper.includes('CRYPTO');
    const isEtf = typeUpper.includes('ETF') || typeUpper.includes('FUND');
    const parsedDb = dbRate !== undefined && dbRate !== null && !isNaN(parseFloat(dbRate)) ? parseFloat(dbRate) : null;

    // Als DB expliciet afwijkt van de SQL-default 0.0035, gebruik altijd de expliciete DB-waarde
    if (parsedDb !== null && Math.abs(parsedDb - 0.0035) > 0.00005) {
        return parsedDb;
    }
    if (isCrypto) return 0;
    if (cleanIsin && KNOWN_ETF_TOB_ISIN[cleanIsin] !== undefined) return KNOWN_ETF_TOB_ISIN[cleanIsin];
    if (baseTicker && KNOWN_ETF_TOB_TICKER[baseTicker] !== undefined) return KNOWN_ETF_TOB_TICKER[baseTicker];
    // Europese ETF's (IE/LU ISIN) die nog op SQL-default 0.0035 staan -> standaard 0.12% (tenzij expliciet 1.32% of 0.35% gekozen)
    if (isEtf && (cleanIsin.startsWith('IE') || cleanIsin.startsWith('LU'))) return 0.0012;
    return parsedDb !== null ? parsedDb : 0.0035;
};

const TaxesTab = ({ transactions, rawHoldings, displayCurrency, onUpdate, canExportTaxReports = true }) => {
    const [updating, setUpdating] = useState(false);
    const [expandedMonths, setExpandedMonths] = useState({});
    const [expandedDivYears, setExpandedDivYears] = useState({});
    const [expandedCgYears, setExpandedCgYears] = useState({ '2026': true });
    const [selectedCgYear, setSelectedCgYear] = useState('2026');
    const [hidePaid, setHidePaid] = useState(false);
    const [baselinePrices, setBaselinePrices] = useState({});
    const [showStrategyAdvisor, setShowStrategyAdvisor] = useState(false);
    const [showPaymentGuide, setShowPaymentGuide] = useState(false);
    const [copiedIban, setCopiedIban] = useState(false);
    const [divTaxModalMonth, setDivTaxModalMonth] = useState(null);
    const [downloadingPdf, setDownloadingPdf] = useState(false);
    const [downloadingAppendix, setDownloadingAppendix] = useState(false);

    // Per-broker instelling: houdt deze broker de Belgische TOB automatisch in (true) of moet gebruiker zelf aangeven (false)?
    const uidKey = localStorage.getItem('userID') || 'default';
    const [brokerAutoTobOverrides, setBrokerAutoTobOverrides] = useState(() => {
        try {
            const raw = localStorage.getItem(`broker_auto_tob_overrides_${uidKey}`);
            return raw ? JSON.parse(raw) : {};
        } catch {
            return {};
        }
    });
    const [brokerAutoDivRvOverrides, setBrokerAutoDivRvOverrides] = useState(() => {
        try {
            const raw = localStorage.getItem(`broker_auto_div_rv_overrides_${uidKey}`);
            return raw ? JSON.parse(raw) : {};
        } catch {
            return {};
        }
    });

    const getBrokerAutoDivRv = (brokerName) => {
        const key = String(brokerName || '').trim().toLowerCase();
        if (brokerAutoDivRvOverrides[key] !== undefined) return Boolean(brokerAutoDivRvOverrides[key]);
        return !isForeignBroker(brokerName);
    };

    // Persoonlijke TOB-tarief aanpassingen per ticker (werkt direct lokaal + stuurt peer-verificatie stem naar backend!)
    const [stockTobOverrides, setStockTobOverrides] = useState(() => {
        try {
            const raw = localStorage.getItem(`stock_tob_overrides_${uidKey}`);
            return raw ? JSON.parse(raw) : {};
        } catch {
            return {};
        }
    });
    const [showTobRatesPanel, setShowTobRatesPanel] = useState(false);
    const [showAllAssetsInTobPanel, setShowAllAssetsInTobPanel] = useState(false);
    const [capDeclaredMap, setCapDeclaredMap] = useState(readCapDeclaredBrokers);
    const [declaredDivYears, setDeclaredDivYears] = useState(() => {
        try {
            const raw = localStorage.getItem(`div_declared_years_${uidKey}`);
            return raw ? JSON.parse(raw) : {};
        } catch { return {}; }
    });
    const [declaredCgYears, setDeclaredCgYears] = useState(() => {
        try {
            const raw = localStorage.getItem(`cg_declared_years_${uidKey}`);
            return raw ? JSON.parse(raw) : {};
        } catch { return {}; }
    });

    const toggleDivYearDeclared = (yearStr) => {
        if (isDemo) return;
        const currentlyDone = Boolean(declaredDivYears[yearStr]);
        if (!currentlyDone) {
            const ok = window.confirm(`Bevestig je dat je de dividendaangifte / teruggave (Tax-on-web) voor inkomstenjaar ${yearStr} hebt ingediend?`);
            if (!ok) return;
        }
        const next = { ...declaredDivYears, [yearStr]: !currentlyDone };
        setDeclaredDivYears(next);
        try { localStorage.setItem(`div_declared_years_${uidKey}`, JSON.stringify(next)); } catch {}
        toast.success(next[yearStr] ? `Dividenden ${yearStr} gemarkeerd als aangegeven!` : `Status voor ${yearStr} teruggezet.`);
    };

    const toggleCgYearDeclared = (yearStr) => {
        if (isDemo) return;
        const currentlyDone = Boolean(declaredCgYears[yearStr]);
        if (!currentlyDone) {
            const ok = window.confirm(`Bevestig je dat je de meerwaardebelasting voor inkomstenjaar ${yearStr} hebt aangegeven in Tax-on-web?`);
            if (!ok) return;
        }
        const next = { ...declaredCgYears, [yearStr]: !currentlyDone };
        setDeclaredCgYears(next);
        try { localStorage.setItem(`cg_declared_years_${uidKey}`, JSON.stringify(next)); } catch {}
        toast.success(next[yearStr] ? `Meerwaardebelasting ${yearStr} gemarkeerd als aangegeven!` : `Status voor ${yearStr} teruggezet.`);
    };

    useEffect(() => {
        const onCapUpdate = () => setCapDeclaredMap(readCapDeclaredBrokers());
        const onBrokerTobUpdate = () => {
            try {
                const raw = localStorage.getItem(`broker_auto_tob_overrides_${uidKey}`);
                setBrokerAutoTobOverrides(raw ? JSON.parse(raw) : {});
            } catch {}
        };
        const onBrokerDivRvUpdate = () => {
            try {
                const raw = localStorage.getItem(`broker_auto_div_rv_overrides_${uidKey}`);
                setBrokerAutoDivRvOverrides(raw ? JSON.parse(raw) : {});
            } catch {}
        };
        window.addEventListener('capDeclaredUpdated', onCapUpdate);
        window.addEventListener('brokerAutoTobUpdated', onBrokerTobUpdate);
        window.addEventListener('brokerAutoDivRvUpdated', onBrokerDivRvUpdate);
        return () => {
            window.removeEventListener('capDeclaredUpdated', onCapUpdate);
            window.removeEventListener('brokerAutoTobUpdated', onBrokerTobUpdate);
            window.removeEventListener('brokerAutoDivRvUpdated', onBrokerDivRvUpdate);
        };
    }, [uidKey]);

    const handleChangeStockTobRate = async (asset, newRate) => {
        const tickerKey = String(asset.ticker || '').toUpperCase();
        if (!tickerKey) return;
        setStockTobOverrides(prev => {
            const next = { ...prev, [tickerKey]: newRate };
            try { localStorage.setItem(`stock_tob_overrides_${uidKey}`, JSON.stringify(next)); } catch {}
            return next;
        });
        if (asset.aandeel_id && !isDemo) {
            try {
                const res = await http.post(`/stocks/${asset.aandeel_id}/tob-suggestion`, { rate: newRate });
                toast.success(res.data?.message || `TOB-tarief voor ${tickerKey} aangepast!`);
                if (res.data?.promoted && onUpdate) onUpdate();
            } catch (err) {
                toast.success(`TOB-tarief voor ${tickerKey} aangepast voor jouw overzicht.`);
            }
        }
    };

    const isDefaultManualTobBroker = (brokerName, brokerId) => {
        const b = String(brokerName || '').toLowerCase();
        return (
            b.includes('etoro') ||
            b.includes('trading 212') ||
            b.includes('trading212') ||
            b.includes('ibkr') ||
            b.includes('interactive brokers') ||
            b.includes('freedom24') ||
            b.includes('trade republic') ||
            (!b && Number(brokerId) === 1)
        );
    };

    const getBrokerAutoTob = (brokerName, brokerId) => {
        const key = String(brokerName || (Number(brokerId) === 1 ? 'eToro' : 'Onbekend')).trim().toLowerCase();
        if (brokerAutoTobOverrides[key] !== undefined) {
            return Boolean(brokerAutoTobOverrides[key]);
        }
        return !isDefaultManualTobBroker(brokerName, brokerId);
    };

    const toggleBrokerAutoTob = (brokerName) => {
        const key = String(brokerName || '').trim().toLowerCase();
        if (!key) return;
        setBrokerAutoTobOverrides(prev => {
            const currentAuto = prev[key] !== undefined ? Boolean(prev[key]) : !isDefaultManualTobBroker(brokerName, null);
            const next = { ...prev, [key]: !currentAuto };
            try {
                localStorage.setItem(`broker_auto_tob_overrides_${uidKey}`, JSON.stringify(next));
            } catch {}
            toast.success(
                !currentAuto
                    ? `${brokerName}: gemarkeerd als automatisch ingehouden (uitgesloten van DivTax-aangifte).`
                    : `${brokerName}: gemarkeerd als zelf aan te geven (meegenomen in DivTax-aangifte).`
            );
            return next;
        });
    };

    const handleDownloadDivTaxAppendix = async () => {
        if (!canExportTaxReports) {
            toast.error('Fiscale PDF-rapporten zijn beschikbaar in een uitgebreider abonnement.');
            return;
        }
        if (!divTaxModalMonth) return;
        setDownloadingAppendix(true);
        try {
            await downloadDivTaxAppendixPdf(divTaxModalMonth);
            toast.success(`DivTax Bijlage-PDF voor ${divTaxModalMonth.month} gedownload!`);
        } catch (err) {
            console.error(err);
            toast.error('Kon bijlage-PDF niet genereren.');
        } finally {
            setDownloadingAppendix(false);
        }
    };
    const [taxpayerInfo, setTaxpayerInfo] = useState({
        fullName: '',
        nationalNumber: '',
        addressLine1: '',
        addressLine2: '',
        city: '',
        email: '',
    });

    const copyValue = (val, label) => {
        navigator.clipboard.writeText(String(val));
        toast.success(`${label} gekopieerd!`);
    };

    const handleDownloadTobPdf = async () => {
        if (!canExportTaxReports) {
            toast.error('Fiscale PDF-rapporten zijn beschikbaar in een uitgebreider abonnement.');
            return;
        }
        if (!divTaxModalMonth) return;
        setDownloadingPdf(true);
        try {
            await downloadFilledTobPdf(divTaxModalMonth, taxpayerInfo);
            toast.success(`Ingevulde TOB-PDF (120-TA) voor ${divTaxModalMonth.month} gedownload!`);
        } catch (err) {
            console.error(err);
            toast.error(err.message || 'Kon PDF niet genereren.');
        } finally {
            setDownloadingPdf(false);
        }
    };
    const isRealAdmin = (Number(localStorage.getItem('userID')) === 1 || localStorage.getItem('role') === 'admin') && !localStorage.getItem('admin_preview_role');
    const [activeTaxSubTab, setActiveTaxSubTab] = useState(() => {
        if (isRealAdmin && typeof window !== 'undefined' && window.innerWidth >= 768) return 'all';
        return 'tob';
    });

    const handleCopyTobIban = () => {
        navigator.clipboard.writeText('BE39 6792 0022 9319');
        setCopiedIban(true);
        setTimeout(() => setCopiedIban(false), 2500);
    };
    
    const userRole = localStorage.getItem('role') || 'user';
    const isDemo = userRole === 'demo';

    // Helpertje voor valuta (formeel in EUR voor Belgische fiscus)
    const isIncognito = useIncognito();
    const formatCur = (val, forceEur = false) => {
        if (isIncognito) return '€ ••••••';
        const curr = forceEur ? 'EUR' : displayCurrency;
        return new Intl.NumberFormat(curr === 'EUR' ? 'nl-BE' : 'en-US', { 
            style: 'currency', 
            currency: curr 
        }).format(val || 0);
    };

    // Haal de officiële ijkprijzen van 31 december 2025 op
    useEffect(() => {
        let isMounted = true;
        http.get('/portfolio/baseline-prices-2025')
            .then(res => {
                if (isMounted && res.data) {
                    setBaselinePrices(res.data);
                }
            })
            .catch(err => {
                console.warn('Kon 2025 ijkprijzen niet ophalen:', err.message);
            });
        return () => { isMounted = false; };
    }, []);

    const { taxData, monthlyTob, yearlyDivsArray, capitalGainsData, brokerTobSummary, staleBrokers, assetTobList } = useMemo(() => {
        let manualTob = 0;   // TOB die je zelf nog moet betalen (buitenlandse brokers zonder inhouding)
        let autoTob = 0;     // TOB die de broker al heeft betaald (Belgische brokers / DEGIRO)
        let totalFees = 0;
        const monthlyData = {};
        const yearlyDividends = {};
        const brokerStatsMap = {};

        // 1. Maak een snelle opzoeklijst voor de TOB rate per aandeel (Curvo/Belgische ETF-logica + DB + persoonlijke overrides)
        const tobRates = {};
        const assetMetaMap = {};
        rawHoldings.forEach(h => {
            const tk = String(h.ticker || '').toUpperCase();
            if (!tk) return;
            const resolvedRate = resolveEffectiveTobRate({
                ticker: tk,
                isin: h.isin,
                assetType: h.asset_type,
                dbRate: h.tob_rate,
            });
            tobRates[tk] = stockTobOverrides[tk] !== undefined ? Number(stockTobOverrides[tk]) : resolvedRate;
            const cleanIsin = String(h.isin || '').trim().toUpperCase();
            const baseTk = tk.split('.')[0];
            const parsedDb = h.tob_rate !== undefined && h.tob_rate !== null && !isNaN(parseFloat(h.tob_rate)) ? parseFloat(h.tob_rate) : null;
            const isVerifiedRate =
                stockTobOverrides[tk] !== undefined ||
                (parsedDb !== null && Math.abs(parsedDb - 0.0035) > 0.00005) ||
                (cleanIsin && KNOWN_ETF_TOB_ISIN[cleanIsin] !== undefined) ||
                (baseTk && KNOWN_ETF_TOB_TICKER[baseTk] !== undefined);
            assetMetaMap[tk] = {
                ticker: tk,
                aandeel_id: h.aandeel_id || h.stock_id || null,
                name: h.name || tk,
                isin: h.isin || '',
                asset_type: h.asset_type || 'Stock',
                rate: tobRates[tk],
                isVerifiedRate: Boolean(isVerifiedRate),
            };
        });
        transactions.forEach(t => {
            const tk = String(t.ticker_symbol || '').toUpperCase();
            if (!tk) return;
            const resolvedTxRate = resolveEffectiveTobRate({
                ticker: tk,
                isin: t.isin,
                assetType: t.asset_type,
                dbRate: t.tob_rate,
            });
            if (stockTobOverrides[tk] !== undefined) {
                tobRates[tk] = Number(stockTobOverrides[tk]);
            } else if (tobRates[tk] === undefined) {
                tobRates[tk] = resolvedTxRate;
            }
            if (!assetMetaMap[tk]) {
                const cleanIsin = String(t.isin || '').trim().toUpperCase();
                const baseTk = tk.split('.')[0];
                const parsedDb = t.tob_rate !== undefined && t.tob_rate !== null && !isNaN(parseFloat(t.tob_rate)) ? parseFloat(t.tob_rate) : null;
                const isVerifiedRate =
                    stockTobOverrides[tk] !== undefined ||
                    (parsedDb !== null && Math.abs(parsedDb - 0.0035) > 0.00005) ||
                    (cleanIsin && KNOWN_ETF_TOB_ISIN[cleanIsin] !== undefined) ||
                    (baseTk && KNOWN_ETF_TOB_TICKER[baseTk] !== undefined);
                assetMetaMap[tk] = {
                    ticker: tk,
                    aandeel_id: t.aandeel_id || null,
                    name: t.stock_name || tk,
                    isin: t.isin || '',
                    asset_type: t.asset_type || 'Stock',
                    rate: tobRates[tk],
                    isVerifiedRate: Boolean(isVerifiedRate),
                };
            }
        });

        // 2. Loop door alle transacties voor TOB, Dividenden, Broker-overzicht en Kosten
        transactions.forEach(t => {
            const rawBrokerLabel = String(t.broker_name || t._brokerName || (Number(t.broker_id) === 1 ? 'eToro' : 'Broker')).trim();
            const brokerKey = rawBrokerLabel.toLowerCase();
            const isAutoTob = getBrokerAutoTob(rawBrokerLabel, t.broker_id);
            const isManualTobBroker = !isAutoTob;

            const txTime = new Date(t.purchase_time).getTime();
            if (!brokerStatsMap[brokerKey]) {
                brokerStatsMap[brokerKey] = {
                    name: rawBrokerLabel,
                    autoTob: isAutoTob,
                    tobAmount: 0,
                    txCount: 0,
                    lastTxTime: 0,
                };
            }
            if (!isNaN(txTime) && txTime > brokerStatsMap[brokerKey].lastTxTime) {
                brokerStatsMap[brokerKey].lastTxTime = txTime;
            }
            
            const quantity = parseFloat(t.quantity) || 0;
            const price = parseFloat(t.price) || 0;
            const tTaxes = parseFloat(t.taxes) || 0;
            const tFees = parseFloat(t.fees) || 0;
            
            const isUsd = String(t.currency || '').toUpperCase() === 'USD';
            let exRate = parseFloat(t.exchange_rate);
            
            if (isUsd && (!exRate || exRate === 1 || exRate === 0)) {
                exRate = parseFloat(t.historical_exchange_rate) || 1;
            } else if (!exRate) {
                exRate = 1;
            }

            const valueNative = quantity * price;
            const valueEur = isUsd ? (valueNative / exRate) : valueNative;
            const valueDisplay = displayCurrency === 'EUR' ? valueEur : (isUsd ? valueNative : valueNative * exRate);
            
            const feesDisplay = displayCurrency === 'EUR' ? (isUsd ? tFees / exRate : tFees) : (isUsd ? tFees : tFees * exRate);
            totalFees += feesDisplay;
            
            const txType = String(t.transaction_type || '').trim().toUpperCase();

            // Dividend Logica (splitst tussen brokers die al 30% Belgische RV inhouden vs. buitenlandse brokers)
            if (txType === 'DIVIDEND') {
                const taxesDisplay = displayCurrency === 'EUR' ? (isUsd ? tTaxes / exRate : tTaxes) : (isUsd ? tTaxes : tTaxes * exRate);
                const netDividend = valueDisplay - taxesDisplay;
                const isAutoDivRv = getBrokerAutoDivRv(rawBrokerLabel);
                
                const dateObj = new Date(t.purchase_time);
                const year = dateObj.getFullYear();
                
                if (!yearlyDividends[year]) {
                    yearlyDividends[year] = { total: 0, manualAmount: 0, withheldAmount: 0, stocks: {} };
                }
                yearlyDividends[year].total += netDividend;
                if (isAutoDivRv) {
                    yearlyDividends[year].withheldAmount += netDividend;
                } else {
                    yearlyDividends[year].manualAmount += netDividend;
                }
                
                const ticker = t.ticker_symbol || `ID: ${t.aandeel_id}`;
                if (!yearlyDividends[year].stocks[ticker]) {
                    yearlyDividends[year].stocks[ticker] = { ticker: ticker, amount: 0, count: 0 };
                }
                yearlyDividends[year].stocks[ticker].amount += netDividend;
                yearlyDividends[year].stocks[ticker].count += 1;
            } 
            // TOB Logica (Kopen en Verkopen)
            else if (txType === 'BUY' || txType === 'SELL') {
                const tkUpper = String(t.ticker_symbol || '').toUpperCase();
                const rate = tobRates[tkUpper] !== undefined ? tobRates[tkUpper] : 0.0035;
                const tobCostEur = valueEur * rate;
                const tobCostDisplay = displayCurrency === 'EUR' ? tobCostEur : (tobCostEur * exRate);

                brokerStatsMap[brokerKey].txCount += 1;

                if (isManualTobBroker) {
                    manualTob += tobCostDisplay;
                    brokerStatsMap[brokerKey].tobAmount += tobCostDisplay;

                    const dateObj = new Date(t.purchase_time);
                    const monthKey = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
                    
                    if (!monthlyData[monthKey]) {
                        monthlyData[monthKey] = {
                            month: monthKey,
                            amount: 0,
                            transactionIds: [],
                            allPaid: true,
                            transactions: []
                        };
                    }
                    monthlyData[monthKey].amount += tobCostDisplay;
                    monthlyData[monthKey].transactionIds.push(t.id);
                    monthlyData[monthKey].transactions.push({
                        id: t.id,
                        date: t.purchase_time,
                        broker: rawBrokerLabel,
                        ticker: t.ticker_symbol || `ID: ${t.aandeel_id}`,
                        type: txType,
                        value: valueDisplay,
                        valueEur: valueEur,
                        rate: rate,
                        tobCost: tobCostDisplay,
                        tobCostEur: tobCostEur
                    });
                    if (!t.tob_paid) monthlyData[monthKey].allPaid = false;
                } else {
                    const actualTaxesDisplay = displayCurrency === 'EUR' ? (isUsd ? tTaxes / exRate : tTaxes) : (isUsd ? tTaxes : tTaxes * exRate);
                    const appliedAutoTob = (tTaxes > 0) ? actualTaxesDisplay : tobCostDisplay;
                    autoTob += appliedAutoTob;
                    brokerStatsMap[brokerKey].tobAmount += appliedAutoTob;
                }
            }
        });

        // 3. FIFO Berekening Meerwaardebelasting (Wetgeving 2026 - FOD Financiën)
        // Sortering strikt chronologisch
        const sortedTrans = [...transactions].sort((a, b) => {
            const da = new Date(a.purchase_time).getTime();
            const db = new Date(b.purchase_time).getTime();
            return da === db ? (a.id - b.id) : da - db;
        });

        const queues = {};
        const salesByYear = {};

        sortedTrans.forEach(t => {
            const txType = String(t.transaction_type || '').trim().toUpperCase();
            if (txType !== 'BUY' && txType !== 'SELL') return;

            const aid = t.aandeel_id || t.ticker_symbol;
            if (!queues[aid]) queues[aid] = [];

            const isUsd = String(t.currency || '').toUpperCase() === 'USD';
            let exRate = parseFloat(t.exchange_rate);
            if (isUsd && (!exRate || exRate === 1 || exRate === 0)) {
                exRate = parseFloat(t.historical_exchange_rate) || 1;
            } else if (!exRate) {
                exRate = 1;
            }

            const rawPrice = parseFloat(t.price) || 0;
            const priceEur = isUsd ? (rawPrice / exRate) : rawPrice;
            const tDate = new Date(t.purchase_time);
            const isPre2026 = tDate < new Date('2026-01-01T00:00:00Z');
            const qty = parseFloat(t.quantity) || 0;

            if (txType === 'BUY') {
                let costPerUnitEur = priceEur;
                let usedBaseline = false;

                // Voor aandelen gekocht vóór 2026: ijkpunt is de slotkoers van 31/12/2025 (Fotomoment)
                if (isPre2026) {
                    const baseObj = baselinePrices[aid] || baselinePrices[t.ticker_symbol];
                    const basePrice = t.baseline_price_2025 !== undefined && t.baseline_price_2025 !== null 
                        ? parseFloat(t.baseline_price_2025) 
                        : (baseObj ? parseFloat(baseObj.price) : null);
                    
                    const baseFx = t.baseline_fx_rate_2025 !== undefined && t.baseline_fx_rate_2025 !== null 
                        ? parseFloat(t.baseline_fx_rate_2025) 
                        : (baseObj ? parseFloat(baseObj.fx_rate) : 1.1746);

                    if (basePrice && !isNaN(basePrice)) {
                        const basePriceEur = isUsd ? (basePrice / (baseFx || 1.1746)) : basePrice;
                        // Bescherming historisch verlies: wettelijke aanschaffingswaarde = max(werkelijke aankoop, 31/12/2025)
                        if (basePriceEur > costPerUnitEur) {
                            costPerUnitEur = basePriceEur;
                            usedBaseline = true;
                        }
                    }
                }

                queues[aid].push({
                    qty: qty,
                    costEurPerUnit: costPerUnitEur,
                    buyDate: t.purchase_time,
                    isPre2026,
                    usedBaseline
                });
            } else if (txType === 'SELL') {
                let remainingToSell = qty;
                let totalCostEur = 0;
                let hadBaselineLots = false;

                while (remainingToSell > 0.000001 && queues[aid].length > 0) {
                    const lot = queues[aid][0];
                    if (lot.usedBaseline) hadBaselineLots = true;

                    if (lot.qty <= remainingToSell) {
                        totalCostEur += lot.qty * lot.costEurPerUnit;
                        remainingToSell -= lot.qty;
                        queues[aid].shift();
                    } else {
                        totalCostEur += remainingToSell * lot.costEurPerUnit;
                        lot.qty -= remainingToSell;
                        remainingToSell = 0;
                    }
                }

                // Fallback indien er meer verkocht wordt dan er aankoophistoriek is
                if (remainingToSell > 0.000001) {
                    const baseObj = baselinePrices[aid] || baselinePrices[t.ticker_symbol];
                    const basePrice = t.baseline_price_2025 !== undefined && t.baseline_price_2025 !== null 
                        ? parseFloat(t.baseline_price_2025) 
                        : (baseObj ? parseFloat(baseObj.price) : null);
                    const baseFx = t.baseline_fx_rate_2025 !== undefined && t.baseline_fx_rate_2025 !== null 
                        ? parseFloat(t.baseline_fx_rate_2025) 
                        : (baseObj ? parseFloat(baseObj.fx_rate) : 1.1746);

                    if (basePrice && !isNaN(basePrice)) {
                        const basePriceEur = isUsd ? (basePrice / (baseFx || 1.1746)) : basePrice;
                        totalCostEur += remainingToSell * basePriceEur;
                        hadBaselineLots = true;
                    } else {
                        totalCostEur += remainingToSell * priceEur;
                    }
                }

                const proceedsEur = qty * priceEur;
                const gainEur = proceedsEur - totalCostEur;
                const saleYear = tDate.getFullYear();

                if (saleYear >= 2026) {
                    if (!salesByYear[saleYear]) salesByYear[saleYear] = [];
                    salesByYear[saleYear].push({
                        id: t.id,
                        date: t.purchase_time,
                        ticker: t.ticker_symbol || `ID: ${t.aandeel_id}`,
                        name: t.stock_name || t.ticker_symbol || '',
                        broker: t.broker_name || t._brokerName || (Number(t.broker_id) === 1 ? 'eToro' : 'Broker'),
                        qty: qty,
                        sellPriceEur: priceEur,
                        proceedsEur,
                        costEur: totalCostEur,
                        gainEur,
                        hadBaselineLots
                    });
                }
            }
        });

        // 4. Consolidatie per jaar met toepassing van € 10.000 vrijstelling & € 1.000 meeneemregeling
        const allCgYears = Object.keys(salesByYear).map(Number);
        if (!allCgYears.includes(2026)) allCgYears.push(2026);
        allCgYears.sort((a, b) => a - b);

        let cumulativeCarryOver = 0; // max 5 jaar x € 1.000 = max € 5.000 extra vrijstelling
        const capitalGainsByYear = {};

        allCgYears.forEach(year => {
            const sales = salesByYear[year] || [];
            const totalGains = sales.filter(s => s.gainEur > 0).reduce((acc, s) => acc + s.gainEur, 0);
            const totalLosses = sales.filter(s => s.gainEur < 0).reduce((acc, s) => acc + Math.abs(s.gainEur), 0);
            const netGain = totalGains - totalLosses; // kan negatief zijn

            const baseExemption = 10000;
            const availableExemption = Math.min(15000, baseExemption + cumulativeCarryOver);

            // Belasting is 10% over de positieve netto winst boven de vrijstelling
            const positiveNetGain = Math.max(0, netGain);
            const taxableBase = Math.max(0, positiveNetGain - availableExemption);
            const taxDue = taxableBase * 0.10;

            const usedExemption = Math.min(positiveNetGain, availableExemption);
            const remainingExemption = Math.max(0, availableExemption - positiveNetGain);
            
            // Meeneemregeling: maximaal € 1.000 ongebruikte vrijstelling per jaar overdraagbaar
            const yearCarryOver = Math.min(1000, remainingExemption);

            capitalGainsByYear[year] = {
                year: String(year),
                sales: sales.sort((a, b) => new Date(b.date) - new Date(a.date)),
                salesCount: sales.length,
                totalProceeds: sales.reduce((acc, s) => acc + s.proceedsEur, 0),
                totalGains,
                totalLosses,
                netGain,
                baseExemption,
                carriedOverExemption: cumulativeCarryOver,
                availableExemption,
                usedExemption,
                taxableBase,
                taxDue,
                remainingExemption,
                yearCarryOver
            };

            // Bouw de carry-over op voor het volgende kalenderjaar (plafond van 5 opeenvolgende jaren = max € 5.000)
            cumulativeCarryOver = Math.min(5000, cumulativeCarryOver + yearCarryOver);
        });

        const monthlyTobArray = Object.values(monthlyData).sort((a, b) => b.month.localeCompare(a.month));
        const yearlyDivsArray = Object.entries(yearlyDividends).map(([year, data]) => {
            const manualAmt = data.manualAmount || 0;
            const withheldAmt = data.withheldAmount || 0;
            // Belgische vrijstelling €833: enkel buitenlandse dividenden zonder Belgische RV boven €833 zijn belastbaar aan 30% (Code 1444)
            const code1444Base = Math.max(0, manualAmt - 833);
            const taxDue30 = code1444Base * 0.30;
            // Eventueel terug te vragen Belgische RV via Code 1437 (max 30% van €833 = €249,90)
            const reclaimable1437 = Math.min(249.90, Math.min(833, withheldAmt) * 0.30);
            return { 
                year, 
                amount: data.total,
                manualAmount: manualAmt,
                withheldAmount: withheldAmt,
                code1444Base,
                taxDue30,
                reclaimable1437,
                stocks: Object.values(data.stocks).sort((a,b) => b.amount - a.amount)
            };
        }).sort((a, b) => b.year - a.year);
        
        const brokerTobList = Object.values(brokerStatsMap).sort((a, b) => b.tobAmount - a.tobAmount);
        const nowMs = Date.now();
        const staleList = brokerTobList
            .map(b => ({
                ...b,
                daysAgo: b.lastTxTime > 0 ? Math.floor((nowMs - b.lastTxTime) / (1000 * 60 * 60 * 24)) : null
            }))
            .filter(b => b.daysAgo !== null && b.daysAgo >= 30);

        return { 
            taxData: { manualTob, autoTob, totalFees }, 
            monthlyTob: monthlyTobArray, 
            yearlyDivsArray,
            capitalGainsData: capitalGainsByYear,
            brokerTobSummary: brokerTobList,
            staleBrokers: staleList,
            assetTobList: Object.values(assetMetaMap).sort((a, b) => a.ticker.localeCompare(b.ticker))
        };
    }, [transactions, rawHoldings, displayCurrency, baselinePrices, brokerAutoTobOverrides, brokerAutoDivRvOverrides, stockTobOverrides]);

    const toggleTobPaid = async (monthGroup) => {
        if (isDemo) return;

        const expectedAmount = monthGroup.amount.toFixed(2);
        const userInput = window.prompt(`Weet je zeker dat je de status wilt wijzigen?\nBevestig door het exacte TOB bedrag in te typen (${expectedAmount}):`);
        
        if (userInput !== expectedAmount && userInput !== expectedAmount.replace('.', ',')) {
            alert("Incorrect bedrag ingevoerd. Actie geannuleerd.");
            return;
        }

        setUpdating(true);
        try {
            await http.post('/portfolio/transactions/mark-tob-paid', {
                transactionIds: monthGroup.transactionIds,
                isPaid: !monthGroup.allPaid
            });
            if (onUpdate) onUpdate();
        } catch (err) {
            console.error("Fout bij opslaan TOB status", err);
            alert("Er is een fout opgetreden bij het updaten.");
        } finally {
            setUpdating(false);
        }
    };

    const toggleMonth = (month) => {
        setExpandedMonths(prev => ({
            ...prev,
            [month]: !prev[month]
        }));
    };
    
    const toggleDivYear = (year) => {
        setExpandedDivYears(prev => ({ ...prev, [year]: !prev[year] }));
    };

    const toggleCgYear = (year) => {
        setExpandedCgYears(prev => ({ ...prev, [year]: !prev[year] }));
    };

    const currentYear = new Date().getFullYear().toString();
    const currentYearDivs = yearlyDivsArray.find(d => d.year === currentYear)?.amount || 0;
    
    // Meerwaardebelasting data voor het actieve/huidige jaar
    const activeCgYear = selectedCgYear || (capitalGainsData[currentYear] ? currentYear : '2026');
    const cgSummary = capitalGainsData[activeCgYear] || {
        year: activeCgYear,
        sales: [],
        salesCount: 0,
        totalGains: 0,
        totalLosses: 0,
        netGain: 0,
        baseExemption: 10000,
        carriedOverExemption: 0,
        availableExemption: 10000,
        usedExemption: 0,
        taxableBase: 0,
        taxDue: 0,
        remainingExemption: 10000,
        yearCarryOver: 1000
    };

    const exemptionPercent = Math.min(Math.max(0, (cgSummary.usedExemption / (cgSummary.availableExemption || 10000)) * 100), 100);

    // Bereken wettelijke TOB-deadline (laatste dag van 2e maand na transactiemaand) & 30-dagen CSV herinnering
    const getTobDeadlineDate = (monthKey) => {
        if (!monthKey || !monthKey.includes('-')) return null;
        const [yStr, mStr] = monthKey.split('-');
        const y = Number(yStr);
        const m = Number(mStr); // 1..12
        return new Date(y, m + 2, 0, 23, 59, 59);
    };

    const getTobDeadlineLabel = (monthKey) => {
        const deadlineDate = getTobDeadlineDate(monthKey);
        if (!deadlineDate) return '';
        return deadlineDate.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    const nowDate = new Date();
    const enrichedMonthlyTob = monthlyTob.map(m => {
        const deadlineDate = getTobDeadlineDate(m.month);
        const isOverdue = !m.allPaid && m.amount > 0 && deadlineDate && deadlineDate < nowDate;
        const isDueSoon = !m.allPaid && m.amount > 0 && !isOverdue && deadlineDate && (deadlineDate.getTime() - nowDate.getTime()) <= (21 * 24 * 60 * 60 * 1000);
        return { ...m, deadlineDate, isOverdue, isDueSoon };
    });

    const unpaidTobMonths = enrichedMonthlyTob.filter(m => !m.allPaid && m.amount > 0);
    const currentUnpaidTobMonths = unpaidTobMonths.filter(m => !m.isOverdue);
    const overdueTobMonths = unpaidTobMonths.filter(m => m.isOverdue);
    const totalCurrentUnpaidTob = currentUnpaidTobMonths.reduce((sum, m) => sum + m.amount, 0);
    const totalOverdueTob = overdueTobMonths.reduce((sum, m) => sum + m.amount, 0);
    const nextActionMonth = currentUnpaidTobMonths.length > 0
        ? currentUnpaidTobMonths[currentUnpaidTobMonths.length - 1]
        : (overdueTobMonths.length > 0 ? overdueTobMonths[0] : null);

    const foreignBrokersForCap = brokerTobSummary.filter(b => isForeignBroker(b.name));
    const undeclaredCapBrokers = foreignBrokersForCap.filter(b => !capDeclaredMap[String(b.name || '').trim().toLowerCase()]);

    const handleMarkAllOverduePaid = async () => {
        if (isDemo || overdueTobMonths.length === 0) return;
        const count = overdueTobMonths.length;
        const confirmed = window.confirm(
            `Wil je alle ${count} vervallen/historische maanden (deadline voorbij, totaal ${formatCur(totalOverdueTob, true)}) in één keer markeren als al betaald/afgesloten?\n\nZo houd je enkel je actuele openstaande TOB over.`
        );
        if (!confirmed) return;

        const allIds = overdueTobMonths.flatMap(m => m.transactionIds || []);
        if (allIds.length === 0) return;
        setUpdating(true);
        try {
            await http.post('/portfolio/transactions/mark-tob-paid', {
                transactionIds: allIds,
                isPaid: true
            });
            toast.success(`${count} historische maanden gemarkeerd als betaald!`);
            if (onUpdate) onUpdate();
        } catch (err) {
            console.error('Fout bij bulk-markeren TOB:', err);
            toast.error('Kon historische maanden niet bijwerken.');
        } finally {
            setUpdating(false);
        }
    };

    // Broadcast meldingsstatus naar het Fiscus & TOB tabblad (voor het oranje bolletje op desktop & GSM)
    useEffect(() => {
        const hasAlert = currentUnpaidTobMonths.length > 0 || undeclaredCapBrokers.length > 0 || (staleBrokers && staleBrokers.length > 0);
        try {
            localStorage.setItem('fiscus_has_alert', String(hasAlert));
            window.dispatchEvent(new CustomEvent('fiscusAlertStateChanged', { detail: hasAlert }));
        } catch {}
    }, [currentUnpaidTobMonths.length, undeclaredCapBrokers.length, staleBrokers]);

    return (
        <div className="space-y-5 animate-fade-in">
            {/* 1. EMERALD SUB-TABS HELEMAAL BOVENAAN (1 scherm = 1 doel) */}
            <div className={`bg-white p-1.5 rounded-2xl border border-slate-200/80 shadow-2xs grid gap-1 ${isRealAdmin ? 'grid-cols-4' : 'grid-cols-3'}`}>
                {[
                    { id: 'tob', label: 'TOB', icon: 'ph-receipt', badge: unpaidTobMonths.length > 0 ? unpaidTobMonths.length : null },
                    { id: 'dividends', label: 'Dividenden', icon: 'ph-money' },
                    { id: 'capital_gains', label: 'Meerwaarde', icon: 'ph-scales' },
                    ...(isRealAdmin ? [{ id: 'all', label: 'Alles', icon: 'ph-squares-four' }] : [])
                ].map(tab => {
                    const isAct = activeTaxSubTab === tab.id;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTaxSubTab(tab.id)}
                            className={`py-2 px-2.5 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-1.5 ${
                                isAct
                                    ? 'bg-emerald-600 text-white shadow-xs'
                                    : 'text-slate-600 hover:bg-slate-100'
                            }`}
                        >
                            <i className={`ph-fill ${tab.icon} text-sm hidden sm:inline`}></i>
                            <span className="truncate">{tab.label}</span>
                            {tab.badge && (
                                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold tabular-nums ${
                                    isAct ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                                }`}>
                                    {tab.badge}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            {/* 2. ÉÉN RUSTIGE HERO-ACTIEKAART OP DE TOB-TAB */}
            {(activeTaxSubTab === 'tob' || activeTaxSubTab === 'all') && (
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
                    <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                                <span className={`text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                                    currentUnpaidTobMonths.length > 0
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}>
                                    {currentUnpaidTobMonths.length > 0
                                        ? `${currentUnpaidTobMonths.length} actuele ${currentUnpaidTobMonths.length === 1 ? 'maand' : 'maanden'} open`
                                        : '✓ Actuele TOB in orde'}
                                </span>
                                {currentUnpaidTobMonths.length > 0 && nextActionMonth && (
                                    <span className="text-xs text-slate-500">
                                        Deadline {nextActionMonth.month}: <strong className="text-slate-800">{getTobDeadlineLabel(nextActionMonth.month)}</strong>
                                    </span>
                                )}
                            </div>
                            <div className="text-2xl sm:text-3xl font-extrabold tracking-tight tabular-nums text-slate-900 privacy-blur pt-0.5">
                                {formatCur(totalCurrentUnpaidTob, true)}
                            </div>
                            <p className="text-xs text-slate-500">
                                {currentUnpaidTobMonths.length > 0
                                    ? 'Actueel openstaande Belgische beurstaks (TOB) om zelf aan te geven via DivTax.'
                                    : 'Geen openstaande actuele TOB-aangiftes waarvan de deadline nog loopt.'}
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {nextActionMonth ? (
                                <button
                                    type="button"
                                    onClick={() => setDivTaxModalMonth(nextActionMonth)}
                                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                                >
                                    DivTax Invulhulp &amp; PDF →
                                </button>
                            ) : enrichedMonthlyTob.length > 0 ? (
                                <button
                                    type="button"
                                    onClick={() => setDivTaxModalMonth(enrichedMonthlyTob[0])}
                                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                                >
                                    Laatste PDF bekijken
                                </button>
                            ) : null}
                            <a
                                href="https://divtax.minfin.fgov.be/mainPageManualDeclaration/taxpayer"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-3.5 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold rounded-xl transition-all"
                            >
                                Open DivTax ↗
                            </a>
                        </div>
                    </div>

                    {/* Vervallen / Historische maanden balk (met 1-klik historisch afsluiten) */}
                    {overdueTobMonths.length > 0 && (
                        <div className="px-5 sm:px-6 py-3 bg-rose-50/70 border-t border-rose-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                            <div className="flex items-start gap-2 text-rose-900">
                                <i className="ph-fill ph-clock-countdown text-rose-600 text-base shrink-0 mt-0.5"></i>
                                <span>
                                    <strong>{overdueTobMonths.length} {overdueTobMonths.length === 1 ? 'maand is' : 'maanden zijn'} vervallen</strong> (wettelijke deadline voorbij, totaal <strong className="tabular-nums privacy-blur">{formatCur(totalOverdueTob, true)}</strong>). Heb je oude maanden al eerder aangegeven of wil je met een schone lei starten?
                                </span>
                            </div>
                            {!isDemo && (
                                <button
                                    type="button"
                                    disabled={updating}
                                    onClick={handleMarkAllOverduePaid}
                                    className="px-3 py-1.5 bg-white hover:bg-rose-100 text-rose-800 border border-rose-200 font-bold rounded-xl text-[11px] shrink-0 transition-colors disabled:opacity-50"
                                >
                                    {updating ? 'Bezig...' : `✓ Markeer ${overdueTobMonths.length} vervallen als betaald`}
                                </button>
                            )}
                        </div>
                    )}

                    {/* Subtiele inline voetbalk in de Hero-kaart: Gids popup + Broker/CAP instellingen + 30-dagen CSV-check */}
                    <div className="px-5 sm:px-6 py-3 bg-[#F7F8FA] border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-3">
                            <button
                                type="button"
                                onClick={() => window.dispatchEvent(new Event('openTaxGuideModal'))}
                                className="inline-flex items-center gap-1.5 font-bold text-emerald-700 hover:text-emerald-800 transition-colors text-left"
                            >
                                <i className="ph-fill ph-question text-base"></i>
                                <span>Hoe &amp; waar aangeven?</span>
                            </button>
                            <span className="text-slate-300 hidden sm:inline">•</span>
                            <Link
                                to="/profile?tab=portfolio_settings"
                                className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-emerald-700 transition-colors"
                            >
                                <i className="ph-bold ph-sliders-horizontal text-sm"></i>
                                <span>Broker TOB &amp; CAP instellen</span>
                                {undeclaredCapBrokers.length > 0 && (
                                    <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800">
                                        {undeclaredCapBrokers.length} CAP
                                    </span>
                                )}
                            </Link>
                        </div>

                        {staleBrokers.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[11px] font-semibold text-amber-800 flex items-center gap-1">
                                    <i className="ph-fill ph-calendar-check text-amber-600"></i>
                                    CSV-check:
                                </span>
                                {staleBrokers.map(sb => (
                                    <span key={sb.name} className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-900">
                                        {sb.name} ({sb.daysAgo}d)
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Top Kaarten: Fiscale Samenvatting (enkel bij 'Alles' op volledig scherm, of compact per sub-tab) */}
            {activeTaxSubTab === 'all' && (
            <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-6">
                    <div>
                        <h3 className="text-xl font-bold text-gray-900">Fiscaal Dashboard & Belastingoverzicht</h3>
                        <p className="text-sm text-gray-500">Automatische berekening van de Beurstaks (TOB), Dividendvrijstelling én de nieuwe Belgische Meerwaardebelasting (2026+).</p>
                    </div>
                    <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 self-start md:self-auto">
                        <i className="ph-fill ph-check-circle mr-1.5 text-sm"></i> FOD Financiën 2026 Compliant
                    </span>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                    {/* 1. Meerwaardebelasting Card */}
                    <div className="bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-200 rounded-lg p-5 flex flex-col justify-between shadow-xs">
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <div className="flex items-center gap-2">
                                    <i className="ph-fill ph-scales text-emerald-600 text-2xl"></i>
                                    <h4 className="font-semibold text-emerald-900">Meerwaardebelasting</h4>
                                </div>
                                <span className="text-xs font-bold uppercase tracking-wide bg-emerald-200 text-emerald-800 px-2 py-0.5 rounded">
                                    {activeCgYear}
                                </span>
                            </div>
                            
                            <div className="text-3xl font-extrabold text-emerald-950 my-2 privacy-blur">
                                {formatCur(cgSummary.taxDue, true)}
                            </div>
                            
                            <div className="flex items-center gap-1.5 mb-2">
                                {cgSummary.taxDue === 0 ? (
                                    <span className="inline-flex items-center text-xs font-semibold text-emerald-700">
                                        <i className="ph-bold ph-check text-xs mr-1 text-emerald-600"></i> Volledig Vrijgesteld (€ 0)
                                    </span>
                                ) : (
                                    <span className="inline-flex items-center text-xs font-semibold text-red-600">
                                        <i className="ph-bold ph-warning text-xs mr-1"></i> 10% heffing boven grens
                                    </span>
                                )}
                            </div>

                            {/* Progress bar van de vrijstelling */}
                            <div className="w-full bg-emerald-200 bg-opacity-70 rounded-full h-2 mt-2 mb-1">
                                <div 
                                    className={`h-2 rounded-full transition-all duration-500 ${cgSummary.taxDue > 0 ? 'bg-red-500' : 'bg-emerald-600'}`} 
                                    style={{ width: `${exemptionPercent}%` }}
                                ></div>
                            </div>
                            
                            <div className="flex justify-between text-[11px] text-emerald-800 font-medium mt-1">
                                <span>Benut: {formatCur(cgSummary.usedExemption, true)}</span>
                                <span>Vrijstelling: {formatCur(cgSummary.availableExemption, true)}</span>
                            </div>
                        </div>

                        <div className="mt-3 pt-3 border-t border-emerald-200 text-[11px] text-emerald-900 space-y-1">
                            <div className="flex justify-between">
                                <span className="text-emerald-700">Resterende belastingvrije som:</span>
                                <strong className="privacy-blur">{formatCur(cgSummary.remainingExemption, true)}</strong>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-emerald-700">Overdraagbaar naar {Number(activeCgYear) + 1}:</span>
                                <strong className="text-emerald-800 privacy-blur">+{formatCur(cgSummary.yearCarryOver, true)}</strong>
                            </div>
                        </div>
                    </div>

                    {/* 2. Zelf aan te geven TOB */}
                    <div className="bg-orange-50 border border-orange-200 rounded-lg p-5 flex flex-col justify-between shadow-xs">
                        <div>
                            <div className="flex items-center gap-3 mb-2">
                                <i className="ph-fill ph-warning-circle text-orange-500 text-2xl"></i>
                                <h4 className="font-semibold text-orange-800">TOB Zelf Aangeven</h4>
                            </div>
                            <div className="text-3xl font-extrabold text-orange-900 my-2 privacy-blur">{formatCur(taxData.manualTob)}</div>
                            <p className="text-xs text-orange-700 leading-relaxed">
                                Berekend over al je transacties op <strong>eToro</strong>. Dit bedrag moet je periodiek zelf aangeven en storten aan de FOD Financiën.
                            </p>
                        </div>
                        <div className="mt-3 pt-3 border-t border-orange-200 text-[11px] text-orange-800 font-medium">
                            Aangifteplicht binnen 2 maanden na transactie
                        </div>
                    </div>

                    {/* 3. Automatisch verwerkte TOB */}
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-5 flex flex-col justify-between shadow-xs">
                        <div>
                            <div className="flex items-center gap-3 mb-2">
                                <i className="ph-fill ph-check-circle text-gray-500 text-2xl"></i>
                                <h4 className="font-semibold text-gray-700">Automatische TOB</h4>
                            </div>
                            <div className="text-3xl font-extrabold text-gray-900 my-2 privacy-blur">{formatCur(taxData.autoTob)}</div>
                            <p className="text-xs text-gray-500 leading-relaxed">
                                Berekend over transacties bij Belgische brokers en <strong>DeGiro</strong>. Reeds ingehouden en doorgestort door de broker.
                            </p>
                        </div>
                        <div className="mt-3 pt-3 border-t border-gray-200 text-[11px] text-gray-500 font-medium">
                            Geen actie vereist voor belastingaangifte
                        </div>
                    </div>

                    {/* 4. Belastingvrije Som Dividenden */}
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-5 flex flex-col justify-between shadow-xs">
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <div className="flex items-center gap-2">
                                    <i className="ph-fill ph-piggy-bank text-blue-500 text-2xl"></i>
                                    <h4 className="font-semibold text-blue-800">Dividenden {currentYear}</h4>
                                </div>
                                <span className="text-xs font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded">Limiet €833</span>
                            </div>
                            <div className="text-3xl font-extrabold text-blue-900 my-2 privacy-blur">{formatCur(currentYearDivs)}</div>
                            
                            {/* Progress Bar Dividenden */}
                            <div className="w-full bg-blue-200 rounded-full h-2 mt-2 mb-1">
                                <div className={`h-2 rounded-full ${currentYearDivs > 833 ? 'bg-red-500' : 'bg-blue-600'}`} style={{ width: `${Math.min((currentYearDivs / 833) * 100, 100)}%` }}></div>
                            </div>
                            <div className="flex justify-between text-[11px] text-blue-800 font-medium">
                                <span>{((currentYearDivs / 833) * 100).toFixed(0)}% benut</span>
                                <span>{currentYearDivs <= 833 ? 'Vrijgesteld' : `Aangeven: ${formatCur(currentYearDivs - 833)}`}</span>
                            </div>
                        </div>

                        <div className="mt-3 pt-3 border-t border-blue-200 text-[11px] text-blue-700">
                            {currentYearDivs <= 833 ? 'Geen aangifte nodig in Vak VII' : 'Code 1444 in personenbelasting'}
                        </div>
                    </div>
                </div>
            </div>
            )}

            {/* SECTIE: MEERWAARDEBELASTING DETAIL & VERKOPEN */}
            {(activeTaxSubTab === 'capital_gains' || activeTaxSubTab === 'all') && (
            <div className="bg-white p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5 pb-4 border-b border-slate-100">
                    <div>
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <span className="p-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <i className="ph-bold ph-scales text-lg"></i>
                            </span>
                            <h3 className="text-lg sm:text-xl font-extrabold text-slate-900">Meerwaardebelasting ({activeCgYear})</h3>
                            {declaredCgYears[activeCgYear] ? (
                                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    ✓ Aangegeven
                                </span>
                            ) : cgSummary.taxDue > 0 ? (
                                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">
                                    ⚠ Aan te geven in Tax-on-web
                                </span>
                            ) : (
                                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    ✓ Vrijgesteld (€0)
                                </span>
                            )}
                        </div>
                        <p className="text-xs text-slate-500">
                            {cgSummary.taxDue > 0
                                ? `Geef de belastbare meerwaarde (${formatCur(cgSummary.taxableBase, true)}) 1× per jaar aan via Tax-on-web (10% tarief).`
                                : `Je zit onder de €10.000 vrijstelling in ${activeCgYear} — geen belasting te betalen. Historische posities zijn beschermd via 31/12/2025.`}
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
                        {/* Jaarknoppen */}
                        <div className="flex items-center gap-1 bg-[#F7F8FA] p-1 rounded-xl border border-slate-200">
                            {Object.keys(capitalGainsData).sort().map(yr => (
                                <button
                                    key={yr}
                                    onClick={() => setSelectedCgYear(yr)}
                                    className={`px-3 py-1.5 text-xs font-extrabold rounded-lg transition-all ${
                                        activeCgYear === yr 
                                            ? 'bg-emerald-600 text-white shadow-2xs' 
                                            : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    {yr}
                                </button>
                            ))}
                        </div>
                        {!isDemo && (
                            <button
                                type="button"
                                onClick={() => toggleCgYearDeclared(activeCgYear)}
                                className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                                    declaredCgYears[activeCgYear]
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                }`}
                            >
                                {declaredCgYears[activeCgYear] ? '✓ Aangegeven' : 'Markeer aangegeven'}
                            </button>
                        )}
                        {canExportTaxReports && (
                        <button
                            type="button"
                            onClick={() => {
                                downloadCapitalGainsReportPdf(cgSummary)
                                    .then(() => toast.success(`Meerwaardebelasting PDF-rapport (${activeCgYear}) gedownload!`))
                                    .catch(() => toast.error('Kon PDF-rapport niet genereren.'));
                            }}
                            className="px-3.5 py-2 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5"
                            title="Download professioneel PortfolioVR PDF-rapport voor Tax-on-web of boekhouder"
                        >
                            <i className="ph-bold ph-file-pdf text-sm text-emerald-600"></i>
                            <span>PDF Rapport</span>
                        </button>
                        )}
                        <a
                            href="https://www.minfin.fgov.be/myminfin-web/"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                        >
                            Tax-on-web ↗
                        </a>
                    </div>
                </div>

                {/* Dashboard Metrics voor het Geselecteerde Jaar */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                    <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Gerealiseerde Meerwaarden</span>
                        <div className="text-xl font-bold text-emerald-600 mt-1 privacy-blur">
                            +{formatCur(cgSummary.totalGains, true)}
                        </div>
                        <span className="text-[11px] text-gray-400">Bruto winst op verkopen in {activeCgYear}</span>
                    </div>

                    <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Minderwaarden (Verliezen)</span>
                        <div className="text-xl font-bold text-red-500 mt-1 privacy-blur">
                            -{formatCur(cgSummary.totalLosses, true)}
                        </div>
                        <span className="text-[11px] text-gray-400">Verrekend in mindering van de winst</span>
                    </div>

                    <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Netto Gerealiseerd</span>
                        <div className={`text-xl font-bold mt-1 privacy-blur ${cgSummary.netGain >= 0 ? 'text-gray-900' : 'text-red-600'}`}>
                            {formatCur(cgSummary.netGain, true)}
                        </div>
                        <span className="text-[11px] text-gray-400">Winst minus verlies in {activeCgYear}</span>
                    </div>

                    <div className={`rounded-lg p-4 border ${cgSummary.taxDue > 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'}`}>
                        <span className="text-xs font-semibold uppercase tracking-wide text-gray-600">Te Betalen Belasting</span>
                        <div className={`text-xl font-extrabold mt-1 privacy-blur ${cgSummary.taxDue > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                            {formatCur(cgSummary.taxDue, true)}
                        </div>
                        <span className="text-[11px] text-gray-500">
                            {cgSummary.taxDue > 0 ? `10% op ${formatCur(cgSummary.taxableBase, true)}` : '€ 0 verschuldigd (vrijgesteld)'}
                        </span>
                    </div>
                </div>

                {/* Vrijstellingsstatus & Carry-over breakdown banner */}
                <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 border border-emerald-200 rounded-xl p-5 mb-6">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="space-y-1">
                            <h4 className="font-bold text-emerald-950 flex items-center gap-2 text-sm">
                                <i className="ph-fill ph-shield-check text-emerald-600 text-lg"></i>
                                Vrijstellingskorf {activeCgYear}: {formatCur(cgSummary.availableExemption, true)}
                                {cgSummary.carriedOverExemption > 0 && (
                                    <span className="text-xs font-normal text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                                        inclusief +{formatCur(cgSummary.carriedOverExemption, true)} overdracht
                                    </span>
                                )}
                            </h4>
                            <p className="text-xs text-emerald-800 leading-relaxed">
                                Je hebt dit jaar <strong>{formatCur(cgSummary.usedExemption, true)}</strong> van je vrijstelling opgebruikt. 
                                Je kan in {activeCgYear} nog <strong className="text-emerald-900 bg-emerald-100/70 px-1 py-0.5 rounded">{formatCur(cgSummary.remainingExemption, true)}</strong> aan zuivere nettowinst realiseren vóór je 10% belasting betaalt.
                            </p>
                        </div>

                        <div className="bg-white/80 backdrop-blur rounded-lg p-3 border border-emerald-200/60 shadow-2xs min-w-[220px]">
                            <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide block mb-1">
                                Meeneemregeling naar {Number(activeCgYear) + 1}
                            </span>
                            <div className="flex items-baseline justify-between">
                                <span className="text-lg font-extrabold text-emerald-900 privacy-blur">
                                    +{formatCur(cgSummary.yearCarryOver, true)}
                                </span>
                                <span className="text-[11px] font-medium text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                                    Max € 1.000/jr
                                </span>
                            </div>
                            <span className="text-[10px] text-gray-500 block mt-1">
                                Overdracht blijft 5 jaar geldig (max. € 15.000 totaal plafond)
                            </span>
                        </div>
                    </div>
                </div>

                {/* Tabel met alle verkopen in het actieve jaar */}
                <div className="mb-6">
                    <div className="flex justify-between items-center mb-3">
                        <h4 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                            <span>Verkooptransacties in {activeCgYear}</span>
                            <span className="text-xs font-medium text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                                {cgSummary.salesCount} {cgSummary.salesCount === 1 ? 'verkoop' : 'verkopen'}
                            </span>
                        </h4>
                    </div>

                    {cgSummary.salesCount > 0 ? (
                        <div className="overflow-x-auto border border-gray-200 rounded-lg">
                            <table className="min-w-full divide-y divide-gray-200 text-xs">
                                <thead className="bg-gray-50">
                                    <tr>
                                        <th className="px-4 py-2.5 text-left font-semibold text-gray-600">Datum</th>
                                        <th className="px-4 py-2.5 text-left font-semibold text-gray-600">Asset</th>
                                        <th className="px-4 py-2.5 text-left font-semibold text-gray-600">Broker</th>
                                        <th className="px-4 py-2.5 text-right font-semibold text-gray-600">Stuks</th>
                                        <th className="px-4 py-2.5 text-right font-semibold text-gray-600">Verkoopwaarde (EUR)</th>
                                        <th className="px-4 py-2.5 text-right font-semibold text-gray-600">Fiscale Aankoopwaarde</th>
                                        <th className="px-4 py-2.5 text-right font-semibold text-gray-600">Gerealiseerde Winst / Verlies</th>
                                        <th className="px-4 py-2.5 text-center font-semibold text-gray-600">Status</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 bg-white">
                                    {cgSummary.sales.map((s, idx) => (
                                        <tr key={s.id || idx} className="hover:bg-gray-50 transition-colors">
                                            <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">
                                                {new Date(s.date).toLocaleDateString('nl-BE')}
                                            </td>
                                            <td className="px-4 py-2.5 font-bold text-gray-900">
                                                {s.ticker}
                                                {s.name && s.name !== s.ticker && (
                                                    <span className="block text-[10px] font-normal text-gray-400 truncate max-w-[150px]">{s.name}</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-2.5 text-gray-600">{s.broker}</td>
                                            <td className="px-4 py-2.5 text-right font-medium text-gray-700">{s.qty.toLocaleString('nl-BE', { maximumFractionDigits: 5 })}</td>
                                            <td className="px-4 py-2.5 text-right font-medium text-gray-900 privacy-blur">{formatCur(s.proceedsEur, true)}</td>
                                            <td className="px-4 py-2.5 text-right text-gray-600 privacy-blur">
                                                {formatCur(s.costEur, true)}
                                                {s.hadBaselineLots && (
                                                    <span className="block text-[9px] text-emerald-600 font-semibold" title="Berekend met 31/12/2025 ijkkoers (historische winst belastingvrij)">
                                                        ✓ 31/12/2025 ijk
                                                    </span>
                                                )}
                                            </td>
                                            <td className={`px-4 py-2.5 text-right font-bold privacy-blur ${s.gainEur >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                                                {s.gainEur >= 0 ? `+${formatCur(s.gainEur, true)}` : formatCur(s.gainEur, true)}
                                            </td>
                                            <td className="px-4 py-2.5 text-center whitespace-nowrap">
                                                {cgSummary.taxDue === 0 ? (
                                                    <span className="inline-block px-2 py-0.5 text-[10px] font-bold text-emerald-700 bg-emerald-100 rounded-full">
                                                        Vrijgesteld
                                                    </span>
                                                ) : (
                                                    <span className="inline-block px-2 py-0.5 text-[10px] font-bold text-amber-800 bg-amber-100 rounded-full">
                                                        Binnen mandje
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <div className="p-6 bg-gray-50 rounded-lg border border-dashed border-gray-300 text-center">
                            <i className="ph-fill ph-scales text-gray-400 text-3xl mb-1"></i>
                            <p className="text-sm font-medium text-gray-700">Geen verkopen geregistreerd in {activeCgYear}</p>
                            <p className="text-xs text-gray-400 mt-1">Zodra je effecten verkoopt in {activeCgYear}, berekent de app hier automatisch je meerwaarde en de fiscale impact.</p>
                        </div>
                    )}
                </div>

                {/* ADVIEZ- EN OPTIMALISATIEKADER: "Verkopen 31 dec & Terugkopen 1 jan?" */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-5">
                    <button 
                        onClick={() => setShowStrategyAdvisor(prev => !prev)}
                        className="w-full flex items-center justify-between text-left font-bold text-slate-900 group"
                    >
                        <div className="flex items-center gap-2">
                            <span className="p-1.5 rounded-lg bg-indigo-100 text-indigo-700">
                                <i className="ph-fill ph-lightbulb text-lg"></i>
                            </span>
                            <div>
                                <span className="text-sm text-slate-900 group-hover:text-indigo-600 transition-colors">
                                    Fiscaal Advies & Strategie: Verkopen op 31 december en terugkopen op 1 januari?
                                </span>
                                <span className="block text-xs font-normal text-slate-500 mt-0.5">
                                    Analyse van Tax Gain Harvesting, transactiekosten (TOB) en de Belgische algemene antimisbruikbepaling.
                                </span>
                            </div>
                        </div>
                        <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 px-2.5 py-1 rounded border border-indigo-200">
                            {showStrategyAdvisor ? 'Inklappen ▲' : 'Lees Analyse ▼'}
                        </span>
                    </button>

                    {showStrategyAdvisor && (
                        <div className="mt-4 pt-4 border-t border-slate-200 space-y-4 text-xs text-slate-700 leading-relaxed">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="bg-white p-4 rounded-lg border border-slate-200 space-y-2">
                                    <h5 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                                        <i className="ph-bold ph-trend-up text-emerald-600"></i>
                                        1. De Rekensom (Waarom het idee slim klinkt)
                                    </h5>
                                    <p>
                                        In theorie heet dit <em>Tax Gain Harvesting</em>: door elk jaar winst te verzilveren tot aan de vrijstellingsgrens van <strong>€ 10.000</strong>, "klik" je die winst belastingvrij vast (€ 0 belasting).
                                    </p>
                                    <p>
                                        Bij het terugkopen stijgt je fiscale instapprijs (cost basis). Als je die activa jaren later definitief verkoopt, bespaar je potentieel <strong>10% meerwaardebelasting</strong> over die € 10.000 (€ 1.000 pure fiscale besparing).
                                    </p>
                                    <div className="bg-emerald-50 text-emerald-900 p-2.5 rounded border border-emerald-100">
                                        <strong>Kosten vs Opbrengst:</strong> Op een positie van bijv. € 20.000 met € 10.000 winst betaal je bij heraankoop 2x beurstaks (bijv. 0,12% voor tracker = € 48, of 0,35% voor aandeel = € 140) + makelaarsloon. De potentiële winst van € 1.000 overtreft die € 50 - € 150 transactiekosten ruimschoots!
                                    </div>
                                </div>

                                <div className="bg-white p-4 rounded-lg border border-slate-200 space-y-2">
                                    <h5 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                                        <i className="ph-bold ph-warning text-amber-500"></i>
                                        2. De Juridische Valkuil: Antimisbruikbepaling
                                    </h5>
                                    <p>
                                        België kent geen letterlijke <em>wash sale rule</em> van 30 dagen zoals de VS, maar beschikt wel over de <strong>algemene antimisbruikbepaling (art. 344, §1 WIB 92)</strong>.
                                    </p>
                                    <p>
                                        Als je op 31 december aandeel X verkoopt en op 1 of 2 januari direct <em>exact hetzelfde aandeel X</em> terugkoopt zonder dat je enig marktrisico liep, kan de fiscus dit kwalificeren als een <strong>kunstmatige rechtshandeling zonder economische realiteit</strong>.
                                    </p>
                                    <div className="bg-amber-50 text-amber-900 p-2.5 rounded border border-amber-100">
                                        <strong>Gevolg bij controle:</strong> De fiscus mag de verkoop en heraankoop negeren (fiscale herkwalificatie), waardoor je oude lagere aanschaffingsprijs blijft gelden en je de betaalde TOB en kosten kwijt bent.
                                    </div>
                                </div>
                            </div>

                            <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-4 space-y-2">
                                <h5 className="font-bold text-indigo-950 text-sm flex items-center gap-1.5">
                                    <i className="ph-fill ph-shield-check text-indigo-600"></i>
                                    Hoe doe je dit in de praktijk wél 100% fiscaal veilig?
                                </h5>
                                <ul className="list-disc pl-5 space-y-1.5 text-indigo-900">
                                    <li>
                                        <strong>De Tracker / ETF-Swap (Beste methode):</strong> Verkoop ETF A (bijvoorbeeld <em>iShares Core S&P 500</em>) en koop onmiddellijk een evenwaardige ETF B van een andere aanbieder (bijvoorbeeld <em>Vanguard S&P 500</em> of <em>Invesco S&P 500</em>). Omdat dit twee verschillende fondsen met een andere ISIN-code zijn, is dit een legitieme herschikking van je portefeuille en <em>geen</em> schijnverkoop van hetzelfde aandeel!
                                    </li>
                                    <li>
                                        <strong>Voldoende tussentijdse marktexposure:</strong> Wil je per se hetzelfde aandeel terugkopen? Wacht minstens een aantal beursdagen of weken tussen verkoop en aankoop. Doordat de koers in tussentijd kan schommelen, is er sprake van reëel marktrisico en economische realiteit.
                                    </li>
                                    <li>
                                        <strong>Benut de meeneemregeling (€ 1.000):</strong> Als je niet wil handelen of kosten wil vermijden, verlies je niet alles: de wet voorziet dat je automatisch tot <strong>€ 1.000</strong> aan ongebruikte vrijstelling mag meenemen naar het volgende jaar (maximaal 5 jaar op rij op te bouwen tot € 15.000 totale vrijstelling).
                                    </li>
                                </ul>
                            </div>
                        </div>
                    )}
                </div>
            </div>
            )}

            {/* SECTIE: MAANDELIJKS TOB OVERZICHT (MOBIEL KAARTEN + DESKTOP TABEL) */}
            {(activeTaxSubTab === 'tob' || activeTaxSubTab === 'all') && (
            <div className="bg-white p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80">
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 mb-4">
                    <div>
                        <h3 className="text-base sm:text-lg font-extrabold text-slate-900">Te Betalen TOB per Maand</h3>
                        <p className="text-xs text-slate-500">Beurstaks over buitenlandse brokertransacties die je zelf aangeeft via DivTax.</p>
                    </div>
                    <label className="flex items-center cursor-pointer text-xs sm:text-sm text-slate-600 font-semibold">
                        <input type="checkbox" checked={hidePaid} onChange={e => setHidePaid(e.target.checked)} className="mr-2 rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4" />
                        Verberg betaalde periodes
                    </label>
                </div>
                {enrichedMonthlyTob.filter(m => hidePaid ? !m.allPaid : true).length > 0 ? (
                    <>
                    {/* Mobiele kaartweergave (GSM-first, geen horizontaal scrollen) */}
                    <div className="md:hidden space-y-2.5">
                        {enrichedMonthlyTob.filter(m => hidePaid ? !m.allPaid : true).map(m => (
                            <div key={m.month} className="rounded-2xl border border-slate-200 bg-[#F7F8FA] overflow-hidden">
                                <div className="p-3.5 bg-white flex items-center justify-between gap-2" onClick={() => toggleMonth(m.month)}>
                                    <div>
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-xs text-slate-400">{expandedMonths[m.month] ? '▼' : '▶'}</span>
                                            <span className="text-sm font-extrabold text-slate-900">{m.month}</span>
                                        </div>
                                        <div className="text-[11px] text-slate-500 mt-0.5">
                                            {m.transactionIds.length} transacties • Deadline {getTobDeadlineLabel(m.month)}
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div className="text-base font-extrabold text-slate-900 tabular-nums privacy-blur">{formatCur(m.amount)}</div>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); toggleTobPaid(m); }}
                                            disabled={updating || isDemo}
                                            className={`mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                                                m.allPaid
                                                    ? 'bg-emerald-100 text-emerald-800'
                                                    : m.isOverdue
                                                        ? 'bg-rose-100 text-rose-700'
                                                        : m.isDueSoon
                                                            ? 'bg-amber-100 text-amber-800'
                                                            : 'bg-slate-100 text-slate-700'
                                            }`}
                                        >
                                            {m.allPaid ? 'Betaald ✔' : m.isOverdue ? 'Vervallen (te laat)' : m.isDueSoon ? 'Deadline binnenkort' : 'Openstaand'}
                                        </button>
                                    </div>
                                </div>
                                <div className="px-3.5 py-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                                    <button
                                        type="button"
                                        onClick={() => toggleMonth(m.month)}
                                        className="text-[11px] font-bold text-slate-600"
                                    >
                                        {expandedMonths[m.month] ? 'Details verbergen' : 'Bekijk transacties'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setDivTaxModalMonth(m)}
                                        className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs"
                                    >
                                        Invulhulp &amp; PDF →
                                    </button>
                                </div>
                                {expandedMonths[m.month] && (
                                    <div className="px-3.5 pb-3 pt-1 space-y-1.5 border-t border-slate-100 text-xs">
                                        {m.transactions.sort((a, b) => new Date(a.date) - new Date(b.date)).map(t => (
                                            <div key={t.id} className="flex items-center justify-between bg-white px-2.5 py-2 rounded-xl border border-slate-200/70">
                                                <div>
                                                    <div className="font-bold text-slate-900">{t.ticker} <span className="text-[10px] font-normal text-slate-500">({t.type})</span></div>
                                                    <div className="text-[10px] text-slate-400">{new Date(t.date).toLocaleDateString('nl-BE')} • {(t.rate * 100).toFixed(2)}%</div>
                                                </div>
                                                <div className="text-right tabular-nums">
                                                    <div className="font-bold text-slate-900 privacy-blur">{formatCur(t.tobCost)}</div>
                                                    <div className="text-[10px] text-slate-400 privacy-blur">op {formatCur(t.value)}</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>

                    {/* Desktop tabelweergave */}
                    <div className="hidden md:block overflow-x-auto">
                        <table className="min-w-full divide-y divide-slate-200 text-sm">
                            <thead className="bg-[#F7F8FA]">
                                <tr>
                                    <th className="px-4 py-2.5 text-left font-bold text-slate-600 text-xs uppercase tracking-wider">Maand</th>
                                    <th className="px-4 py-2.5 text-left font-bold text-slate-600 text-xs uppercase tracking-wider">Aantal Transacties</th>
                                    <th className="px-4 py-2.5 text-right font-bold text-slate-600 text-xs uppercase tracking-wider">Bedrag (TOB)</th>
                                    <th className="px-4 py-2.5 text-center font-bold text-slate-600 text-xs uppercase tracking-wider">Status &amp; Aangifte</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {enrichedMonthlyTob.filter(m => hidePaid ? !m.allPaid : true).map(m => (
                                    <React.Fragment key={m.month}>
                                        <tr className="hover:bg-slate-50/80 transition-colors cursor-pointer" onClick={() => toggleMonth(m.month)}>
                                            <td className="px-4 py-3 font-bold text-slate-900">
                                                <span className="mr-2 text-slate-400 text-xs">{expandedMonths[m.month] ? '▼' : '▶'}</span>
                                                <span>{m.month}</span>
                                                <span className="block text-[10px] font-normal text-slate-400 pl-5">
                                                    Deadline: {getTobDeadlineLabel(m.month)}
                                                </span>
                                            </td>
                                            <td className="px-4 py-3 text-slate-600 tabular-nums">{m.transactionIds.length}</td>
                                            <td className="px-4 py-3 text-right font-extrabold text-slate-900 tabular-nums privacy-blur">{formatCur(m.amount)}</td>
                                            <td className="px-4 py-3 text-center">
                                                <div className="flex items-center justify-center gap-2 flex-wrap">
                                                    <button 
                                                        onClick={(e) => { e.stopPropagation(); toggleTobPaid(m); }}
                                                        disabled={updating || isDemo}
                                                        className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                                                            m.allPaid
                                                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                                                : m.isOverdue
                                                                    ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                                                                    : m.isDueSoon
                                                                        ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                                                                        : 'bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200'
                                                        } ${isDemo ? 'opacity-50 cursor-not-allowed' : ''}`}
                                                        title={isDemo ? "Niet toegestaan voor demo accounts" : "Status wijzigen"}
                                                    >
                                                        {m.allPaid ? 'Betaald ✔' : m.isOverdue ? 'Vervallen (te laat)' : m.isDueSoon ? 'Deadline binnenkort' : 'Openstaand'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); setDivTaxModalMonth(m); }}
                                                        className="px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs transition-colors"
                                                        title={`Open 1-klik DivTax invulkaart & PDF voor ${m.month} (deadline: ${getTobDeadlineLabel(m.month)})`}
                                                    >
                                                        Invulhulp &amp; PDF
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                        {expandedMonths[m.month] && (
                                            <tr>
                                                <td colSpan="4" className="bg-[#F7F8FA] p-4 border-b border-slate-200">
                                                    <table className="min-w-full text-xs text-left text-slate-600 bg-white border border-slate-200 rounded-xl overflow-hidden">
                                                        <thead className="bg-slate-50">
                                                            <tr>
                                                                <th className="px-3 py-2 font-bold">Datum</th>
                                                                <th className="px-3 py-2 font-bold">Asset</th>
                                                                <th className="px-3 py-2 font-bold">Type</th>
                                                                <th className="px-3 py-2 font-bold text-right">Transactiewaarde</th>
                                                                <th className="px-3 py-2 font-bold text-right">TOB %</th>
                                                                <th className="px-3 py-2 font-bold text-right">TOB Bedrag</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-100">
                                                            {m.transactions.sort((a, b) => new Date(a.date) - new Date(b.date)).map(t => (
                                                                <tr key={t.id} className="hover:bg-slate-50">
                                                                    <td className="px-3 py-2 tabular-nums">{new Date(t.date).toLocaleDateString('nl-BE')}</td>
                                                                    <td className="px-3 py-2 font-bold text-slate-900">{t.ticker}</td>
                                                                    <td className="px-3 py-2">{t.type}</td>
                                                                    <td className="px-3 py-2 text-right tabular-nums privacy-blur">{formatCur(t.value)}</td>
                                                                    <td className="px-3 py-2 text-right tabular-nums">{(t.rate * 100).toFixed(2)}%</td>
                                                                    <td className="px-3 py-2 text-right font-bold text-slate-900 tabular-nums privacy-blur">{formatCur(t.tobCost)}</td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    </>
                ) : (
                    <p className="text-sm text-slate-500">Geen zelf aan te geven TOB-transacties gevonden voor de geselecteerde periode.</p>
                )}
            </div>
            )}

            {/* SECTIE: JAARLIJKS DIVIDENDEN OVERZICHT */}
            {(activeTaxSubTab === 'dividends' || activeTaxSubTab === 'all') && (() => {
                const curDivRow = yearlyDivsArray.find(d => d.year === currentYear) || {
                    amount: 0, manualAmount: 0, withheldAmount: 0, code1444Base: 0, taxDue30: 0, reclaimable1437: 0
                };
                return (
            <div className="space-y-4">
                {/* Hero-actiekaart voor Dividenden (exacte 30% belasting + per-broker RV!) */}
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200/80 overflow-hidden">
                    <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                                <span className={`text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                                    curDivRow.taxDue30 > 0
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}>
                                    {curDivRow.taxDue30 > 0
                                        ? `Te betalen dividendbelasting (${currentYear})`
                                        : `✓ €0 dividendbelasting te betalen (${currentYear})`}
                                </span>
                                {curDivRow.reclaimable1437 > 0 && (
                                    <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        Tot {formatCur(curDivRow.reclaimable1437, true)} terugvraagbaar (Code 1437)
                                    </span>
                                )}
                            </div>
                            <div className="text-2xl sm:text-3xl font-extrabold tracking-tight tabular-nums text-slate-900 privacy-blur pt-0.5">
                                {formatCur(curDivRow.taxDue30, true)}
                            </div>
                            <p className="text-xs text-slate-500 max-w-xl leading-relaxed">
                                {curDivRow.taxDue30 > 0
                                    ? `30% op ${formatCur(curDivRow.code1444Base, true)} (buitenlandse dividenden zonder Belgische RV boven €833 vrijstelling — aangeven in Code 1444).`
                                    : `Je ontving ${formatCur(curDivRow.manualAmount)} zonder Belgische RV (vrijgesteld onder €833) en ${formatCur(curDivRow.withheldAmount)} bij brokers die al 30% RV inhielden.`}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {canExportTaxReports && (
                            <button
                                type="button"
                                onClick={() => {
                                    downloadDividendTaxReportPdf({ ...curDivRow, year: currentYear })
                                        .then(() => toast.success(`Dividendbelasting PDF-rapport (${currentYear}) gedownload!`))
                                        .catch(() => toast.error('Kon PDF-rapport niet genereren.'));
                                }}
                                className="px-3.5 py-2.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5"
                            >
                                <i className="ph-bold ph-file-pdf text-sm text-emerald-600"></i>
                                <span>PDF Rapport ({currentYear})</span>
                            </button>
                            )}
                            <a
                                href="https://www.minfin.fgov.be/myminfin-web/"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all text-center shrink-0"
                            >
                                Open Tax-on-web ↗
                            </a>
                        </div>
                    </div>
                    <div className="px-5 sm:px-6 py-2.5 bg-[#F7F8FA] border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500">Houdt jouw broker al 30% Belgische RV in op dividenden?</span>
                        <Link to="/profile?tab=portfolio_settings" className="font-bold text-emerald-700 hover:underline shrink-0">
                            Per broker instellen →
                        </Link>
                    </div>
                </div>

            <div className="bg-white p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/80 space-y-4">
                <div>
                    <h3 className="text-base sm:text-lg font-extrabold text-slate-900 mb-1">Dividenden per Belastingjaar</h3>
                    <p className="text-xs text-slate-500">Vink per jaar af zodra je jouw jaarlijkse aangifte (Code 1444) of teruggave (Code 1437/2437) hebt ingediend in Tax-on-web.</p>
                </div>

                {/* Hulpkaart: Roerende voorheffing terugvragen onder de vrijstelling (Code 1437 / 2437) */}
                <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-2 text-xs">
                    <div className="font-extrabold text-emerald-950 flex items-center gap-2 text-sm">
                        <i className="ph-fill ph-hand-coins text-emerald-600 text-lg"></i>
                        <span>Tip: Ingehouden dividendbelasting terugvragen (tot €249,90/jaar)</span>
                    </div>
                    <p className="text-emerald-900 leading-relaxed">
                        Vul in Tax-on-web bij <strong>Code 1437</strong> (en <strong>2437</strong> voor je partner) het <strong>werkelijk ingehouden bedrag aan Belgische roerende voorheffing</strong> in (max. €249,90 per persoon, enkel op losse aandelen — niet op ETF&apos;s).
                    </p>
                </div>
                {yearlyDivsArray.length > 0 ? (
                    <>
                    {/* Mobiele kaartweergave per jaar */}
                    <div className="md:hidden space-y-2.5">
                        {yearlyDivsArray.map(d => {
                            const isDeclared = Boolean(declaredDivYears[d.year]);
                            return (
                                <div key={`mob-div-${d.year}`} className="rounded-2xl border border-slate-200 bg-[#F7F8FA] overflow-hidden">
                                    <div className="p-3.5 bg-white flex items-center justify-between gap-2" onClick={() => toggleDivYear(d.year)}>
                                        <div>
                                            <div className="flex items-center gap-1.5">
                                                <span className="text-xs text-slate-400">{expandedDivYears[d.year] ? '▼' : '▶'}</span>
                                                <span className="text-sm font-extrabold text-slate-900">{d.year}</span>
                                            </div>
                                            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                                                Code 1444: <strong className={d.code1444Base > 0 ? 'text-rose-600' : 'text-emerald-700'}>{d.code1444Base > 0 ? formatCur(d.code1444Base, true) : '€ 0,00'}</strong>
                                            </div>
                                        </div>
                                        <div className="text-right tabular-nums">
                                            <div className="text-base font-extrabold text-slate-900 privacy-blur">{formatCur(d.taxDue30, true)}</div>
                                            <div className="text-[10px] text-slate-400">30% te betalen (op {formatCur(d.amount)})</div>
                                            <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                                isDeclared
                                                    ? 'bg-emerald-100 text-emerald-800'
                                                    : d.taxDue30 > 0
                                                        ? 'bg-amber-100 text-amber-800'
                                                        : 'bg-slate-100 text-slate-600'
                                            }`}>
                                                {isDeclared ? '✓ Aangegeven' : d.taxDue30 > 0 ? 'Aan te geven' : 'Vrijgesteld'}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="px-3.5 py-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                                        {!isDemo && (
                                            <button
                                                type="button"
                                                onClick={() => toggleDivYearDeclared(d.year)}
                                                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border ${
                                                    isDeclared
                                                        ? 'bg-white text-slate-600 border-slate-200'
                                                        : 'bg-emerald-600 text-white border-emerald-700'
                                                }`}
                                            >
                                                {isDeclared ? 'Ongedaan maken' : '✓ Markeer aangegeven'}
                                            </button>
                                        )}
                                        <div className="flex items-center gap-1.5">
                                            {canExportTaxReports && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    downloadDividendTaxReportPdf(d)
                                                        .then(() => toast.success(`Dividendbelasting PDF-rapport (${d.year}) gedownload!`))
                                                        .catch(() => toast.error('Kon PDF-rapport niet genereren.'));
                                                }}
                                                className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-white border border-emerald-200 text-emerald-800"
                                            >
                                                PDF
                                            </button>
                                            )}
                                            <a
                                                href="https://www.minfin.fgov.be/myminfin-web/"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-white border border-slate-200 text-emerald-700"
                                            >
                                                Tax-on-web ↗
                                            </a>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Desktop tabel */}
                    <div className="hidden md:block overflow-x-auto">
                        <table className="min-w-full divide-y divide-slate-200 text-sm">
                            <thead className="bg-[#F7F8FA]">
                                <tr>
                                    <th className="px-4 py-2.5 text-left text-xs font-bold uppercase tracking-wider text-slate-500">Jaar</th>
                                    <th className="px-4 py-2.5 text-right text-xs font-bold uppercase tracking-wider text-slate-500">Netto Dividenden</th>
                                    <th className="px-4 py-2.5 text-right text-xs font-bold uppercase tracking-wider text-slate-500">Code 1444 Grondslag</th>
                                    <th className="px-4 py-2.5 text-right text-xs font-bold uppercase tracking-wider text-slate-500">Te Betalen (30%)</th>
                                    <th className="px-4 py-2.5 text-center text-xs font-bold uppercase tracking-wider text-slate-500">Status &amp; Aangifte</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {yearlyDivsArray.map(d => {
                                    const isDeclared = Boolean(declaredDivYears[d.year]);
                                    return (
                                    <React.Fragment key={d.year}>
                                        <tr className="hover:bg-emerald-50/30 transition-colors cursor-pointer" onClick={() => toggleDivYear(d.year)}>
                                            <td className="px-4 py-3.5 font-bold text-slate-900">
                                                <span className="mr-2 text-slate-400 text-xs">{expandedDivYears[d.year] ? '▼' : '▶'}</span>
                                                {d.year}
                                            </td>
                                            <td className="px-4 py-3.5 text-right font-bold text-slate-900 tabular-nums privacy-blur">
                                                {formatCur(d.amount)}
                                                {d.withheldAmount > 0 && (
                                                    <span className="block text-[10px] font-semibold text-emerald-700">
                                                        waarvan {formatCur(d.withheldAmount)} RV ingehouden
                                                    </span>
                                                )}
                                            </td>
                                            <td className={`px-4 py-3.5 text-right font-bold tabular-nums privacy-blur ${d.code1444Base > 0 ? 'text-amber-700' : 'text-slate-400'}`}>
                                                {d.code1444Base > 0 ? formatCur(d.code1444Base, true) : (isIncognito ? '€ ••••••' : '€ 0,00')}
                                            </td>
                                            <td className={`px-4 py-3.5 text-right font-extrabold tabular-nums privacy-blur ${d.taxDue30 > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                                                {formatCur(d.taxDue30, true)}
                                            </td>
                                            <td className="px-4 py-3.5 text-center">
                                                <div className="flex items-center justify-center gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={isDemo}
                                                        onClick={(e) => { e.stopPropagation(); toggleDivYearDeclared(d.year); }}
                                                        className={`px-3 py-1 rounded-full text-xs font-bold border transition-colors ${
                                                            isDeclared
                                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                                                : d.taxDue30 > 0
                                                                    ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                                                                    : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                                                        }`}
                                                    >
                                                        {isDeclared ? 'Aangegeven ✔' : d.taxDue30 > 0 ? 'Markeer aangegeven' : 'Vrijgesteld / Afvinken'}
                                                    </button>
                                                    {canExportTaxReports && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            downloadDividendTaxReportPdf(d)
                                                                .then(() => toast.success(`Dividendbelasting PDF-rapport (${d.year}) gedownload!`))
                                                                .catch(() => toast.error('Kon PDF-rapport niet genereren.'));
                                                        }}
                                                        className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200"
                                                        title={`Download PortfolioVR PDF-rapport voor ${d.year}`}
                                                    >
                                                        PDF Rapport
                                                    </button>
                                                    )}
                                                    <a
                                                        href="https://www.minfin.fgov.be/myminfin-web/"
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        onClick={(e) => e.stopPropagation()}
                                                        className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs"
                                                    >
                                                        Tax-on-web ↗
                                                    </a>
                                                </div>
                                            </td>
                                        </tr>
                                        {expandedDivYears[d.year] && (
                                            <tr>
                                                <td colSpan="5" className="bg-[#F7F8FA] p-4 border-b border-slate-200">
                                                    <table className="min-w-full text-xs text-left text-slate-600 bg-white border border-slate-200 rounded-xl overflow-hidden">
                                                        <thead className="bg-slate-50">
                                                            <tr>
                                                                <th className="px-3 py-2 font-bold">Asset</th>
                                                                <th className="px-3 py-2 font-bold text-right">Aantal Uitbetalingen</th>
                                                                <th className="px-3 py-2 font-bold text-right">Netto Dividend</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-100">
                                                            {d.stocks.map(s => (
                                                                <tr key={s.ticker} className="hover:bg-slate-50">
                                                                    <td className="px-3 py-2 font-bold text-slate-900">{s.ticker}</td>
                                                                    <td className="px-3 py-2 text-right tabular-nums">{s.count}x</td>
                                                                    <td className="px-3 py-2 text-right font-bold text-emerald-600 tabular-nums privacy-blur">{formatCur(s.amount)}</td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    </>
                ) : (
                    <p className="text-sm text-slate-500">Geen dividenden gevonden in de database.</p>
                )}
            </div>
            </div>
                );
            })()}

            {/* SECTIE: ETF TOB-TARIEVEN CONTROLEREN (STANDAARD ENKEL ETF's, AANDELEN/CRYPTO OPTIONEEL) */}
            {(activeTaxSubTab === 'tob' || activeTaxSubTab === 'all') && assetTobList.length > 0 && (() => {
                const isEtfItem = (a) => {
                    const t = String(a.asset_type || '').toUpperCase();
                    const isin = String(a.isin || '').toUpperCase();
                    return t.includes('ETF') || t.includes('FUND') || isin.startsWith('IE') || isin.startsWith('LU');
                };
                const etfAssets = assetTobList.filter(isEtfItem);
                const unverifiedEtfCount = etfAssets.filter(a => !a.isVerifiedRate).length;
                const displayedAssets = showAllAssetsInTobPanel ? assetTobList : etfAssets;

                return (
                <div className="bg-white rounded-2xl shadow-2xs border border-slate-200/80 overflow-hidden">
                    <button
                        type="button"
                        onClick={() => setShowTobRatesPanel(p => !p)}
                        className="w-full px-4 sm:px-6 py-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                    >
                        <div>
                            <h3 className="text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-2 flex-wrap">
                                <i className="ph-fill ph-sliders-horizontal text-emerald-600 text-lg"></i>
                                <span>ETF TOB-tarieven controleren ({etfAssets.length})</span>
                                {unverifiedEtfCount > 0 ? (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200">
                                        ⚠ {unverifiedEtfCount} te controleren
                                    </span>
                                ) : (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        ✓ Alle ETF&apos;s bekend
                                    </span>
                                )}
                            </h3>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                                Gewone aandelen (0,35%) en crypto (0%) staan automatisch juist en zijn verborgen. Pas een ETF-tarief met 1 klik aan — bij 3 bevestigingen verbetert dit het platform voor iedereen.
                            </p>
                        </div>
                        <span className="text-xs font-bold text-emerald-700 shrink-0">
                            {showTobRatesPanel ? 'Verbergen ▲' : 'Bekijken ▼'}
                        </span>
                    </button>

                    {showTobRatesPanel && (
                        <div className="px-4 sm:px-6 pb-5 pt-3 border-t border-slate-100 space-y-3">
                            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                                <span className="text-[11px] font-semibold text-slate-500">
                                    Toont {displayedAssets.length} van {assetTobList.length} instrumenten
                                </span>
                                <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={showAllAssetsInTobPanel}
                                        onChange={(e) => setShowAllAssetsInTobPanel(e.target.checked)}
                                        className="w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500"
                                    />
                                    <span>Toon ook gewone aandelen &amp; crypto</span>
                                </label>
                            </div>

                            {displayedAssets.length === 0 ? (
                                <p className="text-xs text-slate-500 py-2">
                                    Je hebt momenteel geen ETF&apos;s in je portefeuille. Gewone aandelen staan standaard op 0,35% TOB.
                                </p>
                            ) : (
                            <div className="divide-y divide-slate-100">
                            {displayedAssets.map(asset => {
                                const justEtfUrl = asset.isin
                                    ? `https://www.justetf.com/en/etf-profile.html?isin=${encodeURIComponent(asset.isin)}`
                                    : `https://www.justetf.com/en/search.html?search=ETFS&query=${encodeURIComponent(asset.ticker)}`;
                                const isEtf = isEtfItem(asset);
                                return (
                                    <div key={asset.ticker} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="text-xs sm:text-sm font-extrabold text-slate-900">{asset.ticker}</span>
                                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                                                    {asset.asset_type}
                                                </span>
                                                {isEtf && (
                                                    asset.isVerifiedRate ? (
                                                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                            ✓ Bekend
                                                        </span>
                                                    ) : (
                                                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                                                            ⚠ Controleren
                                                        </span>
                                                    )
                                                )}
                                                {asset.isin && (
                                                    <span className="text-[10px] font-mono text-slate-400">{asset.isin}</span>
                                                )}
                                                {isEtf && (
                                                    <a
                                                        href={justEtfUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="text-[10px] font-bold text-emerald-700 hover:underline"
                                                        title="Controleer op JustETF of deze ETF kapitaliserend en in België geregistreerd is"
                                                    >
                                                        Check JustETF ↗
                                                    </a>
                                                )}
                                            </div>
                                            <div className="text-[11px] text-slate-500 truncate">{asset.name}</div>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                            {[
                                                { val: 0, label: '0%' },
                                                { val: 0.0012, label: '0,12%' },
                                                { val: 0.0035, label: '0,35%' },
                                                { val: 0.0132, label: '1,32%' },
                                            ].map(opt => {
                                                const active = Math.abs(Number(asset.rate) - opt.val) < 0.00005;
                                                return (
                                                    <button
                                                        key={opt.label}
                                                        type="button"
                                                        disabled={isDemo}
                                                        onClick={() => handleChangeStockTobRate(asset, opt.val)}
                                                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-all border tabular-nums ${
                                                            active
                                                                ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                                                : 'bg-white hover:bg-slate-50 text-slate-600 border-slate-200'
                                                        }`}
                                                    >
                                                        {opt.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })}
                            </div>
                            )}
                        </div>
                    )}
                </div>
                );
            })()}

            {/* 1-KLIK DIVTAX INVULKAART & AUTOMATISCHE 120-TA PDF MODAL */}
            {divTaxModalMonth && (() => {
                const bd = computeDivTaxBreakdown(divTaxModalMonth);
                const rateRows = [
                    { key: '0.12', label: '0,12 %', capLabel: 'Plafond €1.300', rowA: bd.tableA['0.12'], rowB: bd.tableB['0.12'] },
                    { key: '0.35', label: '0,35 %', capLabel: 'Plafond €1.600', rowA: bd.tableA['0.35'], rowB: bd.tableB['0.35'] },
                    { key: '1.32', label: '1,32 %', capLabel: 'Plafond €4.000', rowA: bd.tableA['1.32'], rowB: bd.tableB['1.32'] },
                ];
                return (
                    <div
                        className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
                        onClick={() => setDivTaxModalMonth(null)}
                    >
                        <div
                            className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Header */}
                            <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
                                <div>
                                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                        BELGISCHE TOB-AANGIFTE (120-TA / DIVTAX)
                                    </span>
                                    <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1">
                                        Invulhulp voor {divTaxModalMonth.month}
                                    </h3>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        Deadline aangifte &amp; betaling: <strong>{getTobDeadlineLabel(divTaxModalMonth.month)}</strong> • Totaal: <strong className="text-emerald-700 tabular-nums">{formatCur(bd.grandTotal, true)}</strong>
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setDivTaxModalMonth(null)}
                                    className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                                >
                                    <i className="ph-bold ph-x text-lg"></i>
                                </button>
                            </div>

                            {/* Inhoud */}
                            <div className="p-5 sm:p-6 space-y-5 overflow-y-auto flex-1 text-xs">
                                {/* STAP 1: ONLINE DIVTAX 1-OP-1 INVULKAART */}
                                <div className="space-y-3">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                        <div>
                                            <h4 className="text-sm font-extrabold text-slate-900">1. Online indienen via DivTax (aanbevolen)</h4>
                                            <p className="text-[11px] text-slate-500">
                                                Kopieer onderstaande cijfers rechtstreeks in het online DivTax-scherm (alles reeds omgerekend naar EUR).
                                            </p>
                                        </div>
                                        <div className="flex flex-wrap gap-2 shrink-0">
                                            <button
                                                type="button"
                                                disabled={downloadingAppendix}
                                                onClick={handleDownloadDivTaxAppendix}
                                                className="px-3 py-2 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 font-bold rounded-xl text-xs shadow-2xs text-center disabled:opacity-50"
                                                title="Download een strakke 1-pagina PDF-bijlage om direct op te laden bij Stap 3 (Bijlagen) in DivTax"
                                            >
                                                {downloadingAppendix ? 'Bezig...' : '📎 DivTax Bijlage (PDF)'}
                                            </button>
                                            <a
                                                href="https://divtax.minfin.fgov.be/mainPageManualDeclaration/taxpayer"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-2xs text-center"
                                            >
                                                Open DivTax ↗
                                            </a>
                                        </div>
                                    </div>

                                    <div className="border border-slate-200 rounded-2xl overflow-hidden">
                                        <table className="w-full text-left">
                                            <thead className="bg-slate-50 text-[10px] uppercase font-extrabold text-slate-500 border-b border-slate-200">
                                                <tr>
                                                    <th className="px-3 py-2.5">Tarief</th>
                                                    <th className="px-3 py-2.5 text-center">Aantal</th>
                                                    <th className="px-3 py-2.5 text-right">Grondslag (€)</th>
                                                    <th className="px-3 py-2.5 text-right">Taks (€)</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {rateRows.map(r => {
                                                    const count = r.rowA.count + r.rowB.count;
                                                    const base = r.rowA.base + r.rowB.base;
                                                    const tax = r.rowA.tax + r.rowB.tax;
                                                    const baseStr = base.toFixed(2).replace('.', ',');
                                                    const taxStr = tax.toFixed(2).replace('.', ',');
                                                    return (
                                                        <tr key={r.key} className={count > 0 ? 'bg-white' : 'bg-slate-50/50 text-slate-400'}>
                                                            <td className="px-3 py-2.5">
                                                                <div className="font-extrabold text-slate-900">{r.label}</div>
                                                                <div className="text-[10px] text-slate-400">{r.capLabel}</div>
                                                            </td>
                                                            <td className="px-3 py-2.5 text-center font-bold tabular-nums">
                                                                {count > 0 ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => copyValue(count, `Aantal (${r.label})`)}
                                                                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 font-extrabold"
                                                                        title="Klik om te kopiëren"
                                                                    >
                                                                        {count} 📋
                                                                    </button>
                                                                ) : '0'}
                                                            </td>
                                                            <td className="px-3 py-2.5 text-right font-bold tabular-nums">
                                                                {count > 0 ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => copyValue(baseStr, `Grondslag (${r.label})`)}
                                                                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 font-bold"
                                                                        title="Klik om te kopiëren"
                                                                    >
                                                                        {baseStr} 📋
                                                                    </button>
                                                                ) : '0,00'}
                                                            </td>
                                                            <td className="px-3 py-2.5 text-right font-extrabold text-emerald-700 tabular-nums">
                                                                {count > 0 ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => copyValue(taxStr, `Taks (${r.label})`)}
                                                                        className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-extrabold"
                                                                        title="Klik om te kopiëren"
                                                                    >
                                                                        {taxStr} 📋
                                                                    </button>
                                                                ) : '0,00'}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>

                                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                        <div>
                                            <div className="text-[10px] font-bold uppercase text-slate-400">Overschrijving FOD Financiën (Inningscentrum Diverse Taksen)</div>
                                            <div className="font-mono font-extrabold text-slate-900 text-xs mt-0.5">
                                                BE39 6792 0022 9319 <span className="font-sans font-normal text-slate-500">(BIC: GEBABEBB)</span>
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => copyValue('BE39 6792 0022 9319', 'IBAN FOD Financiën')}
                                            className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold rounded-lg text-[11px] shrink-0"
                                        >
                                            Kopieer IBAN
                                        </button>
                                    </div>
                                </div>

                                {/* STAP 2: AUTOMATISCH INGEVULDE OFFICIËLE PDF (120-TA-2025) */}
                                <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-3">
                                    <div className="flex items-start justify-between gap-2">
                                        <div>
                                            <h4 className="text-sm font-extrabold text-emerald-950">2. Ingevuld officieel PDF-formulier (120-TA-2025)</h4>
                                            <p className="text-[11px] text-emerald-900/80 mt-0.5">
                                                Vul optioneel je gegevens in (blijven <strong>100% op je eigen toestel</strong>, worden nooit opgeslagen op onze server) en download direct de ingevulde officiële FOD-PDF + transactiebijlage.
                                            </p>
                                        </div>
                                        <a
                                            href="/124-taks-beursverrichtingen.pdf"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-[11px] font-bold text-emerald-800 hover:underline shrink-0"
                                        >
                                            Blanco PDF ↗
                                        </a>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        <input
                                            type="text"
                                            placeholder="Naam en voornaam (optioneel)"
                                            value={taxpayerInfo.fullName}
                                            onChange={(e) => setTaxpayerInfo(p => ({ ...p, fullName: e.target.value }))}
                                            className="px-3 py-2 bg-white border border-emerald-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                                        />
                                        <input
                                            type="text"
                                            placeholder="Rijksregisternummer (optioneel)"
                                            value={taxpayerInfo.nationalNumber}
                                            onChange={(e) => setTaxpayerInfo(p => ({ ...p, nationalNumber: e.target.value }))}
                                            className="px-3 py-2 bg-white border border-emerald-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                                        />
                                        <input
                                            type="text"
                                            placeholder="Straat + nr (optioneel)"
                                            value={taxpayerInfo.addressLine1}
                                            onChange={(e) => setTaxpayerInfo(p => ({ ...p, addressLine1: e.target.value }))}
                                            className="px-3 py-2 bg-white border border-emerald-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                                        />
                                        <input
                                            type="text"
                                            placeholder="Postcode + Gemeente (optioneel)"
                                            value={taxpayerInfo.addressLine2}
                                            onChange={(e) => setTaxpayerInfo(p => ({ ...p, addressLine2: e.target.value, city: e.target.value }))}
                                            className="px-3 py-2 bg-white border border-emerald-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                                        />
                                    </div>

                                    <button
                                        type="button"
                                        disabled={downloadingPdf}
                                        onClick={handleDownloadTobPdf}
                                        className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2 text-xs disabled:opacity-50"
                                    >
                                        <i className="ph-bold ph-file-pdf text-base"></i>
                                        <span>{downloadingPdf ? 'PDF genereren...' : `Download ingevulde PDF (120-TA + bijlage) voor ${divTaxModalMonth.month}`}</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}
            {/* Rustige fiscale voetnoot onderaan de pagina */}
            <div className="bg-white/70 border border-slate-200/80 rounded-2xl px-4 py-3 text-[11px] text-slate-500 flex items-start gap-2.5">
                <i className="ph-fill ph-info text-slate-400 text-base shrink-0 mt-0.5"></i>
                <p className="leading-relaxed">
                    <strong className="text-slate-700">Indicatief fiscaal overzicht:</strong> De berekeningen voor beurstaks (TOB), dividenden en meerwaardebelasting (FIFO 2026) dienen als hulpmiddel op basis van jouw ingevoerde transacties en vormen geen officieel belasting- of beleggingsadvies. Controleer bedragen altijd vóór je officiële aangifte bij FOD Financiën.
                </p>
            </div>
        </div>
    );
};

export default TaxesTab;
