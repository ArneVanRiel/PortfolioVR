import React, { useState, useEffect, useRef } from 'react';
import http from '../../http-common';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';

const BROKERS = [
  { id: 'etoro', name: 'eToro', type: 'both', icon: 'ph-file-xls', badge: 'Automatisch herkend' },
  { id: 'degiro', name: 'DEGIRO', type: 'both', icon: 'ph-file-csv', badge: 'Automatisch herkend' },
  { id: 'template', name: 'Andere Broker (Template)', type: 'file', icon: 'ph-table', badge: 'Bolero, Saxo, IBKR, T212...' }
];

const BrokerSyncModal = ({ isOpen, onClose, onImportSuccess, allExistingTransactions = [] }) => {
  const [selectedBroker, setSelectedBroker] = useState('etoro');
  const [brokerSettings, setBrokerSettings] = useState({});
  const [apiKey, setApiKey] = useState('');
  const [userKey, setUserKey] = useState('');
  const [etoroCashInput, setEtoroCashInput] = useState('');
  const [degiroCashInput, setDegiroCashInput] = useState('');
  // DEGIRO veilige eenmalige sessie-inlog (wordt NOOIT opgeslagen!)
  const [degiroAuthMode, setDegiroAuthMode] = useState('credentials'); // 'credentials' | 'session_id'
  const [degiroUsername, setDegiroUsername] = useState('');
  const [degiroPassword, setDegiroPassword] = useState('');
  const [degiro2faCode, setDegiro2faCode] = useState('');
  const [degiroSessionId, setDegiroSessionId] = useState('');
  const [degiroNeeds2fa, setDegiroNeeds2fa] = useState(false);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Import preview / duplicate review state
  const [previewData, setPreviewData] = useState([]);
  const [showReview, setShowReview] = useState(false);
  const [detectedCash, setDetectedCash] = useState(null);
  const [syncMeta, setSyncMeta] = useState(null);

  const fileInputRef = useRef(null);
  const uid = localStorage.getItem('userID') || 1;
  const isRealAdmin = Number(uid) === 1 || localStorage.getItem('role') === 'admin';
  const isPreviewMode = isRealAdmin && Boolean(localStorage.getItem('admin_preview_role'));
  const isAdmin = isRealAdmin && !isPreviewMode;
  const canUseBrokerApi = (() => {
    if (isAdmin) return true;
    try {
      const rawPerms = isPreviewMode
        ? localStorage.getItem('admin_preview_permissions')
        : localStorage.getItem('user_permissions');
      const parsed = rawPerms ? JSON.parse(rawPerms) : {};
      return Boolean(parsed.canUseBrokerApiSync);
    } catch {
      return false;
    }
  })();

  const showProApiTeaser = (() => {
    if (canUseBrokerApi) return false;
    try {
      const rawPro = localStorage.getItem('pro_features');
      const proObj = rawPro ? JSON.parse(rawPro) : {};
      return Boolean(proObj.canUseBrokerApiSync);
    } catch {
      return false;
    }
  })();

  const handleDownloadUniversalTemplate = () => {
    const sampleRows = [
      {
        Datum: '2026-01-15',
        Broker: 'Bolero',
        Type: 'BUY',
        Ticker: 'IWDA.AS',
        ISIN: 'IE00B4L5Y983',
        Aantal: 10,
        Prijs: 98.50,
        Valuta: 'EUR',
        Kosten: 7.50,
        Belasting: 1.18,
      },
      {
        Datum: '2026-02-10',
        Broker: 'Trade Republic',
        Type: 'DIVIDEND',
        Ticker: 'AAPL',
        ISIN: 'US0378331005',
        Aantal: 1,
        Prijs: 12.40,
        Valuta: 'USD',
        Kosten: 0,
        Belasting: 1.86,
      },
      {
        Datum: '2026-02-20',
        Broker: 'Trading 212',
        Type: 'SELL',
        Ticker: 'MSFT',
        ISIN: 'US5949181045',
        Aantal: 2,
        Prijs: 420.00,
        Valuta: 'USD',
        Kosten: 0,
        Belasting: 2.94,
      },
      {
        Datum: '2026-03-01',
        Broker: 'Bolero',
        Type: 'DEPOSIT',
        Ticker: 'CASH',
        ISIN: '',
        Aantal: 500,
        Prijs: 1,
        Valuta: 'EUR',
        Kosten: 0,
        Belasting: 0,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Transacties');
    XLSX.writeFile(wb, 'PortfolioVR-Import-Template.xlsx');
    toast.success('Universeel Excel-template gedownload! Vul je rijen in en sleep het hier terug.');
  };

  // Datum & tijd helpers voor versheid
  const formatTimeAgo = (dateStr) => {
    if (!dateStr) return 'Nog nooit geüpload';
    const date = new Date(dateStr);
    const now = new Date();
    const diffMs = now - date;
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMins = Math.floor(diffMs / (1000 * 60));

    if (diffMins < 1) return 'Zojuist';
    if (diffMins < 60) return `${diffMins} min geleden`;
    if (diffHours < 24) return `${diffHours} uur geleden`;
    if (diffDays === 1) return 'Gisteren';
    if (diffDays < 7) return `${diffDays} dagen geleden`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} weken geleden`;
    return `${diffDays} dagen geleden`;
  };

  const formatDateFull = (dateStr) => {
    if (!dateStr) return 'Geen datum beschikbaar';
    const d = new Date(dateStr);
    return d.toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' }) + 
           ' om ' + d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' });
  };

  const formatDateShort = (dateStr) => {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  // Haal opgeslagen instellingen op (wanneer rol het privilege canUseBrokerApiSync heeft)
  const fetchSettings = async () => {
    if (!canUseBrokerApi) return;
    try {
      const res = await http.get(`/brokers/credentials?userId=${uid}`);
      const map = {};
      if (Array.isArray(res.data)) {
        res.data.forEach(item => {
          map[item.broker_name.toLowerCase()] = item;
        });

        if (res.data.length > 0) {
          const first = res.data[0];
          setSyncMeta({
            overallLatestImport: first.overall_latest_import,
            overallLatestTrade: first.overall_latest_trade,
            overallTotalTx: first.overall_total_tx,
            latestPriceDate: first.latest_price_date
          });
        }
      }
      setBrokerSettings(map);
      if (map['etoro']?.cash_balance !== undefined) {
        setEtoroCashInput(String(map['etoro'].cash_balance));
      }
      if (map['degiro']?.cash_balance !== undefined) {
        setDegiroCashInput(String(map['degiro'].cash_balance));
      }
    } catch (err) {
      console.error('Fout bij ophalen broker instellingen:', err);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchSettings();
      setShowReview(false);
      setPreviewData([]);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const currentSettings = brokerSettings[selectedBroker] || null;

  // Sla eToro API keys op
  const handleSaveEtoro = async (e) => {
    e.preventDefault();
    if (!apiKey.trim() || !userKey.trim()) {
      toast.error('Vul zowel de API-sleutel als de User Key in.');
      return;
    }
    setLoading(true);
    try {
      const res = await http.post('/brokers/credentials', {
        userId: uid,
        brokerName: 'eToro',
        apiKey: apiKey.trim(),
        userKey: userKey.trim()
      });
      toast.success(res.data?.message || 'eToro API sleutels succesvol gekoppeld!');
      setApiKey('');
      setUserKey('');
      await fetchSettings();
    } catch (err) {
      console.error('Fout bij opslaan eToro:', err);
      toast.error(err.response?.data?.message || 'Kon eToro instellingen niet opslaan.');
    } finally {
      setLoading(false);
    }
  };

  // Sla cash saldo direct op
  const handleSaveCash = async (brokerName, cashVal, curr) => {
    if (cashVal === '' || isNaN(parseFloat(cashVal))) {
      toast.error('Vul een geldig cash bedrag in.');
      return;
    }
    setLoading(true);
    try {
      await http.post('/brokers/credentials', {
        userId: uid,
        brokerName,
        cashBalance: parseFloat(cashVal),
        cashCurrency: curr
      });

      // Synchroniseer direct naar AvailableBalances & UI
      try {
        await http.post('/balance/available/auto-sync-brokers', { userId: uid });
        window.dispatchEvent(new Event('availableBalanceUpdated'));
      } catch (e) {
        console.warn('Auto balance sync error:', e);
      }

      toast.success(`${brokerName} cash saldo succesvol bijgewerkt naar ${curr === 'USD' ? '$' : '€'}${parseFloat(cashVal).toFixed(2)}!`);
      await fetchSettings();
      if (onImportSuccess) onImportSuccess();
    } catch (err) {
      console.error('Fout bij opslaan cash saldo:', err);
      toast.error('Kon cash saldo niet opslaan.');
    } finally {
      setLoading(false);
    }
  };

  // Ontkoppel eToro
  const handleDisconnect = async (brokerName) => {
    if (!window.confirm(`Weet je zeker dat je ${brokerName} wilt ontkoppelen?`)) return;
    try {
      await http.delete(`/brokers/credentials/${brokerName}?userId=${uid}`);
      toast.success(`${brokerName} succesvol ontkoppeld.`);
      await fetchSettings();
    } catch (err) {
      console.error('Fout bij ontkoppelen:', err);
      toast.error('Ontkoppelen mislukt.');
    }
  };

  // eToro Direct Sync
  const handleSyncEtoro = async () => {
    setSyncing(true);
    try {
      toast.loading('Bezig met synchroniseren van eToro posities & cash...', { id: 'etoro-sync' });
      const res = await http.post('/brokers/sync-etoro', { userId: uid });
      if (res.data?.status === 'warning') {
        toast(res.data.message, { icon: 'ℹ️', duration: 6000, id: 'etoro-sync' });
      } else {
        toast.success(res.data?.message || 'eToro data succesvol gesynchroniseerd!', { id: 'etoro-sync' });
      }
      await fetchSettings();
      try {
        await http.post('/balance/available/auto-sync-brokers', { userId: uid });
        window.dispatchEvent(new Event('availableBalanceUpdated'));
      } catch (e) {}
      if (onImportSuccess) onImportSuccess();
    } catch (err) {
      console.error('Fout bij sync:', err);
      toast.error(err.response?.data?.message || 'Synchronisatie met eToro mislukt.', { id: 'etoro-sync' });
    } finally {
      setSyncing(false);
    }
  };

  // DeGiro Veilige Eenmalige API Sync (Wachtwoord wordt NOOIT opgeslagen!)
  const handleSyncDegiro = async (e) => {
    if (e) e.preventDefault();
    if (degiroAuthMode === 'credentials' && (!degiroUsername.trim() || !degiroPassword)) {
      toast.error('Vul je DEGIRO gebruikersnaam en wachtwoord in.');
      return;
    }
    if (degiroAuthMode === 'session_id' && !degiroSessionId.trim()) {
      toast.error('Plak je actieve DEGIRO Sessie-ID (JSESSIONID).');
      return;
    }

    setSyncing(true);
    try {
      toast.loading('Veilige eenmalige verbinding maken met DEGIRO...', { id: 'degiro-sync' });
      const payload = degiroAuthMode === 'session_id'
        ? { sessionId: degiroSessionId.trim() }
        : {
            username: degiroUsername.trim(),
            password: degiroPassword,
            twoFactorCode: degiro2faCode.trim()
          };

      const res = await http.post('/brokers/sync-degiro', payload);

      if (res.data?.status === '2fa_required') {
        setDegiroNeeds2fa(true);
        toast(res.data.message || 'Vul je 6-cijferige 2FA-code in.', {
          icon: '🔐',
          duration: 6000,
          id: 'degiro-sync'
        });
        return;
      }

      if (res.data?.status === 'in_app_auth') {
        toast(res.data.message, {
          icon: '📱',
          duration: 8000,
          id: 'degiro-sync'
        });
        return;
      }

      // Wis direct gevoelige gegevens uit het werkgeheugen van de browser!
      setDegiroPassword('');
      setDegiro2faCode('');
      setDegiroSessionId('');
      setDegiroNeeds2fa(false);

      const apiTransactions = Array.isArray(res.data?.transactions) ? res.data.transactions : [];
      if (res.data?.detectedCash) {
        setDetectedCash(res.data.detectedCash);
      } else {
        setDetectedCash(null);
      }

      if (apiTransactions.length === 0 && !res.data?.detectedCash) {
        toast('Geen transacties gevonden op dit DEGIRO account.', { icon: 'ℹ️', id: 'degiro-sync' });
        return;
      }

      // Duplicaatcontrole tegen bestaande transacties (zodat je net als bij CSV eerst kunt controleren)
      const reviewed = apiTransactions.map(row => {
        const rowDateStr = new Date(row.purchase_time).toISOString().split('T')[0];
        const matchingTransactions = (allExistingTransactions || []).filter(t => {
          const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
          return tDateStr === rowDateStr;
        });

        const exactMatch = matchingTransactions.find(t => {
          const sameType = t.transaction_type === row.transaction_type;
          const sameStock = (t.ticker_symbol && row.ticker && t.ticker_symbol.toUpperCase() === row.ticker.toUpperCase()) ||
                            (t.name && row.ticker && t.name.toLowerCase().includes(row.ticker.toLowerCase())) ||
                            (t.isin && row.isin && t.isin === row.isin);
          const sameQty = Math.abs(parseFloat(t.quantity) - parseFloat(row.quantity)) < 0.0001;
          const samePrice = Math.abs(parseFloat(t.price) - parseFloat(row.price)) <= 0.05;

          return sameType && (sameStock || sameQty) && samePrice;
        });

        const isDuplicate = !!exactMatch;

        return {
          ...row,
          user_id: uid,
          _isDuplicate: isDuplicate,
          _duplicateMatch: exactMatch,
          _dayReferences: matchingTransactions,
          _selected: !isDuplicate
        };
      });

      setPreviewData(reviewed);
      setShowReview(true);
      toast.success(res.data?.message || `${reviewed.length} DEGIRO transacties opgehaald!`, { id: 'degiro-sync' });
      await fetchSettings();
    } catch (err) {
      console.error('Fout bij DEGIRO API sync:', err);
      toast.error(err.response?.data?.message || 'Verbinding met DEGIRO mislukt.', { id: 'degiro-sync' });
    } finally {
      setSyncing(false);
    }
  };

  // Helpers voor getallen & datums
  const parseNumber = (val) => {
    if (val === null || val === undefined || val === '') return 0;
    if (typeof val === 'number') return val;
    let s = String(val).trim().replace(/€|\$|\s/g, '');
    if (s.includes('.') && s.includes(',')) {
      if (s.indexOf('.') < s.indexOf(',')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (s.includes(',')) {
      s = s.replace(',', '.');
    }
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  };

  const parseAnyDate = (dateVal, timeStr) => {
    if (!dateVal) return new Date().toISOString();
    if (dateVal instanceof Date) return isNaN(dateVal.getTime()) ? new Date().toISOString() : dateVal.toISOString();
    let str = String(dateVal).trim();
    if (timeStr) str += ' ' + String(timeStr).trim();

    // 1. DD/MM/YYYY of DD-MM-YYYY (met optionele tijd HH:mm:ss of HH:mm)
    const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (dmyMatch) {
      const day = dmyMatch[1].padStart(2, '0');
      const month = dmyMatch[2].padStart(2, '0');
      const year = dmyMatch[3];
      const hour = (dmyMatch[4] || '12').padStart(2, '0');
      const min = (dmyMatch[5] || '00').padStart(2, '0');
      const sec = (dmyMatch[6] || '00').padStart(2, '0');
      return new Date(`${year}-${month}-${day}T${hour}:${min}:${sec}Z`).toISOString();
    }

    // 2. YYYY-MM-DD of YYYY/MM/DD
    const ymdMatch = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (ymdMatch) {
      const year = ymdMatch[1];
      const month = ymdMatch[2].padStart(2, '0');
      const day = ymdMatch[3].padStart(2, '0');
      const hour = (ymdMatch[4] || '12').padStart(2, '0');
      const min = (ymdMatch[5] || '00').padStart(2, '0');
      const sec = (ymdMatch[6] || '00').padStart(2, '0');
      return new Date(`${year}-${month}-${day}T${hour}:${min}:${sec}Z`).toISOString();
    }

    const d = new Date(str);
    return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  };

  const parseDeGiroDate = (dateStr, timeStr) => {
    return parseAnyDate(dateStr, timeStr);
  };

  const parseCSVText = (text) => {
    const lines = text.split(/\r\n|\n/).filter(line => line.trim().length > 0);
    if (lines.length < 2) return [];

    const firstLine = lines[0];
    const commaCount = (firstLine.match(/,/g) || []).length;
    const semiCount = (firstLine.match(/;/g) || []).length;
    const delimiter = semiCount > commaCount ? ';' : ',';

    const parseLine = (line) => {
      const result = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"' || char === "'") {
          inQuotes = !inQuotes;
        } else if (char === delimiter && !inQuotes) {
          result.push(cur.trim().replace(/^["']|["']$/g, ''));
          cur = '';
        } else {
          char !== '\r' && (cur += char);
        }
      }
      result.push(cur.trim().replace(/^["']|["']$/g, ''));
      return result;
    };

    const rawHeaders = parseLine(lines[0]).map(h => h.trim());
    const headers = [];
    rawHeaders.forEach((h, idx) => {
      const prev = (rawHeaders[idx - 1] || '').toLowerCase().trim();
      if (!h && (prev === 'mutatie' || prev === 'change' || prev.startsWith('mutatie') || prev.startsWith('change'))) {
        headers.push('Mutatie_amount');
      } else if (!h && (prev === 'saldo' || prev === 'balance' || prev.startsWith('saldo') || prev.startsWith('balance'))) {
        headers.push('Saldo_amount');
      } else {
        headers.push(h || `col_${idx}`);
      }
    });

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const values = parseLine(lines[i]);
      if (values.length > 1) {
        const row = {};
        headers.forEach((h, idx) => {
          row[h] = values[idx] !== undefined ? values[idx] : '';
        });
        rows.push(row);
      }
    }
    return rows;
  };

  // File Upload Handlers
  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) processFile(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const processFile = (file) => {
    const reader = new FileReader();
    const isCsv = file.name.toLowerCase().endsWith('.csv');

    reader.onload = (e) => {
      try {
        let rows = [];
        let wb = null;

        if (isCsv) {
          const text = e.target.result;
          rows = parseCSVText(text);
          if (rows.length === 0) {
            try {
              wb = XLSX.read(text, { type: 'string' });
              const sheet = wb.Sheets[wb.SheetNames[0]];
              rows = XLSX.utils.sheet_to_json(sheet);
            } catch (err) {}
          }
        } else {
          const data = e.target.result;
          wb = XLSX.read(data, { type: 'binary' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          rows = XLSX.utils.sheet_to_json(sheet);
        }

        if (rows.length === 0 && (!wb || !wb.SheetNames || wb.SheetNames.length === 0)) {
          toast.error('Geen geldige rijen gevonden in dit bestand.');
          return;
        }

        let parsed = [];

        // 1. ETORO EXPORT PARSER (Account Statement Excel / CSV)
        if (selectedBroker === 'etoro' || (wb && wb.SheetNames && wb.SheetNames.some(n => n.toLowerCase().includes('closed') || n.toLowerCase().includes('gesloten') || n.toLowerCase().includes('activit')))) {
          let etoroTrades = [];
          let etoroCashTx = [];
          const seenPositionIds = new Set();

          if (wb && wb.SheetNames && wb.SheetNames.length > 1) {
            // 1. Check sheet "Closed Positions" / "Gesloten posities"
            const closedSheetName = wb.SheetNames.find(n => n.toLowerCase().includes('closed') || n.toLowerCase().includes('gesloten'));
            if (closedSheetName) {
              const closedRows = XLSX.utils.sheet_to_json(wb.Sheets[closedSheetName]);
              closedRows.forEach(r => {
                const posId = String(r['Position ID'] || r['Positie-ID'] || r['Positie ID'] || r['Positie_ID'] || r['ID'] || '').trim();
                if (posId) seenPositionIds.add(posId);

                const action = String(r['Action'] || r['Actie'] || '').trim();
                const isin = String(r['ISIN'] || r['isin'] || '').trim();
                const units = parseNumber(r['Units'] || r['Eenheden'] || r['Aantal']);
                const openRate = parseNumber(r['Open Rate'] || r['Openingskoers'] || r['Open Price']);
                const closeRate = parseNumber(r['Close Rate'] || r['Sluitingskoers'] || r['Close Price']);
                const openDate = r['Open Date'] || r['Openingsdatum'] || r['Open DateTime'];
                const closeDate = r['Close Date'] || r['Sluitingsdatum'] || r['Close DateTime'];
                
                let ticker = action.replace(/^(buy|sell|koop|verkoop)\s+/i, '').replace(/\/(USD|EUR|GBP|CAD|CHF|AUD)$/i, '').trim() || isin || 'Unknown';
                
                if (units > 0 && openRate > 0 && openDate) {
                  etoroTrades.push({
                    ticker: ticker,
                    isin: isin || null,
                    transaction_type: 'BUY',
                    broker_id: 1,
                    _brokerName: 'eToro',
                    import_source: 'etoro_statement',
                    quantity: Math.abs(units),
                    price: Math.abs(openRate),
                    purchase_time: parseAnyDate(openDate),
                    fees: 0,
                    taxes: 0,
                    currency: 'USD',
                    exchange_rate: 1
                  });
                }

                if (units > 0 && closeRate > 0 && closeDate) {
                  etoroTrades.push({
                    ticker: ticker,
                    isin: isin || null,
                    transaction_type: 'SELL',
                    broker_id: 1,
                    _brokerName: 'eToro',
                    import_source: 'etoro_statement',
                    quantity: Math.abs(units),
                    price: Math.abs(closeRate),
                    purchase_time: parseAnyDate(closeDate),
                    fees: parseNumber(r['Spread'] || r['Spreadkosten (USD)'] || 0),
                    taxes: 0,
                    currency: 'USD',
                    exchange_rate: 1
                  });
                }
              });
            }

            // 2. Check optioneel sheet "Open Positions" / "Open posities"
            const openSheetName = wb.SheetNames.find(n => 
              (n.toLowerCase().includes('open') || n.toLowerCase().includes('openings')) && 
              (n.toLowerCase().includes('positie') || n.toLowerCase().includes('position')) && 
              !n.toLowerCase().includes('closed') && !n.toLowerCase().includes('gesloten')
            );
            if (openSheetName) {
              const openRows = XLSX.utils.sheet_to_json(wb.Sheets[openSheetName]);
              openRows.forEach(r => {
                const posId = String(r['Position ID'] || r['Positie-ID'] || r['Positie ID'] || r['Positie_ID'] || r['ID'] || '').trim();
                if (posId) seenPositionIds.add(posId);

                const action = String(r['Action'] || r['Actie'] || '').trim();
                const isin = String(r['ISIN'] || r['isin'] || '').trim();
                const units = parseNumber(r['Units'] || r['Eenheden'] || r['Aantal']);
                const openRate = parseNumber(r['Open Rate'] || r['Openingskoers'] || r['Open Price']);
                const openDate = r['Open Date'] || r['Openingsdatum'] || r['Open DateTime'] || r['Date'] || r['Datum'];
                
                let ticker = action.replace(/^(buy|sell|koop|verkoop)\s+/i, '').replace(/\/(USD|EUR|GBP|CAD|CHF|AUD)$/i, '').trim() || r['Ticker'] || r['Symbol'] || isin || 'Unknown';
                
                if (units > 0 && openRate > 0 && openDate) {
                  etoroTrades.push({
                    ticker: ticker,
                    isin: isin || null,
                    transaction_type: 'BUY',
                    broker_id: 1,
                    _brokerName: 'eToro',
                    import_source: 'etoro_statement',
                    quantity: Math.abs(units),
                    price: Math.abs(openRate),
                    purchase_time: parseAnyDate(openDate),
                    fees: 0,
                    taxes: 0,
                    currency: 'USD',
                    exchange_rate: 1
                  });
                }
              });
            }

            // 3. Check sheet "Account Activity" / "Accountactiviteit"
            const actSheetName = wb.SheetNames.find(n => n.toLowerCase().includes('activity') || n.toLowerCase().includes('activiteit'));
            if (actSheetName) {
              const actRows = XLSX.utils.sheet_to_json(wb.Sheets[actSheetName]);
              actRows.forEach(r => {
                const type = String(r['Type'] || r['Account Balance Type'] || '').toLowerCase();
                const amt = parseNumber(r['Amount'] || r['Bedrag'] || r['Total Amount']);
                const units = parseNumber(r['Units'] || r['Eenheden'] || r['Aantal']);
                const dateStr = r['Date'] || r['Datum'];
                const posId = String(r['Position ID'] || r['Positie-ID'] || r['Positie ID'] || r['Positie_ID'] || r['ID'] || '').trim();
                const detailsRaw = String(r['Details'] || r['Omschrijving'] || '').trim();
                const cleanDetails = detailsRaw.replace(/\/(USD|EUR|GBP|CAD|CHF|AUD)$/i, '').replace(/^-$/, '').trim();

                if (!dateStr) return;

                // A. Positie openen (Kopen) in Accountactiviteit (bv. INTU op 2 okt)
                if (type.includes('positie openen') || type.includes('open position') || type.includes('open trade') || type.includes('positie geopend')) {
                  if (posId && seenPositionIds.has(posId)) return;
                  if (posId) seenPositionIds.add(posId);

                  const rate = units > 0 && amt > 0 ? (amt / units) : parseNumber(r['Open Rate'] || r['Koers'] || r['Open Price'] || 0);
                  if (units > 0 && (rate > 0 || amt > 0)) {
                    etoroTrades.push({
                      ticker: cleanDetails || 'Unknown',
                      isin: String(r['ISIN'] || r['isin'] || '').trim() || null,
                      transaction_type: 'BUY',
                      broker_id: 1,
                      _brokerName: 'eToro',
                      import_source: 'etoro_statement',
                      quantity: Math.abs(units),
                      price: Math.abs(rate),
                      purchase_time: parseAnyDate(dateStr),
                      fees: 0,
                      taxes: 0,
                      currency: 'USD',
                      exchange_rate: 1
                    });
                  }
                }
                // B. Positie sluiten / Winst/verlies van handelstransactie (Verkopen)
                else if (type.includes('positie sluiten') || type.includes('close position') || type.includes('close trade') || type.includes('winst/verlies van hand')) {
                  if (posId && seenPositionIds.has(posId)) return;
                  if (posId) seenPositionIds.add(posId);

                  const rate = units > 0 && amt > 0 ? (amt / units) : parseNumber(r['Close Rate'] || r['Koers'] || 0);
                  if (units > 0 && (rate > 0 || amt > 0)) {
                    etoroTrades.push({
                      ticker: cleanDetails || 'Unknown',
                      isin: String(r['ISIN'] || r['isin'] || '').trim() || null,
                      transaction_type: 'SELL',
                      broker_id: 1,
                      _brokerName: 'eToro',
                      import_source: 'etoro_statement',
                      quantity: Math.abs(units),
                      price: Math.abs(rate),
                      purchase_time: parseAnyDate(dateStr),
                      fees: 0,
                      taxes: 0,
                      currency: 'USD',
                      exchange_rate: 1
                    });
                  }
                }
                // C. Storting
                else if (type.includes('deposit') || type.includes('storting') || type.includes('transfer to trading')) {
                  if (amt === 0) return;
                  etoroCashTx.push({
                    ticker: 'eToro Storting',
                    aandeel_id: null,
                    isin: null,
                    transaction_type: 'DEPOSIT',
                    broker_id: 1,
                    _brokerName: 'eToro',
                    import_source: 'etoro_statement',
                    quantity: Math.abs(amt),
                    price: 1,
                    purchase_time: parseAnyDate(dateStr),
                    fees: 0,
                    taxes: 0,
                    currency: 'USD',
                    exchange_rate: 1
                  });
                }
                // D. Opname
                else if (type.includes('withdraw') || type.includes('opname')) {
                  if (amt === 0) return;
                  etoroCashTx.push({
                    ticker: 'eToro Opname',
                    aandeel_id: null,
                    isin: null,
                    transaction_type: 'WITHDRAWAL',
                    broker_id: 1,
                    _brokerName: 'eToro',
                    import_source: 'etoro_statement',
                    quantity: Math.abs(amt),
                    price: 1,
                    purchase_time: parseAnyDate(dateStr),
                    fees: 0,
                    taxes: 0,
                    currency: 'USD',
                    exchange_rate: 1
                  });
                }
                // E. Rente
                else if (type.includes('rente') || type.includes('interest')) {
                  if (amt === 0) return;
                  etoroCashTx.push({
                    ticker: 'eToro Rente',
                    aandeel_id: null,
                    isin: null,
                    transaction_type: 'INTEREST',
                    broker_id: 1,
                    _brokerName: 'eToro',
                    import_source: 'etoro_statement',
                    quantity: Math.abs(amt),
                    price: 1,
                    purchase_time: parseAnyDate(dateStr),
                    fees: 0,
                    taxes: 0,
                    currency: 'USD',
                    exchange_rate: 1
                  });
                }
                // F. Dividend
                else if (type.includes('dividend')) {
                  if (amt === 0) return;
                  etoroCashTx.push({
                    ticker: cleanDetails ? `Dividend ${cleanDetails}` : 'eToro Dividend',
                    aandeel_id: null,
                    isin: null,
                    transaction_type: 'DIVIDEND',
                    broker_id: 1,
                    _brokerName: 'eToro',
                    import_source: 'etoro_statement',
                    quantity: Math.abs(amt),
                    price: 1,
                    purchase_time: parseAnyDate(dateStr),
                    fees: 0,
                    taxes: 0,
                    currency: 'USD',
                    exchange_rate: 1
                  });
                }
              });

              // Detecteer actueel eToro Cash Saldo (Saldo van de meest recente activiteit)
              let latestCash = null;
              for (let i = actRows.length - 1; i >= 0; i--) {
                const s = parseNumber(actRows[i]['Saldo'] || actRows[i]['Balance']);
                if (!isNaN(s) && actRows[i]['Saldo'] !== undefined && actRows[i]['Saldo'] !== '-' && actRows[i]['Saldo'] !== '') {
                  latestCash = s;
                  break;
                }
              }
              if (latestCash !== null) {
                setDetectedCash({ amount: latestCash, currency: 'USD', broker: 'eToro' });
              } else {
                setDetectedCash(null);
              }
            }

            parsed = [...etoroTrades, ...etoroCashTx];
          } else {
            // Als CSV formaat
            parsed = rows.map(r => {
              const action = String(r['Action'] || r['Actie'] || r['Type'] || '').trim();
              const isin = String(r['ISIN'] || r['isin'] || '').trim();
              const units = parseNumber(r['Units'] || r['Eenheden'] || r['Quantity'] || r['Aantal']);
              const openRate = parseNumber(r['Open Rate'] || r['Openingskoers'] || r['Price'] || r['Koers']);
              const openDate = r['Open Date'] || r['Openingsdatum'] || r['Date'] || r['Datum'];
              const ticker = action.replace(/^(buy|sell|koop|verkoop)\s+/i, '').trim() || r['Ticker'] || r['Symbol'] || isin;

              if (!ticker || units === 0) return null;
              return {
                ticker: ticker,
                isin: isin || null,
                transaction_type: action.toLowerCase().startsWith('sell') || action.toLowerCase().startsWith('verkoop') ? 'SELL' : 'BUY',
                broker_id: 1,
                _brokerName: 'eToro',
                import_source: 'etoro_statement',
                quantity: Math.abs(units),
                price: Math.abs(openRate),
                purchase_time: parseAnyDate(openDate),
                fees: 0,
                taxes: 0,
                currency: 'USD',
                exchange_rate: 1
              };
            }).filter(Boolean);
          }

        } else if (selectedBroker === 'degiro') {
          // DeGiro Transacties (`Transactions.csv`) of Rekeningoverzicht (`Account.csv`)
          const firstRow = rows[0] || {};
          const isTransactionsFile = Object.keys(firstRow).some(k => k.toLowerCase().includes('aantal') || k.toLowerCase().includes('koers') || k.toLowerCase().includes('beurs'));

          if (isTransactionsFile) {
            parsed = rows.map(r => {
              const product = r['Product'] || r['Product '] || r['Omschrijving'] || r['Description'] || '';
              const isin = r['ISIN'] || r['isin'] || '';
              const rawQty = parseNumber(r['Aantal'] || r['Quantity'] || r['Aantal/Nominaal']);
              const rawPrice = parseNumber(r['Koers'] || r['Price']);
              const rawFees = Math.abs(parseNumber(r['Transactiekosten en/of kosten van derden'] || r['Transactiekosten'] || r['Fees'] || r['Kosten']));
              const dateStr = r['Datum'] || r['Date'];
              const timeStr = r['Tijd'] || r['Time'];

              if (!product && !isin) return null;
              if (rawQty === 0) return null;

              const cleanIsin = String(isin || '').trim().toUpperCase();
              const isUsAsset = cleanIsin.startsWith('US') || (!product.includes('.DE') && !product.includes('.AS') && !product.includes('.PA') && !product.includes('.BR') && !product.includes('.TO'));
              const rawCurrency = r['FX'] || r['Valuta'] || (isUsAsset ? 'USD' : 'EUR');

              return {
                ticker: product || isin,
                isin: String(isin).trim().toUpperCase(),
                transaction_type: rawQty < 0 ? 'SELL' : 'BUY',
                broker_id: 2,
                _brokerName: 'DeGiro',
                import_source: 'degiro_upload',
                quantity: Math.abs(rawQty),
                price: Math.abs(rawPrice),
                purchase_time: parseDeGiroDate(dateStr, timeStr),
                fees: rawFees,
                taxes: 0,
                currency: rawCurrency,
                exchange_rate: parseNumber(r['Wisselkoers'] || r['FX Rate']) || 1
              };
            }).filter(Boolean);

          } else {
            const grouped = {};
            const cashTransactions = [];

            rows.forEach(row => {
              const orderId = row['Order Id'] || row['Order ID'] || row['Order-ID'] || row['OrderId'] || '';
              const desc = String(row['Omschrijving'] || row['Description'] || '').toLowerCase();
              const mutatieAmtStr = row['Mutatie_amount'] || row['Change_amount'] || row['Mutatie'] || row['Change'] || row['Bedrag'] || row['Amount'] || '';
              const mutatie = parseNumber(mutatieAmtStr);
              const dateStr = row['Datum'] || row['Date'] || '';
              const timeStr = row['Tijd'] || row['Time'] || '';
              const isin = row['ISIN'] ? String(row['ISIN']).trim().toUpperCase() : '';
              const product = row['Product'] || row['Product '] || isin || '';
              const currency = row['FX'] || (row['Mutatie'] && isNaN(parseNumber(row['Mutatie'])) ? row['Mutatie'] : 'EUR') || 'EUR';

              if (!dateStr || mutatie === 0) return;

              if (desc.includes('cash sweep') || desc.includes('geldrekening bij flatex') || desc.includes('valuta creditering') || desc.includes('valuta debitering')) {
                return;
              }

              const isTrade = desc.startsWith('koop') || desc.startsWith('verkoop') || desc.includes('aankoop') || desc.startsWith('buy') || desc.startsWith('sell');
              const isFeeOrTax = desc.includes('belasting') || desc.includes('tax') || desc.includes('kosten') || desc.includes('transactiekosten') || desc.includes('courtage') || desc.includes('fee');
              const isFlatexOrDeposit = desc.includes('flatex deposit') || desc.includes('storting') || desc.includes('ideal') || desc.includes('deposit') || desc.includes('overboeking');
              const isWithdrawal = desc.includes('terugstorting') || desc.includes('opname') || desc.includes('withdrawal');
              const isDiv = desc.includes('dividend') && !desc.includes('belasting') && !desc.includes('tax');

              if (isTrade || (orderId && !isFlatexOrDeposit && !isWithdrawal && !isDiv)) {
                const grpId = orderId || `GEN_${dateStr}_${timeStr}`;
                if (!grouped[grpId]) {
                  grouped[grpId] = { main: null, fees: 0, taxes: 0, type: 'BUY', qty: 0, price: 0 };
                }

                if (isTrade) {
                  grouped[grpId].main = row;
                  grouped[grpId].type = (desc.startsWith('koop') || desc.includes('aankoop') || desc.startsWith('buy')) ? 'BUY' : 'SELL';
                  
                  const match = desc.match(/(koop|verkoop|aankoop|buy|sell)\s+([\d,.]+)\s+@\s+([\d,.]+)/i);
                  if (match) {
                    grouped[grpId].qty = parseNumber(match[2]);
                    grouped[grpId].price = parseNumber(match[3]);
                  }
                } else if (desc.includes('belasting') || desc.includes('tax')) {
                  grouped[grpId].taxes += Math.abs(mutatie);
                } else if (isFeeOrTax) {
                  grouped[grpId].fees += Math.abs(mutatie);
                }
              } else if (isDiv) {
                cashTransactions.push({
                  ticker: product || 'Dividend',
                  aandeel_id: null,
                  isin: isin || null,
                  transaction_type: 'DIVIDEND',
                  broker_id: 2,
                  _brokerName: 'DeGiro',
                  import_source: 'degiro_upload',
                  quantity: Math.abs(mutatie),
                  price: 1,
                  purchase_time: parseDeGiroDate(dateStr, timeStr),
                  fees: 0,
                  taxes: 0,
                  currency: currency,
                  exchange_rate: 1
                });
              } else if (isFlatexOrDeposit || mutatie > 0) {
                let depositTitle = 'Storting (Bank)';
                if (desc.includes('flatex')) depositTitle = 'Flatex Deposit';
                else if (desc.includes('ideal')) depositTitle = 'iDEAL Storting';

                cashTransactions.push({
                  ticker: depositTitle,
                  aandeel_id: null,
                  isin: null,
                  transaction_type: 'DEPOSIT',
                  broker_id: 2,
                  _brokerName: 'DeGiro',
                  import_source: 'degiro_upload',
                  quantity: Math.abs(mutatie),
                  price: 1,
                  purchase_time: parseDeGiroDate(dateStr, timeStr),
                  fees: 0,
                  taxes: 0,
                  currency: currency,
                  exchange_rate: 1
                });
              } else if (isWithdrawal || mutatie < 0) {
                cashTransactions.push({
                  ticker: 'Opname / Terugstorting',
                  aandeel_id: null,
                  isin: null,
                  transaction_type: 'WITHDRAWAL',
                  broker_id: 2,
                  _brokerName: 'DeGiro',
                  import_source: 'degiro_upload',
                  quantity: Math.abs(mutatie),
                  price: 1,
                  purchase_time: parseDeGiroDate(dateStr, timeStr),
                  fees: 0,
                  taxes: 0,
                  currency: currency,
                  exchange_rate: 1
                });
              }
            });

            const tradeTransactions = Object.values(grouped).filter(g => g.main && g.qty > 0).map(g => {
              const r = g.main;
              const product = r['Product'] || r['Product '] || r['ISIN'] || '';
              const isin = r['ISIN'] || '';

              const cleanIsin = String(isin || '').trim().toUpperCase();
              const isUsAsset = cleanIsin.startsWith('US') || (!product.includes('.DE') && !product.includes('.AS') && !product.includes('.PA') && !product.includes('.BR') && !product.includes('.TO'));
              const rawCurrency = r['FX'] || r['Valuta'] || (isUsAsset ? 'USD' : (r['Mutatie'] && isNaN(parseNumber(r['Mutatie'])) ? r['Mutatie'] : 'EUR')) || 'EUR';

              return {
                ticker: product || isin,
                isin: String(isin).trim().toUpperCase(),
                transaction_type: g.type,
                broker_id: 2,
                _brokerName: 'DeGiro',
                import_source: 'degiro_upload',
                quantity: g.qty,
                price: g.price,
                purchase_time: parseDeGiroDate(r['Datum'] || r['Date'], r['Tijd'] || r['Time']),
                fees: g.fees,
                taxes: g.taxes,
                currency: rawCurrency,
                exchange_rate: 1
              };
            });

            parsed = [...tradeTransactions, ...cashTransactions];
          }

        } else {
          // Universeel PortfolioVR Template & generieke CSV/Excel (werkt voor Bolero, Saxo, Trade Republic, T212, IBKR, etc.)
          parsed = rows.map(r => {
            const rawType = String(r['Type'] || r['Action'] || r['Actie'] || 'BUY').trim().toUpperCase();
            const isCashTx = rawType === 'DEPOSIT' || rawType === 'WITHDRAWAL';
            const ticker = r['Ticker'] || r['Symbol'] || r['Aandeel'] || r['Product'] || (isCashTx ? 'CASH' : '');
            const isin = r['ISIN'] || null;
            const qty = parseNumber(r['Quantity'] || r['Shares'] || r['Aantal'] || (isCashTx ? (r['Bedrag'] || r['Amount']) : 0));
            const price = isCashTx ? 1 : parseNumber(r['Price'] || r['Cost Per Share'] || r['Prijs'] || 0);
            if (!ticker && !isin && !isCashTx) return null;

            const brokerName = String(r['Broker'] || r['Platform'] || (selectedBroker === 'template' ? 'Overige Broker' : selectedBroker)).trim();
            return {
              ticker: ticker || isin || 'CASH',
              isin: isin ? String(isin).trim().toUpperCase() : null,
              transaction_type: rawType,
              broker_id: 1,
              _brokerName: brokerName,
              import_source: 'template_upload',
              quantity: Math.abs(qty),
              price: Math.abs(price),
              purchase_time: parseAnyDate(r['Date'] || r['Datum']),
              fees: parseNumber(r['Fees'] || r['Commission'] || r['Kosten'] || 0),
              taxes: parseNumber(r['Tax'] || r['Taxes'] || r['Belasting'] || 0),
              currency: String(r['Currency'] || r['Valuta'] || 'EUR').trim().toUpperCase(),
              exchange_rate: parseNumber(r['Exchange Rate'] || r['Wisselkoers'] || 1) || 1
            };
          }).filter(Boolean);
        }

        if (parsed.length === 0) {
          toast.error('Geen geldige transacties kunnen herkennen in dit bestand.');
          return;
        }

        // Duplicaatcontrole tegen bestaande transacties
        const reviewed = parsed.map(row => {
          const rowDateStr = new Date(row.purchase_time).toISOString().split('T')[0];
          const matchingTransactions = (allExistingTransactions || []).filter(t => {
            const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
            return tDateStr === rowDateStr;
          });

          const exactMatch = matchingTransactions.find(t => {
            const sameType = t.transaction_type === row.transaction_type;
            const sameStock = (t.ticker_symbol && row.ticker && t.ticker_symbol.toUpperCase() === row.ticker.toUpperCase()) ||
                              (t.name && row.ticker && t.name.toLowerCase().includes(row.ticker.toLowerCase())) ||
                              (t.isin && row.isin && t.isin === row.isin);
            const sameQty = Math.abs(parseFloat(t.quantity) - parseFloat(row.quantity)) < 0.0001;
            const samePrice = Math.abs(parseFloat(t.price) - parseFloat(row.price)) <= 0.05;

            return sameType && (sameStock || sameQty) && samePrice;
          });

          const isDuplicate = !!exactMatch;

          return {
            ...row,
            user_id: uid,
            _isDuplicate: isDuplicate,
            _duplicateMatch: exactMatch,
            _dayReferences: matchingTransactions,
            _selected: !isDuplicate
          };
        });

        setPreviewData(reviewed);
        setShowReview(true);
        toast.success(`${reviewed.length} transacties ingelezen!`);

      } catch (err) {
        console.error('Fout bij verwerken bestand:', err);
        toast.error('Fout bij inlezen van bestand: ' + err.message);
      }
    };

    if (isCsv) {
      reader.readAsText(file);
    } else {
      reader.readAsBinaryString(file);
    }
  };

  const toggleRow = (index) => {
    const updated = [...previewData];
    updated[index]._selected = !updated[index]._selected;
    setPreviewData(updated);
  };

  const selectOnlyNew = () => {
    setPreviewData(previewData.map(r => ({ ...r, _selected: !r._isDuplicate })));
  };

  const selectAll = (val) => {
    setPreviewData(previewData.map(r => ({ ...r, _selected: val })));
  };

  const handleConfirmImport = async () => {
    const toImport = previewData.filter(r => r._selected);
    if (toImport.length === 0 && !detectedCash) {
      toast.error('Geen transacties geselecteerd om toe te voegen.');
      return;
    }

    setLoading(true);
    try {
      // 1. Voeg geselecteerde transacties toe
      if (toImport.length > 0) {
        const res = await http.post('/portfolio/addMultipleTransactions', { transactions: toImport });
        toast.success(res.data?.message || 'Transacties succesvol geïmporteerd!');
      }

      // 2. Synchroniseer gedetecteerd eToro of DeGiro cash saldo direct
      if (detectedCash && detectedCash.amount !== undefined && !isNaN(detectedCash.amount)) {
        try {
          const cashCurr = detectedCash.currency || (selectedBroker === 'etoro' ? 'USD' : 'EUR');
          const cashSym = cashCurr === 'USD' ? '$' : '€';
          await http.post('/brokers/cash', {
            brokerName: detectedCash.broker || (selectedBroker === 'etoro' ? 'eToro' : 'Degiro'),
            cashBalance: detectedCash.amount,
            cashCurrency: cashCurr
          });
          toast.success(`Cash saldo bijgewerkt naar ${cashSym} ${detectedCash.amount.toFixed(2)}!`);
        } catch (cashErr) {
          console.warn('Kon cash saldo niet automatisch opslaan:', cashErr);
        }
      }

      // 3. Synchroniseer altijd automatisch AvailableBalances en meld aan UI
      try {
        await http.post('/balance/available/auto-sync-brokers', { userId: uid });
        window.dispatchEvent(new Event('availableBalanceUpdated'));
      } catch (syncErr) {
        console.warn('Auto sync balance error:', syncErr);
      }

      setShowReview(false);
      onClose();
      if (onImportSuccess) onImportSuccess();
      window.dispatchEvent(new Event('availableBalanceUpdated'));
    } catch (err) {
      console.error('Fout bij definitief importeren:', err);
      toast.error(err.response?.data?.message || 'Serverfout bij importeren van transacties.');
    } finally {
      setLoading(false);
    }
  };

  const duplicatesCount = previewData.filter(r => r._isDuplicate).length;
  const newCount = previewData.filter(r => !r._isDuplicate).length;

  return (
    <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
      <div className="bg-white rounded-3xl shadow-2xl border border-gray-100 w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Modal Header */}
        <div className="p-6 border-b border-gray-100 flex items-center justify-between bg-slate-50/60">
          <div>
            <h2 className="text-xl font-black text-gray-900 flex items-center gap-2">
              <i className="ph-fill ph-plug-charging text-indigo-600"></i>
              Kies je broker & Synchronisatie
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Rekeningoverzicht, bestand of live API — wij zetten al je trades en cash exact klaar.
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-gray-200/80 hover:bg-gray-300 text-gray-700 flex items-center justify-center transition-colors"
          >
            <i className="ph-bold ph-x text-lg"></i>
          </button>
        </div>

        {/* Broker Tabs (Calm FinTech Emerald: 3 eerlijke, duidelijke keuzes) */}
        <div className="px-6 pt-3.5 pb-3 border-b border-slate-100 flex items-center gap-2 overflow-x-auto bg-white scrollbar-none">
          {BROKERS.map(b => (
            <button
              key={b.id}
              onClick={() => { setSelectedBroker(b.id); setShowReview(false); }}
              className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex items-center gap-2 border ${
                selectedBroker === b.id
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                  : 'bg-[#F7F8FA] hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              <i className={`ph-bold ${b.icon} text-sm`}></i>
              <span>{b.name}</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-semibold hidden sm:inline ${
                selectedBroker === b.id ? 'bg-white/20 text-white' : 'bg-white text-slate-500 border border-slate-200'
              }`}>
                {b.badge}
              </span>
            </button>
          ))}
        </div>

        {/* Rustige, compacte status- en duplicaatfilter balk */}
        <div className="px-6 py-2.5 bg-[#F7F8FA] border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <i className="ph-fill ph-shield-check text-emerald-600 text-base shrink-0"></i>
            <span>
              <strong>Slimme duplicaatfilter actief:</strong> Upload gerust een volledige export of overlappende periode — bekende transacties worden automatisch overgeslagen.
            </span>
          </div>
          <span className="text-[11px] font-bold text-slate-500 tabular-nums shrink-0">
            {syncMeta?.overallTotalTx || allExistingTransactions?.length || 0} transacties in grootboek
          </span>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1">
          
          {/* WEERGAVE 1: PRE-IMPORT DUPLICAAT REVIEW SCHERM */}
          {showReview ? (
            <div className="space-y-4">
              
              {/* Gedetecteerd Actueel Saldo Banner */}
              {detectedCash && (
                <div className="p-3.5 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 rounded-2xl border border-emerald-200 flex items-center justify-between text-xs text-emerald-950 font-bold shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 h-7 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black text-sm shadow-xs">
                      {detectedCash.currency === 'EUR' ? '€' : '$'}
                    </span>
                    <div>
                      <span>
                        Gedetecteerd actueel {detectedCash.broker || 'Broker'} Cash Saldo:{' '}
                        <strong className="text-emerald-900 text-sm font-black">
                          {detectedCash.currency === 'EUR' ? '€' : '$'} {detectedCash.amount.toFixed(2)}
                        </strong>
                      </span>
                      <p className="text-[11px] text-emerald-700 font-normal">Wordt bij bevestigen direct doorgerekend naar je Vrije Cash & Strategie-advies.</p>
                    </div>
                  </div>
                  <span className="text-[11px] text-emerald-800 bg-white px-2.5 py-1 rounded-lg border border-emerald-200 font-bold">
                    Automatisch bijwerken ✓
                  </span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-indigo-50/60 rounded-2xl border border-indigo-100">
                <div>
                  <h3 className="text-base font-extrabold text-indigo-950">
                    Controleer Import ({previewData.length} transacties)
                  </h3>
                  <p className="text-xs text-indigo-700">
                    Duplicaten zijn automatisch herkend en standaard uitgevinkt zodat je database schoon blijft.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-lg">
                    🟢 {newCount} Nieuw
                  </span>
                  {duplicatesCount > 0 && (
                    <span className="px-2.5 py-1 bg-rose-100 text-rose-800 rounded-lg">
                      🔴 {duplicatesCount} Reeds in DB (Overgeslagen)
                    </span>
                  )}
                  <div className="flex items-center gap-1 border-l border-indigo-200 pl-2">
                    <button
                      type="button"
                      onClick={selectOnlyNew}
                      className="px-2 py-1 bg-white hover:bg-indigo-100 text-indigo-800 rounded border border-indigo-200 text-[11px] font-semibold transition-colors"
                      title="Vink alleen nieuwe transacties en stortingen aan"
                    >
                      Alleen Nieuw
                    </button>
                    <button
                      type="button"
                      onClick={() => selectAll(true)}
                      className="px-2 py-1 bg-white hover:bg-gray-100 text-gray-700 rounded border border-gray-200 text-[11px] font-semibold transition-colors"
                    >
                      Alles
                    </button>
                    <button
                      type="button"
                      onClick={() => selectAll(false)}
                      className="px-2 py-1 bg-white hover:bg-gray-100 text-gray-700 rounded border border-gray-200 text-[11px] font-semibold transition-colors"
                    >
                      Niets
                    </button>
                  </div>
                </div>
              </div>

              {/* Tabel met rijen */}
              <div className="border border-gray-200 rounded-2xl overflow-hidden max-h-72 overflow-y-auto text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-gray-500 font-bold uppercase tracking-wider sticky top-0 border-b border-gray-200">
                    <tr>
                      <th className="py-2.5 px-3 text-center">Import</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Datum</th>
                      <th className="py-2.5 px-3">Aandeel / ISIN</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3 text-right">Aantal</th>
                      <th className="py-2.5 px-3 text-right">Koers</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {previewData.map((row, idx) => (
                      <tr key={idx} className={row._isDuplicate ? 'bg-rose-50/50' : 'hover:bg-gray-50'}>
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={row._selected}
                            onChange={() => toggleRow(idx)}
                            className="w-4 h-4 text-indigo-600 rounded"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-bold">
                          {row._isDuplicate ? (
                            <span className="px-2 py-0.5 bg-rose-100 text-rose-800 rounded text-[10px]">
                              Reeds in DB
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded text-[10px]">
                              Nieuw
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-gray-600">
                          {new Date(row.purchase_time).toLocaleDateString('nl-BE')}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-gray-900">
                          {row.ticker}
                          {row.isin && <span className="text-[10px] text-gray-400 block font-normal">{row.isin}</span>}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`px-2 py-0.5 rounded font-black text-[10px] ${
                            row.transaction_type === 'BUY' ? 'bg-emerald-100 text-emerald-800' :
                            row.transaction_type === 'SELL' ? 'bg-rose-100 text-rose-800' :
                            row.transaction_type === 'DEPOSIT' ? 'bg-blue-100 text-blue-800' :
                            row.transaction_type === 'WITHDRAWAL' ? 'bg-amber-100 text-amber-800' :
                            'bg-purple-100 text-purple-800'
                          }`}>
                            {row.transaction_type}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-gray-800">
                          {row.transaction_type === 'DEPOSIT' || row.transaction_type === 'WITHDRAWAL' || row.transaction_type === 'DIVIDEND'
                            ? `${row.currency === 'USD' ? '$' : '€'}${Number(row.quantity || 0).toFixed(2)}`
                            : row.quantity}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-gray-900">
                          {row.transaction_type === 'DEPOSIT' || row.transaction_type === 'WITHDRAWAL' || row.transaction_type === 'DIVIDEND'
                            ? '-'
                            : `${row.currency === 'USD' ? '$' : '€'}${Number(row.price || 0).toFixed(2)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  onClick={() => setShowReview(false)}
                  className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-xs"
                >
                  Terug
                </button>
                <button
                  onClick={handleConfirmImport}
                  disabled={loading}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm text-xs transition-all disabled:opacity-50"
                >
                  {loading ? 'Bezig met importeren...' : `Bevestig Import (${previewData.filter(r => r._selected).length} transacties)`}
                </button>
              </div>
            </div>

          ) : selectedBroker === 'etoro' ? (
            /* WEERGAVE 2: ETORO REKENINGOVERZICHT & API KOPPELING */
            <div className="max-w-2xl mx-auto space-y-6">
              
              {/* eToro Data Status Info */}
              <div className="p-4 bg-white rounded-2xl border border-gray-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-lg font-bold">
                    <i className="ph-bold ph-clock-counter-clockwise"></i>
                  </span>
                  <div>
                    <span className="text-gray-500 block text-[11px] font-medium">Laatste import / upload eToro:</span>
                    <strong className="text-gray-900 font-bold">
                      {brokerSettings['etoro']?.latest_imported_at ? formatDateFull(brokerSettings['etoro'].latest_imported_at) : 'Nog geen export geüpload'}
                    </strong>
                    {brokerSettings['etoro']?.latest_imported_at && (
                      <span className="text-gray-400 text-[11px] ml-1.5 font-normal">({formatTimeAgo(brokerSettings['etoro'].latest_imported_at)})</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-4 text-[11px]">
                  <div>
                    <span className="text-gray-400 block">Meest recente transactie:</span>
                    <span className="font-bold text-gray-800">
                      {brokerSettings['etoro']?.latest_trade_date ? formatDateShort(brokerSettings['etoro'].latest_trade_date) : '-'}
                    </span>
                  </div>
                  <div className="border-l border-gray-200 pl-3">
                    <span className="text-gray-400 block">Transacties in DB:</span>
                    <span className="font-bold text-indigo-600">
                      {brokerSettings['etoro']?.tx_count || 0}
                    </span>
                  </div>
                </div>
              </div>

              {/* 1. DIRECTE CASH SALDO AANPASSING */}
              <div className="p-5 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 rounded-3xl border border-emerald-200 shadow-2xs space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center text-lg font-black">
                      $
                    </span>
                    <div>
                      <h3 className="text-sm font-black text-emerald-950">eToro Vrije Cash Aanpassen</h3>
                      <p className="text-[11px] text-emerald-700">Pas direct je actuele cash saldo aan na recente aan- of verkopen.</p>
                    </div>
                  </div>
                  <span className="text-xs font-bold text-emerald-900 bg-white px-2.5 py-1 rounded-lg border border-emerald-200 tabular-nums">
                    Huidig: ${brokerSettings['etoro']?.cash_balance ? parseFloat(brokerSettings['etoro'].cash_balance).toFixed(2) : '0.00'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-bold text-sm">$</span>
                    <input
                      type="number"
                      step="0.01"
                      value={etoroCashInput}
                      onChange={(e) => setEtoroCashInput(e.target.value)}
                      placeholder="bijv. 150.00"
                      className="w-full pl-7 pr-3 py-2 bg-white border border-emerald-300 rounded-xl text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSaveCash('eToro', etoroCashInput, 'USD')}
                    disabled={loading}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl shadow-xs text-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <i className="ph-bold ph-floppy-disk text-sm"></i>
                    Cash Opslaan
                  </button>
                </div>
              </div>

              {/* 2. REKENINGOVERZICHT UPLOAD (AANBEVOLEN VOOR ETORO) */}
              <div className="p-6 bg-slate-50/80 rounded-3xl border border-gray-200 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
                      <i className="ph-fill ph-file-arrow-up text-indigo-600"></i>
                      eToro Rekeningoverzicht (.xlsx of .csv) Uploaden
                    </h3>
                    <p className="text-xs text-gray-500">
                      Importeert al je recente trades, stortingen en winsten 100% exact in het grootboek.
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 bg-indigo-100 text-indigo-800 text-[10px] font-bold rounded-full">
                    Aanbevolen
                  </span>
                </div>

                {/* Drag & drop zone */}
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  className={`p-6 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center space-y-3 ${
                    dragActive ? 'border-indigo-600 bg-indigo-50/50' : 'border-gray-300 bg-white hover:bg-gray-50'
                  }`}
                >
                  <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center text-xl">
                    <i className="ph-bold ph-upload-simple"></i>
                  </div>
                  <div className="text-center">
                    <div className="font-bold text-gray-800 text-xs">Sleep je eToro Account Statement hierheen</div>
                    <div className="text-[11px] text-gray-400 mt-0.5">Ondersteunt .xlsx en .csv exports uit eToro</div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv, .xlsx, .xls"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-sm transition-all flex items-center gap-1.5"
                  >
                    <i className="ph-bold ph-folder-open"></i>
                    Kies eToro Bestand
                  </button>
                </div>

                <div className="p-3 bg-white rounded-xl border border-gray-200 text-[11px] text-gray-600 space-y-1">
                  <div className="font-bold text-gray-800">Hoe download je dit uit eToro?</div>
                  <div className="text-gray-500">
                    1. Ga in eToro naar <strong>Portfolio → Geschiedenis (klokje)</strong>.<br />
                    2. Klik rechtsboven op het <strong>tandwiel ⚙️ → Rekeningoverzicht (Account Statement)</strong>.<br />
                    3. Kies de gewenste periode en download als <strong>Excel (.xlsx)</strong>.
                  </div>
                </div>
              </div>

              {/* 3. API KOPPELING (beschikbaar via rol-privilege canUseBrokerApiSync; PRO-melding enkel als Premium actief is) */}
              {showProApiTeaser && (
                <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 flex items-start gap-3 text-xs text-amber-950">
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300 shrink-0 mt-0.5">
                    🔒 PRO
                  </span>
                  <div>
                    <div className="font-bold">Automatische eToro API-koppeling (Premium)</div>
                    <p className="text-[11px] text-amber-900/80 mt-0.5 leading-relaxed">
                      In de gratis versie kun je altijd onbeperkt je eToro Excel-rekeningoverzicht hierboven uploaden of transacties handmatig toevoegen. Met Premium synchroniseert je eToro-account automatisch via een API-sleutel.
                    </p>
                  </div>
                </div>
              )}
              {canUseBrokerApi && (
              <div className="p-6 bg-white rounded-3xl border border-gray-200 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
                      <i className="ph-fill ph-plug text-slate-700"></i>
                      eToro API Sleutels Koppeling
                    </h3>
                    <p className="text-xs text-gray-500">
                      Directe synchronisatie via de eToro Open API.
                    </p>
                  </div>
                  {currentSettings?.api_key_masked && (
                    <button
                      onClick={handleSyncEtoro}
                      disabled={syncing}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <i className={`ph-bold ph-arrows-clockwise ${syncing ? 'animate-spin' : ''}`}></i>
                      {syncing ? 'Bezig...' : 'Nu ophalen'}
                    </button>
                  )}
                </div>

                {currentSettings?.api_key_masked && (
                  <div className="p-3 bg-slate-50 rounded-xl border border-gray-200 flex items-center justify-between text-xs">
                    <span className="text-gray-600">Gekoppelde sleutel: <strong>{currentSettings.api_key_masked}</strong></span>
                    <button
                      onClick={() => handleDisconnect('eToro')}
                      className="text-rose-600 hover:text-rose-700 font-bold text-xs"
                    >
                      Ontkoppelen
                    </button>
                  </div>
                )}

                <form onSubmit={handleSaveEtoro} className="space-y-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-black text-gray-600 uppercase tracking-wider mb-1">
                      API-SLEUTEL
                    </label>
                    <input
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Plak hier je eToro API sleutel"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-black text-gray-600 uppercase tracking-wider mb-1">
                      USER KEY
                    </label>
                    <input
                      type="password"
                      value={userKey}
                      onChange={(e) => setUserKey(e.target.value)}
                      placeholder="Plak hier je eToro User key"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl shadow-xs text-xs transition-all disabled:opacity-50"
                  >
                    {loading ? 'Bezig...' : 'Sleutels Opslaan'}
                  </button>
                </form>
              </div>
              )}

            </div>

          ) : selectedBroker === 'degiro' ? (
            /* WEERGAVE 3: DEGIRO MET CASH SALDO EN BESTANDSUPLOAD */
            <div className="max-w-2xl mx-auto space-y-6">
              
              {/* DeGiro Data Status Info */}
              <div className="p-4 bg-white rounded-2xl border border-gray-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center text-lg font-bold">
                    <i className="ph-bold ph-clock-counter-clockwise"></i>
                  </span>
                  <div>
                    <span className="text-gray-500 block text-[11px] font-medium">Laatste import / upload DeGiro:</span>
                    <strong className="text-gray-900 font-bold">
                      {brokerSettings['degiro']?.latest_imported_at ? formatDateFull(brokerSettings['degiro'].latest_imported_at) : 'Nog geen export geüpload'}
                    </strong>
                    {brokerSettings['degiro']?.latest_imported_at && (
                      <span className="text-gray-400 text-[11px] ml-1.5 font-normal">({formatTimeAgo(brokerSettings['degiro'].latest_imported_at)})</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-4 text-[11px]">
                  <div>
                    <span className="text-gray-400 block">Meest recente transactie:</span>
                    <span className="font-bold text-gray-800">
                      {brokerSettings['degiro']?.latest_trade_date ? formatDateShort(brokerSettings['degiro'].latest_trade_date) : '-'}
                    </span>
                  </div>
                  <div className="border-l border-gray-200 pl-3">
                    <span className="text-gray-400 block">Transacties in DB:</span>
                    <span className="font-bold text-indigo-600">
                      {brokerSettings['degiro']?.tx_count || 0}
                    </span>
                  </div>
                </div>
              </div>

              {/* Directe DeGiro Cash Saldo Aanpassing & Live API (PRO-melding enkel als Premium actief is) */}
              {showProApiTeaser && (
                <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 flex items-start gap-3 text-xs text-amber-950">
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300 shrink-0 mt-0.5">
                    🔒 PRO
                  </span>
                  <div>
                    <div className="font-bold">Directe DEGIRO Live Sync (Premium)</div>
                    <p className="text-[11px] text-amber-900/80 mt-0.5 leading-relaxed">
                      Upload hieronder gratis en veilig je DEGIRO CSV/Excel rekeningoverzicht (wij detecteren ook je vrije cash automatisch). Live API-sync is beschikbaar in Premium.
                    </p>
                  </div>
                </div>
              )}
              {canUseBrokerApi && (
              <>
              <div className="p-5 bg-gradient-to-r from-blue-50 via-indigo-50 to-blue-50 rounded-3xl border border-blue-200 shadow-2xs space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-8 h-8 rounded-xl bg-blue-100 text-blue-800 flex items-center justify-center text-lg font-black">
                      €
                    </span>
                    <div>
                      <h3 className="text-sm font-black text-blue-950">DeGiro Vrije Cash Aanpassen</h3>
                      <p className="text-[11px] text-blue-700">Pas direct je actuele cash saldo aan na recente aan- of verkopen.</p>
                    </div>
                  </div>
                  <span className="text-xs font-bold text-blue-900 bg-white px-2.5 py-1 rounded-lg border border-blue-200">
                    Huidig: €{brokerSettings['degiro']?.cash_balance ? parseFloat(brokerSettings['degiro'].cash_balance).toFixed(2) : '0.00'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-bold text-sm">€</span>
                    <input
                      type="number"
                      step="0.01"
                      value={degiroCashInput}
                      onChange={(e) => setDegiroCashInput(e.target.value)}
                      placeholder="bijv. 350.00"
                      className="w-full pl-7 pr-3 py-2 bg-white border border-blue-300 rounded-xl text-sm font-bold focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSaveCash('Degiro', degiroCashInput, 'EUR')}
                    disabled={loading}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl shadow-xs text-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <i className="ph-bold ph-floppy-disk text-sm"></i>
                    Cash Opslaan
                  </button>
                </div>
              </div>

              {/* OPTIE A: VEILIGE DEGIRO LIVE API SYNCHRONISATIE (ZOALS DELTA APP) */}
              <div className="p-6 bg-white rounded-3xl border border-blue-200 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
                        <i className="ph-fill ph-lightning text-blue-600"></i>
                        Optie 1: Directe DEGIRO API Synchronisatie (Delta-stijl)
                      </h3>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                        🔒 100% Veilig
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Haalt in één keer al je DEGIRO transacties, dividenden en vrije cash op via een eenmalige sessie.
                    </p>
                  </div>

                  {/* Schakelaar tussen Inloggen & Sessie-ID */}
                  <div className="flex items-center bg-gray-100 p-1 rounded-xl shrink-0 self-start sm:self-center">
                    <button
                      type="button"
                      onClick={() => setDegiroAuthMode('credentials')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        degiroAuthMode === 'credentials'
                          ? 'bg-white text-gray-900 shadow-2xs font-black'
                          : 'text-gray-500 hover:text-gray-800'
                      }`}
                    >
                      Inloggen + 2FA
                    </button>
                    <button
                      type="button"
                      onClick={() => setDegiroAuthMode('session_id')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                        degiroAuthMode === 'session_id'
                          ? 'bg-white text-gray-900 shadow-2xs font-black'
                          : 'text-gray-500 hover:text-gray-800'
                      }`}
                    >
                      Sessie-ID (Zonder Wachtwoord)
                    </button>
                  </div>
                </div>

                {/* Veiligheidsgarantie Banner */}
                <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 flex items-start gap-2.5 text-[11px] text-emerald-950">
                  <i className="ph-fill ph-shield-check text-emerald-600 text-base shrink-0 mt-0.5"></i>
                  <div>
                    <strong className="font-black">Veiligheidsgarantie:</strong> Je DEGIRO-wachtwoord of Sessie-ID wordt <u>nooit</u> opgeslagen in onze database. De gegevens worden enkel tijdens deze ene klik gebruikt om je transacties in het controlescherm te laden, waarna de DEGIRO-sessie direct wordt uitgelogd.
                  </div>
                </div>

                {degiroAuthMode === 'credentials' ? (
                  <form onSubmit={handleSyncDegiro} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-black text-gray-600 uppercase tracking-wider mb-1">
                          DEGIRO Gebruikersnaam
                        </label>
                        <input
                          type="text"
                          value={degiroUsername}
                          onChange={(e) => setDegiroUsername(e.target.value)}
                          placeholder="Je DEGIRO gebruikersnaam"
                          autoComplete="off"
                          className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-blue-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-black text-gray-600 uppercase tracking-wider mb-1">
                          DEGIRO Wachtwoord (Eenmalig)
                        </label>
                        <input
                          type="password"
                          value={degiroPassword}
                          onChange={(e) => setDegiroPassword(e.target.value)}
                          placeholder="Wordt niet opgeslagen"
                          autoComplete="new-password"
                          className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-blue-500 outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pt-1">
                      <div className="w-full sm:w-64">
                        <label className="block text-[11px] font-black text-gray-600 uppercase tracking-wider mb-1">
                          2FA Authenticator Code {degiroNeeds2fa ? '(Verplicht)' : '(Indien actief)'}
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={degiro2faCode}
                          onChange={(e) => setDegiro2faCode(e.target.value)}
                          placeholder="6-cijferige code (bv. 123456)"
                          className={`w-full px-3 py-2 border rounded-xl text-xs font-mono font-bold focus:ring-2 focus:ring-blue-500 outline-none ${
                            degiroNeeds2fa ? 'bg-amber-50 border-amber-400 text-amber-950' : 'bg-gray-50 border-gray-300'
                          }`}
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={syncing}
                        className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl shadow-sm text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <i className={`ph-bold ph-arrows-clockwise ${syncing ? 'animate-spin' : ''}`}></i>
                        <span>{syncing ? 'Transacties ophalen...' : 'Haal DEGIRO Transacties & Cash Op'}</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleSyncDegiro} className="space-y-3">
                    <div>
                      <label className="block text-[11px] font-black text-gray-600 uppercase tracking-wider mb-1">
                        Actief DEGIRO Sessie-ID (`JSESSIONID`)
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="password"
                          value={degiroSessionId}
                          onChange={(e) => setDegiroSessionId(e.target.value)}
                          placeholder="Plak hier je tijdelijke JSESSIONID (bv. 9A8B7C6D...)"
                          className="flex-1 px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs font-mono focus:ring-2 focus:ring-blue-500 outline-none"
                        />
                        <button
                          type="submit"
                          disabled={syncing}
                          className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl shadow-sm text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 shrink-0"
                        >
                          <i className={`ph-bold ph-arrows-clockwise ${syncing ? 'animate-spin' : ''}`}></i>
                          <span>{syncing ? 'Bezig...' : 'Synchroniseer via Sessie'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-[11px] text-gray-600 space-y-1">
                      <div className="font-bold text-gray-800">Hoe werkt Sessie-ID (zonder je wachtwoord in te vullen)?</div>
                      <ol className="list-decimal list-inside space-y-0.5 text-gray-500">
                        <li>Log zelf in op <strong>trader.degiro.nl</strong> in je browser.</li>
                        <li>Druk op <strong>F12 (DevTools) → Application / Opslag → Cookies → trader.degiro.nl</strong>.</li>
                        <li>Kopieer de waarde van <strong>JSESSIONID</strong> en plak deze hierboven.</li>
                      </ol>
                    </div>
                  </form>
                )}
              </div>
              </>
              )}

              {/* OPTIE B: HANDMATIGE DEGIRO CSV OF EXCEL UPLOAD (VOOR GEBRUIKERS DIE GEEN API WILLEN) */}
              <div className="p-6 bg-slate-50/80 rounded-3xl border border-gray-200 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
                      <i className="ph-fill ph-file-csv text-indigo-600"></i>
                      Optie 2: Handmatig via CSV of Excel (.csv / .xlsx / .xls)
                    </h3>
                    <p className="text-xs text-gray-500">
                      Liever niet via de API verbinden? Upload hier handmatig je DeGiro Rekeningoverzicht of Transacties export.
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 bg-gray-200 text-gray-700 text-[10px] font-bold rounded-full shrink-0">
                    Handmatig Bestand
                  </span>
                </div>

                <div
                  onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  className={`p-7 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center space-y-3 ${
                    dragActive ? 'border-indigo-600 bg-indigo-50/50' : 'border-gray-300 bg-white hover:bg-gray-50'
                  }`}
                >
                  <div className="w-11 h-11 rounded-2xl bg-indigo-100 text-indigo-600 flex items-center justify-center text-2xl shadow-inner">
                    <i className="ph-bold ph-upload-simple"></i>
                  </div>

                  <div className="text-center">
                    <div className="font-bold text-gray-800 text-xs">
                      Sleep je DeGiro CSV of Excel exportbestand hierheen
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      Ondersteunt zowel Rekeningoverzicht (Account.csv/.xlsx) als Transacties (Transactions.csv/.xlsx)
                    </div>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv, .xlsx, .xls"
                    onChange={handleFileChange}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm text-xs transition-all flex items-center gap-2"
                  >
                    <i className="ph-bold ph-folder-open"></i>
                    Kies DEGIRO CSV / Excel Bestand
                  </button>
                </div>

                <div className="bg-white p-3.5 rounded-2xl border border-gray-200 text-left text-xs text-gray-700 space-y-1">
                  <div className="font-extrabold text-gray-900 text-[11px]">Hoe download je het bestand handmatig uit DeGiro?</div>
                  <ol className="list-decimal list-inside space-y-0.5 text-gray-600 leading-relaxed text-[11px]">
                    <li>Log in op DeGiro via de website (<strong>trader.degiro.nl</strong>).</li>
                    <li>Ga naar <strong>Inbox → Rekeningoverzicht</strong> (of <strong>Transacties</strong>).</li>
                    <li>Kies de gewenste periode en klik rechtsboven op <strong>Exporteren → CSV of XLS</strong>.</li>
                  </ol>
                </div>
              </div>

            </div>

          ) : (
            /* WEERGAVE 4: UNIVERSEEL PORTFOLIOVR TEMPLATE VOOR ALLE ANDERE BROKERS */
            <div className="max-w-2xl mx-auto space-y-5">
              <div className="p-5 rounded-2xl bg-emerald-50/60 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-extrabold text-emerald-950 flex items-center gap-2">
                    <i className="ph-fill ph-file-xls text-emerald-600 text-lg"></i>
                    <span>Stap 1: Download het Universele Import-Template</span>
                  </div>
                  <p className="text-xs text-emerald-900/80 leading-relaxed">
                    Gebruik je <strong>Bolero, Saxo, Trade Republic, Trading 212, IBKR, Keytrade of BUX</strong>? Vul je aankopen, verkopen, dividenden en stortingen in ons kant-en-klare Excel-sjabloon (met voorbeeldrijen).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadUniversalTemplate}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-sm transition-all flex items-center justify-center gap-1.5 shrink-0"
                >
                  <i className="ph-bold ph-download-simple text-sm"></i>
                  <span>Download Template (.xlsx)</span>
                </button>
              </div>

              <div
                onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`p-7 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center space-y-3 text-center ${
                  dragActive ? 'border-emerald-600 bg-emerald-50/40' : 'border-slate-300 bg-[#F7F8FA] hover:bg-white'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center text-2xl">
                  <i className="ph-bold ph-upload-simple"></i>
                </div>

                <div>
                  <div className="font-extrabold text-slate-900 text-sm">
                    Stap 2: Upload je ingevulde template
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Ondersteunt .xlsx, .xls en .csv — inclusief BUY, SELL, DIVIDEND, DEPOSIT &amp; WITHDRAWAL
                  </div>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv, .xlsx, .xls"
                  onChange={handleFileChange}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm text-xs transition-all flex items-center gap-2"
                >
                  <i className="ph-bold ph-folder-open"></i>
                  <span>Kies ingevuld bestand</span>
                </button>
              </div>

              <div className="p-3.5 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
                <strong className="text-slate-800">Ondersteunde kolommen:</strong>{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Datum</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Broker</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Type</code> (BUY/SELL/DIVIDEND/DEPOSIT/WITHDRAWAL),{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Ticker</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">ISIN</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Aantal</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Prijs</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Valuta</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Kosten</code>,{' '}
                <code className="text-emerald-800 bg-emerald-50 px-1 py-0.5 rounded">Belasting</code>.
                <span className="block text-slate-400 mt-1">
                  💡 In toekomstige updates voegen we directe automatische herkenning toe voor o.a. Bolero, Saxo, Trade Republic en Trading 212.
                </span>
              </div>
            </div>
          )}

        </div>

      </div>
    </div>
  );
};

export default BrokerSyncModal;
