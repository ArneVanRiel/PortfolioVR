// controllers/portfolioController.js
const { sql, config } = require('../config/database');
const xirr = require('xirr');
const fetch = require('node-fetch');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { autoSyncBrokerBalancesInternal } = require('./availableBalanceController');
const { getEffectiveUserId, isAdminUser, buildUserPermissions } = require('../middleware/authMiddleware');

const recalculateAndStorePortfolioHistory = async (req, res) => {
  try {
    const userId = getEffectiveUserId(req);
    const { fromDate } = req.body;

    // Set headers for streaming response
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Transfer-Encoding', 'chunked');
    const write = (payload) => res.write(JSON.stringify(payload) + '\n');

    // Helper to format cashflow arrays for logging
    const formatCashflowsForLog = (cashflows) => 
        JSON.stringify(cashflows.map(c => ({ amount: c.amount, date: new Date(c.date).toISOString().split('T')[0] })));

    // Helper to group cashflows by date to prevent 0-day duration issues
    const groupCashflowsByDate = (cashflows) => {
        const map = {};
        for (const cf of cashflows) {
            const dateStr = (cf.date instanceof Date ? cf.date : new Date(cf.date)).toISOString().split('T')[0];
            if (!map[dateStr]) map[dateStr] = 0;
            map[dateStr] += cf.amount;
        }
        return Object.keys(map).map(dateStr => {
            const d = new Date(dateStr);
            // Voeg zowel 'date' (onze logica) als 'when' (voor de xirr library) toe
            return { amount: map[dateStr], date: d, when: d };
        }).filter(cf => Math.abs(cf.amount) > 0.00001);
    };

    // Robuuste XIRR wrapper die meerdere 'guesses' probeert als het algoritme vastloopt
    const tryCalculateXIRR = (cashflows) => {
        const guesses = [0.1, -0.1, 0, 0.25, -0.25, 0.5, -0.5, 1.0, -0.9, -0.99];
        let lastError = null;
        for (const guess of guesses) {
            try {
                const result = xirr(cashflows, { guess });
                if (isFinite(result)) return result;
            } catch (e) {
                lastError = e;
            }
        }
        throw lastError || new Error("Newton-Raphson failed to converge");
    };

    const pool = await sql.connect(config);
    
    // --- NEW: Fetch EURUSD Exchange Rates from Profit.com ---
    try {
        write({ type: 'info', message: 'Controleren op ontbrekende EUR/USD wisselkoersen...' });
        const fxUpdateCheckQuery = `SELECT MAX(last_updated_at) as max_updated_at FROM DailyExchangeRates WHERE currency_pair = 'EURUSD'`;
        const fxUpdateCheckResult = await pool.request().query(fxUpdateCheckQuery);
        const fxLastUpdated = fxUpdateCheckResult.recordset[0].max_updated_at;
        
        const todayFormatted = new Date().toISOString().split("T")[0];
        let fxNeedsUpdate = true;
        if (fxLastUpdated) {
            if (new Date(fxLastUpdated).toISOString().split('T')[0] === todayFormatted) {
                fxNeedsUpdate = false;
            }
        }

        if (fxNeedsUpdate) {
            write({ type: 'info', message: 'Ophalen van historische EUR/USD wisselkoersen via Profit.com...' });
            
            const latestFxQuery = await pool.request().query(`SELECT MAX(date) as max_date FROM DailyExchangeRates WHERE currency_pair = 'EURUSD'`);
            let fxStartDate = new Date();
            if (latestFxQuery.recordset[0].max_date) {
                fxStartDate = new Date(latestFxQuery.recordset[0].max_date);
                fxStartDate.setDate(fxStartDate.getDate() - 5);
            } else {
                fxStartDate.setFullYear(fxStartDate.getFullYear() - 10);
            }
            const fxStartDateFormatted = fxStartDate.toISOString().split("T")[0];

            const apiKey = process.env.PROFIT_COM_API_KEY;
            const fxUrl = `https://api.profit.com/data-api/market-data/historical/daily/EURUSD.FOREX?start_date=${fxStartDateFormatted}&end_date=${todayFormatted}&token=${apiKey}`;

            // --- BACKUP: Frankfurter API (Open source, geen API key nodig, gebaseerd op Europese Centrale Bank) ---
            // const fxUrlFrankfurter = `https://api.frankfurter.app/${fxStartDateFormatted}..${todayFormatted}?from=EUR&to=USD`;
            
            const fxResponse = await fetch(fxUrl);
            if (fxResponse.ok) {
                const fxData = await fxResponse.json();
                if (fxData && fxData.length > 0) {
                    let insertedFx = 0;
                    for (const record of fxData) {
                        if (!record || !record.t) continue; // Voorkom Invalid Dates als de API een leeg veld stuurt
                        const recordDateStr = new Date(record.t * 1000).toISOString().split('T')[0];
                        const rate = parseFloat(record.c);
                        await pool.request()
                            .input('currency_pair', sql.VarChar, 'EURUSD')
                            .input('date', sql.VarChar, recordDateStr)
                            .input('rate', sql.Decimal(18, 6), rate)
                            .query(`
                                MERGE INTO DailyExchangeRates AS target
                                USING (SELECT @currency_pair AS currency_pair, CAST(@date AS DATE) AS date, @rate AS rate) AS source
                                ON target.date = source.date AND target.currency_pair = source.currency_pair
                                WHEN MATCHED THEN UPDATE SET rate = source.rate, last_updated_at = GETDATE()
                                WHEN NOT MATCHED THEN INSERT (date, currency_pair, rate, last_updated_at) VALUES (source.date, source.currency_pair, source.rate, GETDATE());
                                WHEN NOT MATCHED THEN INSERT (date, currency_pair, rate, last_updated_at) VALUES (source.date, source.currency_pair, source.rate, GETDATE());
                            `);
                        insertedFx++;
                    }
                    write({ type: 'info', message: `EUR/USD wisselkoersen succesvol bijgewerkt via Profit.com (${insertedFx} records).` });
                }
                
                /* BACKUP: Frankfurter API Verwerking
                if (fxData && fxData.rates) {
                    let insertedFx = 0;
                    for (const [dateStr, rates] of Object.entries(fxData.rates)) {
                        const rate = parseFloat(rates.USD);
                        await pool.request()
                            .input('date', sql.Date, dateStr)
                            .input('rate', sql.Decimal(18, 6), rate)
                            .query(`
                                MERGE INTO DailyExchangeRates AS target
                                USING (SELECT 'EURUSD' AS currency_pair, @date AS date, @rate AS rate) AS source
                                ON target.date = source.date AND target.currency_pair = source.currency_pair
                                WHEN MATCHED THEN UPDATE SET rate = source.rate, last_updated_at = GETDATE()
                                WHEN NOT MATCHED THEN INSERT (date, currency_pair, rate, last_updated_at) VALUES (source.currency_pair, source.date, source.rate, GETDATE());
                            `);
                        insertedFx++;
                    }
                    write({ type: 'info', message: \`EUR/USD wisselkoersen succesvol bijgewerkt (\${insertedFx} records).\` });
                }
                */
            } else {
                write({ type: 'warn', message: `Profit.com FX API error: ${fxResponse.statusText}` });
            }
        } else {
            write({ type: 'info', message: 'EUR/USD wisselkoersen zijn al up-to-date.' });
        }
    } catch (fxErr) {
        write({ type: 'error', message: `Fout bij ophalen wisselkoersen: ${fxErr.message}` });
    }
    // --- END NEW ---

    // Step 1: Fetch all cashflows for XIRR calculation (including transaction currency)
    const cashflowRequest = pool.request();
    cashflowRequest.input('userId', sql.Int, userId);
    const cashflowResult = await cashflowRequest.query(`
        SELECT aandeel_id, purchase_time, transaction_type, quantity, price, fees, taxes, currency
        FROM PF_transactions
        WHERE user_id = @userId
        ORDER BY purchase_time ASC
    `);
    const allCashflows = cashflowResult.recordset;

    // Step 2: Determine start date
    const firstDateResult = await pool.request()
      .input('userId', sql.Int, userId)
      .input('fromDate', sql.Date, fromDate ? new Date(fromDate) : null)
      .query(`
        DECLARE @actualFirstTx DATE;
        SELECT @actualFirstTx = MIN(CAST(purchase_time AS DATE)) FROM PF_transactions WHERE user_id = @userId;

        -- Ruim eventuele lege/foutieve datums uit eerdere runs (zoals vanaf 1970) direct op
        IF @actualFirstTx IS NOT NULL
            DELETE FROM DailyPortfolioValue WHERE user_id = @userId AND date < @actualFirstTx;

        DECLARE @firstTransactionDate DATE;
        IF @fromDate IS NOT NULL
            SET @firstTransactionDate = CAST(@fromDate AS DATE);
        ELSE BEGIN
            SELECT @firstTransactionDate = DATEADD(day, -2, MAX(date)) FROM DailyPortfolioValue WHERE user_id = @userId;
            IF @firstTransactionDate IS NULL
                SET @firstTransactionDate = @actualFirstTx;
        END

        -- Voorkom dat de berekening onnodig ver in het verleden start
        IF @actualFirstTx IS NOT NULL AND (@firstTransactionDate < @actualFirstTx OR @firstTransactionDate IS NULL)
            SET @firstTransactionDate = @actualFirstTx;

        IF @firstTransactionDate IS NULL SET @firstTransactionDate = GETDATE();
        SELECT @firstTransactionDate AS first_date;
      `);
    const firstDateStr = new Date(firstDateResult.recordset[0].first_date).toISOString().split('T')[0];

    // Step 3: Fetch all daily closing prices to do interpolation in memory
    const userStockIds = [...new Set(allCashflows.map(t => t.aandeel_id).filter(id => id != null))];
    let dailyPrices = [];
    if (userStockIds.length > 0) {
        const pricesResult = await pool.request().query(`
            SELECT aandeel_id, CAST(date AS DATE) as date, closing_price
            FROM DailyClosingPrices
            WHERE aandeel_id IN (${userStockIds.join(',')})
        `);
        dailyPrices = pricesResult.recordset;
    }

    // Step 3b: Query EUR-denominated stock details to map currencies
    const isStockEurMap = {};
    if (userStockIds.length > 0) {
        const stocksResult = await pool.request().query(`
            SELECT s.aandeel_id, s.ticker_symbol, at.type_name as asset_type
            FROM Stocks s
            LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
            WHERE s.aandeel_id IN (${userStockIds.join(',')})
        `);
        stocksResult.recordset.forEach(s => {
            const ticker = s.ticker_symbol || '';
            const isEur = ticker.endsWith('.DE') || ticker.endsWith('.AS') || ticker.endsWith('.BR') || s.asset_type === 'ETF';
            isStockEurMap[s.aandeel_id] = isEur;
        });
    }

    // Step 3c: Query EURUSD exchange rates once into memory
    const fxResult = await pool.request().query(`
        SELECT CAST(date AS DATE) as date, rate
        FROM DailyExchangeRates
        WHERE currency_pair = 'EURUSD'
    `);
    const fxMap = {};
    fxResult.recordset.forEach(row => {
        const dateStr = new Date(row.date).toISOString().split('T')[0];
        fxMap[dateStr] = row.rate;
    });

    const getExchangeRateForDate = (dateStr) => {
        if (fxMap[dateStr]) return Number(fxMap[dateStr]);
        const dates = Object.keys(fxMap).filter(d => d <= dateStr).sort();
        if (dates.length > 0) return Number(fxMap[dates[dates.length - 1]]);
        return 1.0;
    };

    // Step 4: Build price timeline for each stock for linear interpolation
    const priceTimeline = {};
    userStockIds.forEach(id => { priceTimeline[id] = []; });

    dailyPrices.forEach(dp => {
        const dateStr = new Date(dp.date).toISOString().split('T')[0];
        priceTimeline[dp.aandeel_id].push({ dateStr, timestamp: new Date(dateStr).getTime(), price: dp.closing_price });
    });

    allCashflows.forEach(tx => {
        if (tx.aandeel_id && ['BUY', 'SELL'].includes(tx.transaction_type)) {
            const dateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
            priceTimeline[tx.aandeel_id].push({ dateStr, timestamp: new Date(dateStr).getTime(), price: tx.price });
        }
    });

    // Sort timelines and remove duplicates (latest value for a day wins)
    for (const id of userStockIds) {
        const byDate = {};
        for (const pt of priceTimeline[id]) {
            byDate[pt.dateStr] = { timestamp: pt.timestamp, price: pt.price };
        }
        priceTimeline[id] = Object.values(byDate).sort((a,b) => a.timestamp - b.timestamp);
    }

    const getInterpolatedPrice = (aandeel_id, timestamp) => {
        const timeline = priceTimeline[aandeel_id];
        if (!timeline || timeline.length === 0) return 0;
        
        let before = null;
        let after = null;

        for (let i = 0; i < timeline.length; i++) {
            if (timeline[i].timestamp === timestamp) return timeline[i].price;
            if (timeline[i].timestamp < timestamp) before = timeline[i];
            if (timeline[i].timestamp > timestamp) {
                after = timeline[i];
                break;
            }
        }

        if (before && after) {
            const range = after.timestamp - before.timestamp;
            const progress = timestamp - before.timestamp;
            return before.price + (after.price - before.price) * (progress / range);
        } else if (before) {
            return before.price;
        } else if (after) {
            return after.price;
        }
        return 0;
    };

    // Step 5: Calculate daily values iteratively
    const dailyValues = [];
    let currentProcessDate = new Date(`${firstDateStr}T00:00:00.000Z`); // explicitly UTC
    const todayIsoStr = new Date().toISOString().split('T')[0]; 
    const endDateObj = new Date(`${todayIsoStr}T00:00:00.000Z`);

    const holdings = {};
    let txIndex = 0;

    // Fast-forward transactions up to currentProcessDate (excluding the day itself)
    while (txIndex < allCashflows.length) {
        const tx = allCashflows[txIndex];
        const txDateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
        if (txDateStr < firstDateStr) {
            if (tx.aandeel_id) {
                if (!holdings[tx.aandeel_id]) holdings[tx.aandeel_id] = 0;
                if (tx.transaction_type === 'BUY') holdings[tx.aandeel_id] += tx.quantity;
                if (tx.transaction_type === 'SELL') holdings[tx.aandeel_id] -= tx.quantity;
            }
            txIndex++;
        } else {
            break;
        }
    }

    while (currentProcessDate <= endDateObj) {
        const currentStr = currentProcessDate.toISOString().split('T')[0];
        const currentTimestamp = currentProcessDate.getTime();

        while (txIndex < allCashflows.length) {
            const tx = allCashflows[txIndex];
            const txDateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
            if (txDateStr === currentStr) {
                if (tx.aandeel_id) {
                    if (!holdings[tx.aandeel_id]) holdings[tx.aandeel_id] = 0;
                    if (tx.transaction_type === 'BUY') holdings[tx.aandeel_id] += tx.quantity;
                    if (tx.transaction_type === 'SELL') holdings[tx.aandeel_id] -= tx.quantity;
                }
                txIndex++;
            } else {
                break;
            }
        }

        let total_value = 0;
        let total_value_eur = 0;
        const rate = getExchangeRateForDate(currentStr);
        for (const [aandeel_id, qty] of Object.entries(holdings)) {
            if (qty > 0.00001) {
                let price = getInterpolatedPrice(aandeel_id, currentTimestamp);
                
                // USD-waarde berekenen
                let price_usd = price;
                if (isStockEurMap[aandeel_id]) {
                    price_usd = price * rate;
                }
                total_value += qty * price_usd;

                // EUR-waarde berekenen
                let price_eur = price;
                if (!isStockEurMap[aandeel_id]) {
                    price_eur = price / rate;
                }
                total_value_eur += qty * price_eur;
            }
        }

        dailyValues.push({ date: currentStr, total_value, total_value_eur });
        currentProcessDate.setUTCDate(currentProcessDate.getUTCDate() + 1);
    }

    write({ type: 'info', message: `Start berekening vanaf: ${dailyValues.length > 0 ? dailyValues[0].date : 'Vandaag'}` });
    write({ type: 'info', message: `Found ${allCashflows.length} total cashflow transactions.` });
    write({ type: 'info', message: `Found ${dailyValues.length} days with portfolio values to process.` });

    const totalDays = dailyValues.length;
    if (totalDays === 0) {
        write({ type: 'complete', message: 'Geen data om te herberekenen (geen transacties of historische waarden gevonden).' });
        return res.end();
    }

    // Step 3: Loop through dailyValues, calculate XIRR, and store/update
    for (const [index, record] of dailyValues.entries()) {
      const currentDate = new Date(`${record.date}T23:59:59.999Z`); // End of UTC day for XIRR duration

      write({ type: 'debug', message: `\n--- Processing Day ${index + 1}/${totalDays}: ${record.date} ---` });
      write({ type: 'debug', message: `Initial Total Value (Assets): ${record.total_value}` });

      // Filter transactions up to the current date once (STRING MATCHING for perfect sync with holdings logic)
      const transactionsUntilDate = allCashflows.filter(t => {
          const txDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
          return txDateStr <= record.date;
      });

      // --- NEW: Calculate cash balance for the current day ---
      const cash_balance = transactionsUntilDate.reduce((balance, t) => {
        const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
        const rate = getExchangeRateForDate(tDateStr);
        let amount = 0;
        switch (t.transaction_type) {
            case 'DEPOSIT':
                amount = t.quantity;
                if (t.currency === 'EUR') amount = amount * rate;
                return balance + amount;
            case 'WITHDRAWAL':
                amount = t.quantity;
                if (t.currency === 'EUR') amount = amount * rate;
                return balance - amount;
            case 'BUY':
                amount = ((t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0));
                if (t.currency === 'EUR') amount = amount * rate;
                return balance - amount;
            case 'SELL':
                amount = ((t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0));
                if (t.currency === 'EUR') amount = amount * rate;
                return balance + amount;
            case 'DIVIDEND':
                amount = ((t.quantity * t.price) - (t.taxes || 0));
                if (t.currency === 'EUR') amount = amount * rate;
                return balance + amount;
            default:
                return balance;
        }
      }, 0);
      const account_total_value = record.total_value + cash_balance;

      write({ type: 'debug', message: `Calculated cash balance: ${cash_balance.toFixed(2)}` });
      write({ type: 'debug', message: `Final account value (assets + cash): ${account_total_value.toFixed(2)}` });

      // Calculate net_invested in assets and cumulative dividends
      let net_invested_assets = 0;
      let net_invested_assets_eur = 0;
      let cumulative_dividends = 0;
      let cumulative_dividends_eur = 0;
      
      transactionsUntilDate.forEach(t => {
        const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
        const rate = getExchangeRateForDate(tDateStr);
        
        let val = (t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0);
        let val_usd = val;
        let val_eur = val;
        if (t.currency === 'EUR') {
            val_usd = val * rate;
        } else {
            val_eur = val / rate;
        }
        
        if (t.transaction_type === 'BUY') {
          net_invested_assets += val_usd;
          net_invested_assets_eur += val_eur;
        } else if (t.transaction_type === 'SELL') {
          let sellVal = ((t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0));
          let sellVal_usd = sellVal;
          let sellVal_eur = sellVal;
          if (t.currency === 'EUR') {
              sellVal_usd = sellVal * rate;
          } else {
              sellVal_eur = sellVal / rate;
          }
          net_invested_assets -= sellVal_usd;
          net_invested_assets_eur -= sellVal_eur;
        } else if (t.transaction_type === 'DIVIDEND') {
          let divVal = ((t.quantity * t.price) - (t.taxes || 0));
          let divVal_usd = divVal;
          let divVal_eur = divVal;
          if (t.currency === 'EUR') {
              divVal_usd = divVal * rate;
          } else {
              divVal_eur = divVal / rate;
          }
          cumulative_dividends += divVal_usd;
          cumulative_dividends_eur += divVal_eur;
        }
      });

      // --- Asset XIRR Berekening ---
      let asset_xirr = 0;
      try {
        const rawAssetCashflows = transactionsUntilDate.filter(t => ['BUY', 'SELL', 'DIVIDEND'].includes(t.transaction_type))
          .map(t => {
            const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
            const rate = getExchangeRateForDate(tDateStr);
            let amount = 0;
            if (t.transaction_type === 'BUY') {
              amount = -((t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0));
            } else if (t.transaction_type === 'SELL') {
              amount = (t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0);
            } else if (t.transaction_type === 'DIVIDEND') {
              amount = (t.quantity * t.price) - (t.taxes || 0);
            }
            if (t.currency === 'EUR') amount = amount * rate;
            return { amount, date: new Date(t.purchase_time) };
          });

        if (rawAssetCashflows.length > 0 || record.total_value > 0) {
          rawAssetCashflows.push({ amount: record.total_value, date: currentDate });
          
          const finalAssetCashflows = groupCashflowsByDate(rawAssetCashflows);
          write({ type: 'debug', message: `[Asset XIRR] Grouped cashflows for calculation: ${formatCashflowsForLog(finalAssetCashflows)}` });

          if (finalAssetCashflows.length > 1) {
            const dates = finalAssetCashflows.map(cf => cf.date.getTime());
            const duration = Math.max(...dates) - Math.min(...dates);
            
            if (duration > 0) {
              const hasPositive = finalAssetCashflows.some(t => t.amount > 0);
              const hasNegative = finalAssetCashflows.some(t => t.amount < 0);
    
              if (hasPositive && hasNegative) {
                try {
                    asset_xirr = tryCalculateXIRR(finalAssetCashflows);
                    write({ type: 'info', message: `[Asset XIRR] Calculated XIRR: ${asset_xirr}` });
                } catch (err) {
                    write({ type: 'error', message: `[Asset XIRR] Error during calculation: ${err.message}.` });
                    asset_xirr = 0;
                }
              } else {
                write({ type: 'warn', message: `[Asset XIRR] Skipped calculation: requires both positive and negative cashflows.` });
              }
            } else {
              write({ type: 'warn', message: `[Asset XIRR] Skipped calculation: duration is 0 days.` });
            }
          } else {
            write({ type: 'warn', message: `[Asset XIRR] Skipped calculation: not enough grouped cashflows.` });
          }
        } else {
            write({ type: 'debug', message: `[Asset XIRR] Skipped calculation: no transactions and zero total value.` });
        }
      } catch (e) {
        asset_xirr = 0;
        write({ type: 'error', message: `[Asset XIRR] Error during calculation: ${e.message}. This can happen with unusual cash flows or very short time periods.` });
      }

      // --- Account XIRR Berekening ---
      let account_xirr = 0;
      try {
        const rawAccountCashflows = transactionsUntilDate.filter(t => ['DEPOSIT', 'WITHDRAWAL'].includes(t.transaction_type))
          .map(t => {
            const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
            const rate = getExchangeRateForDate(tDateStr);
            let amount = 0;
            if (t.transaction_type === 'DEPOSIT') { amount = -t.quantity; }
            else if (t.transaction_type === 'WITHDRAWAL') { amount = t.quantity; }
            if (t.currency === 'EUR') amount = amount * rate;
            return { amount, date: new Date(t.purchase_time) };
          });

        write({ type: 'debug', message: `[Account XIRR] Found ${rawAccountCashflows.length} account-related transactions.` });

        if (rawAccountCashflows.length === 0) {
            write({ type: 'warn', message: `[Account XIRR] Skipped calculation: No DEPOSIT or WITHDRAWAL transactions found.` });
        } else if (rawAccountCashflows.length > 0 || account_total_value > 0) {
            rawAccountCashflows.push({ amount: account_total_value, date: currentDate });
            
            const finalAccountCashflows = groupCashflowsByDate(rawAccountCashflows);
            write({ type: 'debug', message: `[Account XIRR] Grouped cashflows for calculation: ${formatCashflowsForLog(finalAccountCashflows)}` });

            if (finalAccountCashflows.length > 1) {
                const dates = finalAccountCashflows.map(cf => cf.date.getTime());
                const duration = Math.max(...dates) - Math.min(...dates);
                
                if (duration > 0) {
                    const hasPositive = finalAccountCashflows.some(t => t.amount > 0);
                    const hasNegative = finalAccountCashflows.some(t => t.amount < 0);
        
                    if (hasPositive && hasNegative) {
                        try {
                            account_xirr = tryCalculateXIRR(finalAccountCashflows);
                            write({ type: 'info', message: `[Account XIRR] Calculated XIRR: ${account_xirr}` });
                        } catch (err) {
                            write({ type: 'error', message: `[Account XIRR] Error during calculation: ${err.message}.` });
                            account_xirr = 0;
                        }
                    } else {
                        write({ type: 'warn', message: `[Account XIRR] Skipped calculation: requires both positive and negative cashflows.` });
                    }
                } else {
                    write({ type: 'warn', message: `[Account XIRR] Skipped calculation: duration is 0 days.` });
                }
            } else {
                write({ type: 'warn', message: `[Account XIRR] Skipped calculation: not enough grouped cashflows.` });
            }
        } else {
            write({ type: 'debug', message: `[Account XIRR] Skipped calculation: no transactions and zero total value.` });
        }
      } catch (e) {
        account_xirr = 0;
        write({ type: 'error', message: `[Account XIRR] Error during calculation: ${e.message}.` });
      }

      await pool.request()
        .input('user_id', sql.Int, userId)
        .input('date', sql.Date, record.date)
        .input('total_value', sql.Decimal(18, 2), record.total_value)
        .input('total_value_eur', sql.Decimal(18, 2), record.total_value_eur)
        .input('asset_xirr', sql.Decimal(18, 8), isFinite(asset_xirr) ? asset_xirr : 0)
        .input('account_xirr', sql.Decimal(18, 8), isFinite(account_xirr) ? account_xirr : 0)
        .input('net_invested', sql.Decimal(18, 2), net_invested_assets)
        .input('net_invested_eur', sql.Decimal(18, 2), net_invested_assets_eur)
        .input('cumulative_dividends', sql.Decimal(18, 2), cumulative_dividends)
        .input('cumulative_dividends_eur', sql.Decimal(18, 2), cumulative_dividends_eur)
        .query(`
          MERGE INTO DailyPortfolioValue AS target
          USING (SELECT @user_id AS user_id, @date AS date, @total_value AS total_value, @total_value_eur AS total_value_eur, @asset_xirr AS asset_xirr, @account_xirr AS account_xirr, @net_invested AS net_invested, @net_invested_eur AS net_invested_eur, @cumulative_dividends AS cumulative_dividends, @cumulative_dividends_eur AS cumulative_dividends_eur) AS source
          ON target.date = source.date AND target.user_id = source.user_id
          WHEN MATCHED THEN UPDATE SET total_value = source.total_value, total_value_eur = source.total_value_eur, asset_xirr = source.asset_xirr, account_xirr = source.account_xirr, net_invested = source.net_invested, net_invested_eur = source.net_invested_eur, cumulative_dividends = source.cumulative_dividends, cumulative_dividends_eur = source.cumulative_dividends_eur
          WHEN NOT MATCHED THEN INSERT (user_id, date, total_value, total_value_eur, asset_xirr, account_xirr, net_invested, net_invested_eur, cumulative_dividends, cumulative_dividends_eur) VALUES (source.user_id, source.date, source.total_value, source.total_value_eur, source.asset_xirr, source.account_xirr, source.net_invested, source.net_invested_eur, source.cumulative_dividends, source.cumulative_dividends_eur);
        `);

      // Send progress update to the client
      if ((index + 1) % 10 === 0 || (index + 1) === totalDays) {
        const progress = ((index + 1) / totalDays) * 100;
        write({
            type: 'progress',
            message: `Herberekenen dag ${index + 1}/${totalDays}...`,
            progress: progress.toFixed(0)
        });
      }
    }

    clearPortfolioCache(userId);
    write({ type: 'complete', message: 'Portfolio waarden succesvol herberekend en opgeslagen.' });
    res.end();
  } catch (error) {
    console.error('Fout bij het herberekenen en opslaan van portfolio historie:', error);
    if (!res.headersSent) {
        res.status(500).json({ message: 'Serverfout bij het herberekenen en opslaan van portfolio historie.' });
    } else {
        res.end();
    }
  }
};

const checkAndRepairPriceData = async (req, res) => {
    const userId = getEffectiveUserId(req);

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Transfer-Encoding', 'chunked');
    const write = (payload) => res.write(JSON.stringify(payload) + '\n');

    try {
        write({ type: 'info', message: 'Starten: ophalen van aandelen uit transactiehistorie...' });
        const pool = await sql.connect(config);

        const stocksInPortfolioQuery = `
            SELECT
                t.aandeel_id,
                s.ticker_symbol,
                at.type_name as asset_type,
                MIN(CAST(t.purchase_time AS DATE)) as first_transaction_date,
                MAX(CAST(t.purchase_time AS DATE)) as last_transaction_date,
                SUM(CASE WHEN t.transaction_type = 'BUY' THEN t.quantity WHEN t.transaction_type = 'SELL' THEN -t.quantity ELSE 0 END) as total_qty
            FROM PF_transactions t
            JOIN Stocks s ON t.aandeel_id = s.aandeel_id
            LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
            WHERE t.user_id = @userId AND t.aandeel_id IS NOT NULL
            GROUP BY t.aandeel_id, s.ticker_symbol, at.type_name;
        `;
        const stocksResult = await pool.request().input('userId', sql.Int, userId).query(stocksInPortfolioQuery);
        const stocksToProcess = stocksResult.recordset;

        if (stocksToProcess.length === 0) {
            write({ type: 'complete', message: 'Geen aandelen in transactiehistorie gevonden om te controleren.' });
            return res.end();
        }

        write({ type: 'info', message: `Found ${stocksToProcess.length} stocks to check. Starting process...` });

        const today = new Date();
        const totalStocks = stocksToProcess.length;
        let repairedCount = 0;
        let earliestRepairedDate = new Date();

        for (const [index, stock] of stocksToProcess.entries()) {
            const progress = ((index + 1) / totalStocks) * 100;
            write({ type: 'progress', progress: progress.toFixed(0), message: `Controleren: ${stock.ticker_symbol} (${index + 1}/${totalStocks})` });

            const firstDate = new Date(stock.first_transaction_date);
            const targetEndDate = stock.total_qty > 0.00001 ? today : new Date(stock.last_transaction_date);

            const existingPricesResult = await pool.request()
                .input('aandeel_id', sql.Int, stock.aandeel_id)
                .input('first_date', sql.Date, firstDate)
                .input('end_date', sql.Date, targetEndDate)
                .query('SELECT date FROM DailyClosingPrices WHERE aandeel_id = @aandeel_id AND date >= @first_date AND date <= @end_date');
            
            const existingDates = new Set(existingPricesResult.recordset.map(r => new Date(r.date).toISOString().split('T')[0]));

            const requiredDates = [];
            let currentDate = new Date(firstDate);
            while (currentDate <= targetEndDate) {
                const day = currentDate.getDay();
                if (day > 0 && day < 6) { // 1=Monday, 5=Friday
                    requiredDates.push(currentDate.toISOString().split('T')[0]);
                }
                currentDate.setDate(currentDate.getDate() + 1);
            }

            const missingDates = requiredDates.filter(d => !existingDates.has(d));

            if (missingDates.length > 0) {
                repairedCount++;
                write({ type: 'info', message: `Vond ${missingDates.length} ontbrekende prijsdatums voor ${stock.ticker_symbol}. Ophalen...` });

                const apiFetchStartDate = missingDates[0];
                const apiFetchEndDate = targetEndDate.toISOString().split('T')[0];
                
                let apiData = [];
                if (stock.asset_type === 'ETF') {
                    let yahooTicker = stock.ticker_symbol;
                    if (!yahooTicker.includes('.')) {
                        yahooTicker = `${yahooTicker}.DE`;
                    }
                    const period1 = Math.floor(new Date(apiFetchStartDate).getTime() / 1000);
                    const period2 = Math.floor(new Date(apiFetchEndDate).getTime() / 1000) + 86400; // include end date
                    const apiUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooTicker}?interval=1d&period1=${period1}&period2=${period2}`;

                    try {
                        const response = await fetch(apiUrl, {
                            headers: {
                                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
                            }
                        });
                        if (!response.ok) {
                            write({ type: 'error', message: `Yahoo Finance API error for ${stock.ticker_symbol}: ${response.statusText}` });
                            continue;
                        }
                        const json = await response.json();
                        const result = json.chart?.result?.[0];
                        if (result) {
                            const timestamps = result.timestamp || [];
                            const closes = result.indicators?.quote?.[0]?.close || [];
                            apiData = timestamps.map((ts, idx) => {
                                if (closes[idx] === null || closes[idx] === undefined) return null;
                                return {
                                    t: ts,
                                    c: closes[idx]
                                };
                            }).filter(Boolean);
                        }
                    } catch (e) {
                        write({ type: 'error', message: `Fout bij ophalen van ${stock.ticker_symbol} via Yahoo Finance: ${e.message}` });
                        continue;
                    }
                } else {
                    const apiKey = process.env.PROFIT_COM_API_KEY;
                    const apiUrl = `https://api.profit.com/data-api/market-data/historical/daily/${stock.ticker_symbol}?start_date=${apiFetchStartDate}&end_date=${apiFetchEndDate}&token=${apiKey}`;

                    const response = await fetch(apiUrl);
                    if (!response.ok) {
                        write({ type: 'error', message: `API error for ${stock.ticker_symbol}: ${response.statusText}` });
                        continue;
                    }
                    apiData = await response.json();
                }

                if (apiData && apiData.length > 0) {
                    let insertedCount = 0;
                    for (const record of apiData) {
                        const recordDateStr = new Date(record.t * 1000).toISOString().split('T')[0];
                        if (missingDates.includes(recordDateStr)) {
                            await pool.request()
                                .input("aandeel_id", sql.Int, stock.aandeel_id).input("closing_price", sql.Decimal(18, 2), record.c).input("date", sql.Date, recordDateStr).input("last_updated_at", sql.DateTime, new Date())
                                .query(`MERGE INTO DailyClosingPrices AS target USING (SELECT @aandeel_id AS aandeel_id, @closing_price AS closing_price, @date AS date) AS source ON target.date = source.date AND target.aandeel_id = source.aandeel_id WHEN NOT MATCHED THEN INSERT (aandeel_id, closing_price, date, last_updated_at) VALUES (source.aandeel_id, source.closing_price, source.date, @last_updated_at);`);
                            insertedCount++;
                            const recDate = new Date(recordDateStr);
                            if (recDate < earliestRepairedDate) earliestRepairedDate = recDate;
                        }
                    }
                    write({ type: 'info', message: `${insertedCount} prijzen hersteld voor ${stock.ticker_symbol}.` });
                }
            }
        }

        write({ type: 'complete', message: `Prijsdata controle voltooid. Data hersteld voor ${repairedCount} aande(e)l(en). Het is aanbevolen om nu 'Herbereken Historie' uit te voeren.`, earliestRepairedDate: earliestRepairedDate.toISOString().split('T')[0], repairedCount });
        res.end();

    } catch (error) {
        console.error('Fout bij het controleren en repareren van prijsdata:', error);
        if (!res.headersSent) res.status(500).json({ message: 'Serverfout bij het controleren en repareren van prijsdata.' });
        else res.end();
    }
};

const parseDateRange = (period, customStartDate, customEndDate) => {
    let startDate = new Date();
    let endDate = new Date();
    
    if (period === '1W') {
      startDate.setDate(startDate.getDate() - 7);
    } else if (period === '1M') {
      startDate.setMonth(startDate.getMonth() - 1);
    } else if (period === 'YTD') {
      startDate.setMonth(0, 1); // 1 Januari van het huidige jaar
    } else if (period === '1Y') {
      startDate.setFullYear(startDate.getFullYear() - 1);
    } else if (period === 'All') {
      startDate.setFullYear(1970);
    } else if (period === 'Custom') {
      if (customStartDate) startDate = new Date(customStartDate);
      if (customEndDate) endDate = new Date(customEndDate);
    } else {
      const monthsMap = { "3M": 3, "6M": 6, "2Y": 24, "5Y": 60 };
      if (monthsMap[period]) { startDate.setMonth(startDate.getMonth() - monthsMap[period]); }
      else if (period !== 'All') { startDate.setFullYear(startDate.getFullYear() - 1); }
      else { startDate.setFullYear(1970); }
    }

    startDate.setHours(0, 0, 0, 0); // Begin van de dag
    endDate.setHours(23, 59, 59, 999); // Einde van de dag
    return { startDate, endDate };
};

const portfolioValuesCache = new Map();
const portfolioInFlightRequests = new Map();
const yahooBenchmarkCache = new Map();
const CACHE_TTL_MS = 180000; // 3 minuten cache
const YAHOO_BENCHMARK_TTL_MS = 3600000; // 1 uur cache voor externe Yahoo benchmark prijzen

const advisorDataCache = new Map();
const etfDataCache = new Map();
const ADVISOR_CACHE_TTL_MS = 86400000; // 24 uur cache (automatisch gewist bij transacties / updates)

const ADVISOR_CACHE_DIR = path.join(__dirname, '../cache');
const getDiskCache = (key) => {
  try {
    const filePath = path.join(ADVISOR_CACHE_DIR, `${key}.json`);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Date.now() - parsed.timestamp < ADVISOR_CACHE_TTL_MS) {
        return parsed.data;
      }
    }
  } catch (e) {
    // ignore
  }
  return null;
};

const setDiskCache = (key, data) => {
  try {
    if (!fs.existsSync(ADVISOR_CACHE_DIR)) {
      fs.mkdirSync(ADVISOR_CACHE_DIR, { recursive: true });
    }
    const filePath = path.join(ADVISOR_CACHE_DIR, `${key}.json`);
    fs.writeFileSync(filePath, JSON.stringify({ timestamp: Date.now(), data }));
  } catch (e) {
    console.error('Kon disk cache niet opslaan:', e);
  }
};

const clearAdvisorCache = (userId) => {
  advisorDataCache.clear();
  etfDataCache.clear();
  try {
    if (fs.existsSync(ADVISOR_CACHE_DIR)) {
      const files = fs.readdirSync(ADVISOR_CACHE_DIR);
      for (const file of files) {
        if (!userId || file.includes(`_${userId}_`)) {
          fs.unlinkSync(path.join(ADVISOR_CACHE_DIR, file));
        }
      }
    }
  } catch (e) {
    // ignore
  }
};

const clearPortfolioCache = (userId) => {
  clearAdvisorCache(userId);
  if (!userId) {
    portfolioValuesCache.clear();
    return;
  }
  for (const key of portfolioValuesCache.keys()) {
    if (key.includes(`_${userId}_`)) {
      portfolioValuesCache.delete(key);
    }
  }
};

// Stille achtergrond-herberekening van DailyPortfolioValue voor één gebruiker (voor dagelijkse sync & auto-update op Growth tab)
const recalculateUserPortfolioHistoryQuiet = async (userId = 1, fromDate = null) => {
  try {
    const pool = await sql.connect(config);

    const groupCashflowsByDate = (cashflows) => {
      const map = {};
      for (const cf of cashflows) {
        const dateStr = (cf.date instanceof Date ? cf.date : new Date(cf.date)).toISOString().split('T')[0];
        if (!map[dateStr]) map[dateStr] = 0;
        map[dateStr] += cf.amount;
      }
      return Object.keys(map).map(dateStr => {
        const d = new Date(dateStr);
        return { amount: map[dateStr], date: d, when: d };
      }).filter(cf => Math.abs(cf.amount) > 0.00001);
    };

    const tryCalculateXIRR = (cashflows) => {
      const guesses = [0.1, -0.1, 0, 0.25, -0.25, 0.5, -0.5, 1.0, -0.9, -0.99];
      for (const guess of guesses) {
        try {
          const result = xirr(cashflows, { guess });
          if (isFinite(result)) return result;
        } catch (e) {}
      }
      return 0;
    };

    const cashflowResult = await pool.request()
      .input('userId', sql.Int, userId)
      .query(`
        SELECT aandeel_id, purchase_time, transaction_type, quantity, price, fees, taxes, currency
        FROM PF_transactions
        WHERE user_id = @userId
        ORDER BY purchase_time ASC
      `);
    const allCashflows = cashflowResult.recordset || [];
    if (allCashflows.length === 0) return 0;

    const firstDateResult = await pool.request()
      .input('userId', sql.Int, userId)
      .input('fromDate', sql.Date, fromDate ? new Date(fromDate) : null)
      .query(`
        DECLARE @actualFirstTx DATE;
        SELECT @actualFirstTx = MIN(CAST(purchase_time AS DATE)) FROM PF_transactions WHERE user_id = @userId;

        IF @actualFirstTx IS NOT NULL
          DELETE FROM DailyPortfolioValue WHERE user_id = @userId AND date < @actualFirstTx;

        DECLARE @firstTransactionDate DATE;
        IF @fromDate IS NOT NULL
          SET @firstTransactionDate = CAST(@fromDate AS DATE);
        ELSE BEGIN
          SELECT @firstTransactionDate = DATEADD(day, -2, MAX(date)) FROM DailyPortfolioValue WHERE user_id = @userId;
          IF @firstTransactionDate IS NULL
            SET @firstTransactionDate = @actualFirstTx;
        END

        IF @actualFirstTx IS NOT NULL AND (@firstTransactionDate < @actualFirstTx OR @firstTransactionDate IS NULL)
          SET @firstTransactionDate = @actualFirstTx;

        IF @firstTransactionDate IS NULL SET @firstTransactionDate = GETDATE();
        SELECT @firstTransactionDate AS first_date;
      `);
    const firstDateStr = new Date(firstDateResult.recordset[0].first_date).toISOString().split('T')[0];

    const userStockIds = [...new Set(allCashflows.map(t => t.aandeel_id).filter(id => id != null))];
    let dailyPrices = [];
    const isStockEurMap = {};
    if (userStockIds.length > 0) {
      const [pricesResult, stocksResult] = await Promise.all([
        pool.request().query(`
          SELECT aandeel_id, CAST(date AS DATE) as date, closing_price
          FROM DailyClosingPrices
          WHERE aandeel_id IN (${userStockIds.join(',')})
        `),
        pool.request().query(`
          SELECT s.aandeel_id, s.ticker_symbol, at.type_name as asset_type
          FROM Stocks s
          LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
          WHERE s.aandeel_id IN (${userStockIds.join(',')})
        `)
      ]);
      dailyPrices = pricesResult.recordset || [];
      (stocksResult.recordset || []).forEach(s => {
        const ticker = s.ticker_symbol || '';
        const isEur = ticker.endsWith('.DE') || ticker.endsWith('.AS') || ticker.endsWith('.BR') || ticker.endsWith('-EUR') || s.asset_type === 'ETF';
        isStockEurMap[s.aandeel_id] = isEur;
      });
    }

    const fxResult = await pool.request().query(`
      SELECT CAST(date AS DATE) as date, rate
      FROM DailyExchangeRates
      WHERE currency_pair = 'EURUSD'
    `);
    const fxMap = {};
    (fxResult.recordset || []).forEach(row => {
      const dateStr = new Date(row.date).toISOString().split('T')[0];
      fxMap[dateStr] = row.rate;
    });
    const sortedFxDates = Object.keys(fxMap).sort();
    const getExchangeRateForDate = (dateStr) => {
      if (fxMap[dateStr]) return Number(fxMap[dateStr]);
      for (let i = sortedFxDates.length - 1; i >= 0; i--) {
        if (sortedFxDates[i] <= dateStr) return Number(fxMap[sortedFxDates[i]]);
      }
      return 1.0;
    };

    const priceTimeline = {};
    userStockIds.forEach(id => { priceTimeline[id] = []; });
    dailyPrices.forEach(dp => {
      const dateStr = new Date(dp.date).toISOString().split('T')[0];
      priceTimeline[dp.aandeel_id].push({ dateStr, timestamp: new Date(dateStr).getTime(), price: dp.closing_price });
    });
    allCashflows.forEach(tx => {
      if (tx.aandeel_id && ['BUY', 'SELL'].includes(tx.transaction_type)) {
        const dateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
        priceTimeline[tx.aandeel_id].push({ dateStr, timestamp: new Date(dateStr).getTime(), price: tx.price });
      }
    });
    for (const id of userStockIds) {
      const byDate = {};
      for (const pt of priceTimeline[id]) {
        byDate[pt.dateStr] = { timestamp: pt.timestamp, price: pt.price };
      }
      priceTimeline[id] = Object.values(byDate).sort((a, b) => a.timestamp - b.timestamp);
    }

    const getInterpolatedPrice = (aandeel_id, timestamp) => {
      const timeline = priceTimeline[aandeel_id];
      if (!timeline || timeline.length === 0) return 0;
      let before = null;
      let after = null;
      for (let i = 0; i < timeline.length; i++) {
        if (timeline[i].timestamp === timestamp) return timeline[i].price;
        if (timeline[i].timestamp < timestamp) before = timeline[i];
        if (timeline[i].timestamp > timestamp) {
          after = timeline[i];
          break;
        }
      }
      if (before && after) {
        const range = after.timestamp - before.timestamp;
        const progress = timestamp - before.timestamp;
        return before.price + (after.price - before.price) * (progress / range);
      } else if (before) return before.price;
      else if (after) return after.price;
      return 0;
    };

    const dailyValues = [];
    let currentProcessDate = new Date(`${firstDateStr}T00:00:00.000Z`);
    const todayIsoStr = new Date().toISOString().split('T')[0];
    const endDateObj = new Date(`${todayIsoStr}T00:00:00.000Z`);
    const holdings = {};
    let txIndex = 0;

    while (txIndex < allCashflows.length) {
      const tx = allCashflows[txIndex];
      const txDateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
      if (txDateStr < firstDateStr) {
        if (tx.aandeel_id) {
          if (!holdings[tx.aandeel_id]) holdings[tx.aandeel_id] = 0;
          if (tx.transaction_type === 'BUY') holdings[tx.aandeel_id] += tx.quantity;
          if (tx.transaction_type === 'SELL') holdings[tx.aandeel_id] -= tx.quantity;
        }
        txIndex++;
      } else break;
    }

    while (currentProcessDate <= endDateObj) {
      const currentStr = currentProcessDate.toISOString().split('T')[0];
      const currentTimestamp = currentProcessDate.getTime();
      while (txIndex < allCashflows.length) {
        const tx = allCashflows[txIndex];
        const txDateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
        if (txDateStr === currentStr) {
          if (tx.aandeel_id) {
            if (!holdings[tx.aandeel_id]) holdings[tx.aandeel_id] = 0;
            if (tx.transaction_type === 'BUY') holdings[tx.aandeel_id] += tx.quantity;
            if (tx.transaction_type === 'SELL') holdings[tx.aandeel_id] -= tx.quantity;
          }
          txIndex++;
        } else break;
      }

      let total_value = 0;
      let total_value_eur = 0;
      const rate = getExchangeRateForDate(currentStr);
      for (const [aandeel_id, qty] of Object.entries(holdings)) {
        if (qty > 0.00001) {
          const price = getInterpolatedPrice(aandeel_id, currentTimestamp);
          const price_usd = isStockEurMap[aandeel_id] ? price * rate : price;
          const price_eur = !isStockEurMap[aandeel_id] ? price / rate : price;
          total_value += qty * price_usd;
          total_value_eur += qty * price_eur;
        }
      }
      dailyValues.push({ date: currentStr, total_value, total_value_eur });
      currentProcessDate.setUTCDate(currentProcessDate.getUTCDate() + 1);
    }

    for (const record of dailyValues) {
      const currentDate = new Date(`${record.date}T23:59:59.999Z`);
      const transactionsUntilDate = allCashflows.filter(t => new Date(t.purchase_time).toISOString().split('T')[0] <= record.date);

      const cash_balance = transactionsUntilDate.reduce((balance, t) => {
        const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
        const rate = getExchangeRateForDate(tDateStr);
        let amount = 0;
        if (t.transaction_type === 'DEPOSIT') {
          amount = t.quantity;
          if (t.currency === 'EUR') amount *= rate;
          return balance + amount;
        } else if (t.transaction_type === 'WITHDRAWAL') {
          amount = t.quantity;
          if (t.currency === 'EUR') amount *= rate;
          return balance - amount;
        } else if (t.transaction_type === 'BUY') {
          amount = (t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0);
          if (t.currency === 'EUR') amount *= rate;
          return balance - amount;
        } else if (t.transaction_type === 'SELL') {
          amount = (t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0);
          if (t.currency === 'EUR') amount *= rate;
          return balance + amount;
        } else if (t.transaction_type === 'DIVIDEND') {
          amount = (t.quantity * t.price) - (t.taxes || 0);
          if (t.currency === 'EUR') amount *= rate;
          return balance + amount;
        }
        return balance;
      }, 0);
      const account_total_value = record.total_value + cash_balance;

      let net_invested_assets = 0;
      let net_invested_assets_eur = 0;
      let cumulative_dividends = 0;
      let cumulative_dividends_eur = 0;

      transactionsUntilDate.forEach(t => {
        const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
        const rate = getExchangeRateForDate(tDateStr);
        const val = (t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0);
        const val_usd = t.currency === 'EUR' ? val * rate : val;
        const val_eur = t.currency === 'EUR' ? val : val / rate;

        if (t.transaction_type === 'BUY') {
          net_invested_assets += val_usd;
          net_invested_assets_eur += val_eur;
        } else if (t.transaction_type === 'SELL') {
          const sellVal = (t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0);
          net_invested_assets -= (t.currency === 'EUR' ? sellVal * rate : sellVal);
          net_invested_assets_eur -= (t.currency === 'EUR' ? sellVal : sellVal / rate);
        } else if (t.transaction_type === 'DIVIDEND') {
          const divVal = (t.quantity * t.price) - (t.taxes || 0);
          cumulative_dividends += (t.currency === 'EUR' ? divVal * rate : divVal);
          cumulative_dividends_eur += (t.currency === 'EUR' ? divVal : divVal / rate);
        }
      });

      let asset_xirr = 0;
      try {
        const rawAssetCashflows = transactionsUntilDate
          .filter(t => ['BUY', 'SELL', 'DIVIDEND'].includes(t.transaction_type))
          .map(t => {
            const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
            const rate = getExchangeRateForDate(tDateStr);
            let amount = 0;
            if (t.transaction_type === 'BUY') amount = -((t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0));
            else if (t.transaction_type === 'SELL') amount = (t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0);
            else if (t.transaction_type === 'DIVIDEND') amount = (t.quantity * t.price) - (t.taxes || 0);
            if (t.currency === 'EUR') amount *= rate;
            return { amount, date: new Date(t.purchase_time) };
          });
        if (rawAssetCashflows.length > 0 || record.total_value > 0) {
          rawAssetCashflows.push({ amount: record.total_value, date: currentDate });
          const grouped = groupCashflowsByDate(rawAssetCashflows);
          if (grouped.length > 1 && grouped.some(t => t.amount > 0) && grouped.some(t => t.amount < 0)) {
            asset_xirr = tryCalculateXIRR(grouped);
          }
        }
      } catch (e) {}

      let account_xirr = 0;
      try {
        const rawAccountCashflows = transactionsUntilDate
          .filter(t => ['DEPOSIT', 'WITHDRAWAL'].includes(t.transaction_type))
          .map(t => {
            const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
            const rate = getExchangeRateForDate(tDateStr);
            let amount = t.transaction_type === 'DEPOSIT' ? -t.quantity : t.quantity;
            if (t.currency === 'EUR') amount *= rate;
            return { amount, date: new Date(t.purchase_time) };
          });
        if (rawAccountCashflows.length > 0) {
          rawAccountCashflows.push({ amount: account_total_value, date: currentDate });
          const grouped = groupCashflowsByDate(rawAccountCashflows);
          if (grouped.length > 1 && grouped.some(t => t.amount > 0) && grouped.some(t => t.amount < 0)) {
            account_xirr = tryCalculateXIRR(grouped);
          }
        }
      } catch (e) {}

      await pool.request()
        .input('user_id', sql.Int, userId)
        .input('date', sql.Date, record.date)
        .input('total_value', sql.Decimal(18, 2), record.total_value)
        .input('total_value_eur', sql.Decimal(18, 2), record.total_value_eur)
        .input('asset_xirr', sql.Decimal(18, 8), isFinite(asset_xirr) ? asset_xirr : 0)
        .input('account_xirr', sql.Decimal(18, 8), isFinite(account_xirr) ? account_xirr : 0)
        .input('net_invested', sql.Decimal(18, 2), net_invested_assets)
        .input('net_invested_eur', sql.Decimal(18, 2), net_invested_assets_eur)
        .input('cumulative_dividends', sql.Decimal(18, 2), cumulative_dividends)
        .input('cumulative_dividends_eur', sql.Decimal(18, 2), cumulative_dividends_eur)
        .query(`
          MERGE INTO DailyPortfolioValue AS target
          USING (SELECT @user_id AS user_id, @date AS date, @total_value AS total_value, @total_value_eur AS total_value_eur, @asset_xirr AS asset_xirr, @account_xirr AS account_xirr, @net_invested AS net_invested, @net_invested_eur AS net_invested_eur, @cumulative_dividends AS cumulative_dividends, @cumulative_dividends_eur AS cumulative_dividends_eur) AS source
          ON target.date = source.date AND target.user_id = source.user_id
          WHEN MATCHED THEN UPDATE SET total_value = source.total_value, total_value_eur = source.total_value_eur, asset_xirr = source.asset_xirr, account_xirr = source.account_xirr, net_invested = source.net_invested, net_invested_eur = source.net_invested_eur, cumulative_dividends = source.cumulative_dividends, cumulative_dividends_eur = source.cumulative_dividends_eur
          WHEN NOT MATCHED THEN INSERT (user_id, date, total_value, total_value_eur, asset_xirr, account_xirr, net_invested, net_invested_eur, cumulative_dividends, cumulative_dividends_eur) VALUES (source.user_id, source.date, source.total_value, source.total_value_eur, source.asset_xirr, source.account_xirr, source.net_invested, source.net_invested_eur, source.cumulative_dividends, source.cumulative_dividends_eur);
        `);
    }

    clearPortfolioCache(userId);
    return dailyValues.length;
  } catch (err) {
    console.warn(`[AutoRecalc] Kon DailyPortfolioValue niet automatisch bijwerken voor user ${userId}:`, err.message);
    return 0;
  }
};

// Werk na dagelijkse prijssync automatisch DailyPortfolioValue bij voor alle actieve gebruikers met transacties
const recalculateAllUsersPortfolioHistoryQuiet = async () => {
  try {
    const pool = await sql.connect(config);
    const usersRes = await pool.request().query(`SELECT DISTINCT user_id FROM PF_transactions WHERE user_id IS NOT NULL`);
    for (const row of (usersRes.recordset || [])) {
      await recalculateUserPortfolioHistoryQuiet(row.user_id);
    }
  } catch (err) {
    console.warn('[AutoRecalcAll] Fout bij automatische sync van DailyPortfolioValue:', err.message);
  }
};

const getPortfolioValues = async (req, res) => {
  const userId = getEffectiveUserId(req);
  const { period, assetTypes, customStartDate, customEndDate, currency } = req.query;
  const cacheKey = `pv_${userId}_${period || 'All'}_${assetTypes || 'all'}_${customStartDate || ''}_${customEndDate || ''}_${currency || 'USD'}`;
  const cached = portfolioValuesCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
    return res.status(200).json(cached.data);
  }

  if (portfolioInFlightRequests.has(cacheKey)) {
    try {
      const data = await portfolioInFlightRequests.get(cacheKey);
      return res.status(200).json(data);
    } catch (err) {
      return res.status(500).json({ message: "Serverfout bij het ophalen van portfolio waarden." });
    }
  }

  const computePromise = (async () => {
    const pool = await sql.connect(config);
    const isEur = currency === 'EUR' ? 1 : 0;
    const { startDate, endDate } = parseDateRange(period, customStartDate, customEndDate);
    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];

    // If no assetTypes filter is active, return the pre-calculated aggregate history directly (super fast!)
    // Controleer eerst of DailyPortfolioValue achterloopt op vandaag of op de laatste slotkoersen; zo ja, werk ontbrekende dagen automatisch bij!
    if (!assetTypes || assetTypes === 'All' || assetTypes.length === 0) {
      try {
        const freshnessCheck = await pool.request()
          .input('userId', sql.Int, userId || 1)
          .query(`
            SELECT 
              (SELECT MAX(date) FROM DailyPortfolioValue WHERE user_id = @userId) AS max_dpv_date,
              (SELECT MAX(dcp.date) FROM DailyClosingPrices dcp WHERE dcp.aandeel_id IN (SELECT DISTINCT aandeel_id FROM PF_transactions WHERE user_id = @userId AND aandeel_id IS NOT NULL)) AS max_price_date,
              (SELECT COUNT(1) FROM PF_transactions WHERE user_id = @userId) AS tx_count
          `);
        const fc = freshnessCheck.recordset?.[0];
        if (fc && fc.tx_count > 0) {
          const todayIso = new Date().toISOString().split('T')[0];
          const dpvStr = fc.max_dpv_date ? new Date(fc.max_dpv_date).toISOString().split('T')[0] : null;
          const priceStr = fc.max_price_date ? new Date(fc.max_price_date).toISOString().split('T')[0] : null;
          if (!dpvStr || dpvStr < todayIso || (priceStr && dpvStr < priceStr)) {
            await recalculateUserPortfolioHistoryQuiet(userId || 1);
          }
        }
      } catch (autoErr) {
        console.warn('[getPortfolioValues] Auto-refresh check overgeslagen:', autoErr.message);
      }

      const query = `
        SELECT dpv.date, 
               CASE WHEN @isEur = 1 THEN dpv.total_value_eur ELSE dpv.total_value END AS total_value, 
               dpv.asset_xirr, dpv.account_xirr,
               CASE WHEN @isEur = 1 THEN dpv.net_invested_eur ELSE dpv.net_invested END AS net_invested,
               CASE WHEN @isEur = 1 THEN dpv.cumulative_dividends_eur ELSE dpv.cumulative_dividends END AS cumulative_dividends
        FROM DailyPortfolioValue dpv
        WHERE dpv.user_id = @userId AND dpv.date >= @startDate AND dpv.date <= @endDate
        ORDER BY dpv.date ASC
      `;
      const request = pool.request();
      request.input('userId', sql.Int, userId || 1);
      request.input('startDate', sql.Date, startDate);
      request.input('endDate', sql.Date, endDate);
      request.input('isEur', sql.Bit, isEur);
      
      const result = await request.query(query);
      portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: result.recordset });
      return result.recordset;
    }

    // Dynamic category history calculation (Optimized in Node.js to avoid SQL timeout)
    const txQuery = `
      SELECT pt.purchase_time, pt.aandeel_id, pt.transaction_type, pt.quantity, pt.price, pt.currency, 
             ISNULL(pt.fees, 0) AS fees, ISNULL(pt.taxes, 0) AS taxes,
             at.type_name AS asset_type
      FROM PF_transactions pt
      JOIN Stocks s ON pt.aandeel_id = s.aandeel_id
      JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
      WHERE pt.user_id = @userId
      ORDER BY pt.purchase_time ASC
    `;
    const txRequest = pool.request();
    txRequest.input('userId', sql.Int, userId || 1);
    const txResult = await txRequest.query(txQuery);
    const transactions = txResult.recordset;

    const filterTypes = assetTypes.split(',').map(t => t.trim().toUpperCase());
    const isMatchingType = (at) => {
      const u = String(at || '').toUpperCase().trim();
      return filterTypes.some(ft => {
        if (ft === 'STOCK' || ft === 'STOCKS' || ft === 'AANDELEN') {
          return u === 'STOCK' || u === 'STOCKS' || (!u.includes('ETF') && !u.includes('FUND'));
        }
        if (ft === 'ETF' || ft === 'ETFS' || ft === 'FUNDS') {
          return u.includes('ETF') || u.includes('FUND');
        }
        return u === ft;
      });
    };
    const relevantStockIds = [...new Set(
      transactions
        .filter(t => t.aandeel_id && t.asset_type && isMatchingType(t.asset_type))
        .map(t => Number(t.aandeel_id))
        .filter(id => Number.isInteger(id))
    )];

    if (relevantStockIds.length === 0) {
      portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: [] });
      return [];
    }

    // Haal ALLEEN prijzen op voor de relevante aandelen in deze asset-categorie (+ 7 dagen lookback voor start-weekend/feestdag)
    const priceQuery = `
      SELECT dcp.aandeel_id, dcp.date, dcp.closing_price
      FROM DailyClosingPrices dcp
      WHERE dcp.aandeel_id IN (${relevantStockIds.join(',')})
        AND dcp.date >= DATEADD(day, -7, @startDate) AND dcp.date <= @endDate
      ORDER BY dcp.date ASC
    `;
    const priceRequest = pool.request();
    priceRequest.input('startDate', sql.Date, startDate);
    priceRequest.input('endDate', sql.Date, endDate);
    const priceResult = await priceRequest.query(priceQuery);
    const closingPrices = priceResult.recordset;

    const fxQuery = `
      SELECT date, rate 
      FROM DailyExchangeRates 
      WHERE currency_pair = 'EURUSD' AND date <= @endDate
      ORDER BY date ASC
    `;
    const fxRequest = pool.request();
    fxRequest.input('endDate', sql.Date, endDate);
    const fxResult = await fxRequest.query(fxQuery);
    const fxRates = fxResult.recordset;

    // Map exchange rates by date
    const fxMap = {};
    let lastFx = 1.0;
    fxRates.forEach(r => {
      fxMap[r.date.toISOString().split('T')[0]] = r.rate;
    });

    const getFxRate = (dateStr) => {
      if (fxMap[dateStr] !== undefined) {
        lastFx = fxMap[dateStr];
      }
      return lastFx;
    };

    const fallbackPrices = {};
    const stockExchangeIsEur = {};
    const pricesMap = {};
    const datesSet = new Set();

    closingPrices.forEach(p => {
      const dateStr = p.date.toISOString().split('T')[0];
      if (dateStr < startDateStr) {
        fallbackPrices[p.aandeel_id] = p.closing_price;
      } else {
        datesSet.add(dateStr);
        if (!pricesMap[p.aandeel_id]) pricesMap[p.aandeel_id] = {};
        pricesMap[p.aandeel_id][dateStr] = p.closing_price;
      }
    });

    transactions.forEach(t => {
      if (t.asset_type && isMatchingType(t.asset_type)) {
        const dStr = new Date(t.purchase_time).toISOString().split('T')[0];
        if (dStr >= startDateStr && dStr <= endDateStr) {
          datesSet.add(dStr);
        }
      }
    });
    const sortedDates = Array.from(datesSet).sort();

    const dailyValues = [];
    const holdings = {};
    const netInvested = {};
    const cumulativeDividends = {};

    let txIdx = 0;

    // Fast-forward holdings prior to startDate
    while (txIdx < transactions.length) {
      const tx = transactions[txIdx];
      const txDateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
      if (txDateStr < startDateStr) {
        if (fallbackPrices[tx.aandeel_id] === undefined) {
          fallbackPrices[tx.aandeel_id] = tx.price;
        }
        stockExchangeIsEur[tx.aandeel_id] = tx.currency === 'EUR';

        if (isMatchingType(tx.asset_type)) {
          if (!holdings[tx.aandeel_id]) {
            holdings[tx.aandeel_id] = 0;
            netInvested[tx.aandeel_id] = 0;
            cumulativeDividends[tx.aandeel_id] = 0;
          }
          
          const fxRate = getFxRate(txDateStr);
          const isTxEur = tx.currency === 'EUR';
          
          let txAmt = (tx.quantity * tx.price) + tx.fees + tx.taxes;
          if (isEur) {
            if (!isTxEur) txAmt = txAmt / fxRate;
          } else {
            if (isTxEur) txAmt = txAmt * fxRate;
          }

          if (tx.transaction_type === 'BUY') {
            holdings[tx.aandeel_id] += tx.quantity;
            netInvested[tx.aandeel_id] += txAmt;
          } else if (tx.transaction_type === 'SELL') {
            holdings[tx.aandeel_id] -= tx.quantity;
            netInvested[tx.aandeel_id] -= txAmt;
          } else if (tx.transaction_type === 'DIVIDEND') {
            let divAmt = (tx.quantity * tx.price) - tx.taxes;
            if (isEur) {
              if (!isTxEur) divAmt = divAmt / fxRate;
            } else {
              if (isTxEur) divAmt = divAmt * fxRate;
            }
            cumulativeDividends[tx.aandeel_id] += divAmt;
          }
        }
        txIdx++;
      } else {
        break;
      }
    }

    const lastKnownPrices = { ...fallbackPrices };

    // Calculate values day-by-day in O(1) per stock per day
    sortedDates.forEach(dateStr => {
      while (txIdx < transactions.length) {
        const tx = transactions[txIdx];
        const txDateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
        if (txDateStr === dateStr) {
          lastKnownPrices[tx.aandeel_id] = tx.price;
          stockExchangeIsEur[tx.aandeel_id] = tx.currency === 'EUR';

          if (isMatchingType(tx.asset_type)) {
            if (!holdings[tx.aandeel_id]) {
              holdings[tx.aandeel_id] = 0;
              netInvested[tx.aandeel_id] = 0;
              cumulativeDividends[tx.aandeel_id] = 0;
            }

            const fxRate = getFxRate(dateStr);
            const isTxEur = tx.currency === 'EUR';

            let txAmt = (tx.quantity * tx.price) + tx.fees + tx.taxes;
            if (isEur) {
              if (!isTxEur) txAmt = txAmt / fxRate;
            } else {
              if (isTxEur) txAmt = txAmt * fxRate;
            }

            if (tx.transaction_type === 'BUY') {
              holdings[tx.aandeel_id] += tx.quantity;
              netInvested[tx.aandeel_id] += txAmt;
            } else if (tx.transaction_type === 'SELL') {
              holdings[tx.aandeel_id] -= tx.quantity;
              netInvested[tx.aandeel_id] -= txAmt;
            } else if (tx.transaction_type === 'DIVIDEND') {
              let divAmt = (tx.quantity * tx.price) - tx.taxes;
              if (isEur) {
                if (!isTxEur) divAmt = divAmt / fxRate;
              } else {
                if (isTxEur) divAmt = divAmt * fxRate;
              }
              cumulativeDividends[tx.aandeel_id] += divAmt;
            }
          }
          txIdx++;
        } else {
          break;
        }
      }

      // Werk laatst bekende slotkoersen bij voor deze dag (O(1) lookup, geen .filter().sort() meer!)
      for (const stockId of relevantStockIds) {
        if (pricesMap[stockId] && pricesMap[stockId][dateStr] !== undefined) {
          lastKnownPrices[stockId] = pricesMap[stockId][dateStr];
        }
      }

      let dayVal = 0;
      let dayNetInvested = 0;
      let dayCumulativeDividends = 0;

      const fxRate = getFxRate(dateStr);

      for (const [aandeel_id, qty] of Object.entries(holdings)) {
        if (qty > 0.00001) {
          const price = lastKnownPrices[aandeel_id] || 0;
          const isAssetEur = stockExchangeIsEur[aandeel_id];
          let priceInTarget = price;
          if (isEur) {
            if (!isAssetEur) priceInTarget = price / fxRate;
          } else {
            if (isAssetEur) priceInTarget = price * fxRate;
          }

          dayVal += qty * priceInTarget;
          dayNetInvested += netInvested[aandeel_id] || 0;
          dayCumulativeDividends += cumulativeDividends[aandeel_id] || 0;
        }
      }

      dailyValues.push({
        date: new Date(`${dateStr}T00:00:00.000Z`),
        total_value: dayVal,
        asset_xirr: 0,
        account_xirr: 0,
        net_invested: dayNetInvested,
        cumulative_dividends: dayCumulativeDividends
      });
    });

    portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: dailyValues });
    return dailyValues;
  })();

  portfolioInFlightRequests.set(cacheKey, computePromise);
  try {
    const data = await computePromise;
    return res.status(200).json(data);
  } catch (error) {
    console.error("Fout bij het ophalen van portfolio waarden:", error);
    return res.status(500).json({ message: "Serverfout bij het ophalen van portfolio waarden." });
  } finally {
    portfolioInFlightRequests.delete(cacheKey);
  }
};

const calculateReturns = async (req, res) => {
  try {
    const userId = getEffectiveUserId(req);
    const { period } = req.query;

    let dateFilter;
    switch (period) {
      case '1M': dateFilter = new Date(); dateFilter.setMonth(dateFilter.getMonth() - 1); break;
      case '3M': dateFilter = new Date(); dateFilter.setMonth(dateFilter.getMonth() - 3); break;
      case '6M': dateFilter = new Date(); dateFilter.setMonth(dateFilter.getMonth() - 6); break;
      case '1Y': dateFilter = new Date(); dateFilter.setFullYear(dateFilter.getFullYear() - 1); break;
      case '2Y': dateFilter = new Date(); dateFilter.setFullYear(dateFilter.getFullYear() - 2); break;
      case '5Y': dateFilter = new Date(); dateFilter.setFullYear(dateFilter.getFullYear() - 5); break;
      case 'All': default: dateFilter = null; break;
    }

    const pool = await sql.connect(config);
    const request = pool.request();
    request.input('userId', sql.Int, userId);
    if (dateFilter) {
      request.input('dateFilter', sql.Date, dateFilter);
    }

    const query = `
      WITH TransactionsPerDate AS (
        SELECT
          CONVERT(DATE, t.purchase_time) AS transaction_date,
          SUM(CASE
            WHEN t.transaction_type = 'BUY' THEN 
              CASE WHEN t.currency = 'EUR' THEN (t.quantity * t.price) * ISNULL(er.rate, 1) ELSE t.quantity * t.price END
            WHEN t.transaction_type = 'SELL' THEN 
              CASE WHEN t.currency = 'EUR' THEN -(t.quantity * t.price) * ISNULL(er.rate, 1) ELSE -(t.quantity * t.price) END
            ELSE 0
          END) AS total_transaction_value
        FROM PF_transactions t
        OUTER APPLY (
            SELECT TOP 1 rate FROM DailyExchangeRates WHERE currency_pair = 'EURUSD' AND date <= CONVERT(DATE, t.purchase_time) ORDER BY date DESC
        ) er
        WHERE t.user_id = @userId
        ${dateFilter ? 'AND t.purchase_time >= @dateFilter' : ''}
        GROUP BY CONVERT(DATE, t.purchase_time)
      ),
      DailyReturns AS (
        SELECT
          dpv.date,
          dpv.total_value,
          ISNULL(tpd.total_transaction_value, 0) AS total_transaction_value,
          LAG(dpv.total_value) OVER (PARTITION BY dpv.user_id ORDER BY dpv.date) AS previous_total_value,
          CASE
            WHEN LAG(dpv.total_value) OVER (PARTITION BY dpv.user_id ORDER BY dpv.date) IS NULL THEN 1
            ELSE (dpv.total_value - ISNULL(tpd.total_transaction_value, 0)) /
                 LAG(dpv.total_value) OVER (PARTITION BY dpv.user_id ORDER BY dpv.date)
          END AS return_value
        FROM DailyPortfolioValue dpv
        LEFT JOIN TransactionsPerDate tpd
        ON dpv.date = tpd.transaction_date
        WHERE dpv.user_id = @userId
        ${dateFilter ? 'AND dpv.date >= @dateFilter' : ''}
      ),
      CumulativeReturns AS (
        SELECT
          date,
          total_value,
          total_transaction_value,
          previous_total_value,
          return_value,
          EXP(SUM(LOG(return_value)) OVER (PARTITION BY 1 ORDER BY date)) AS return_value_cumulative
        FROM DailyReturns
      )
      SELECT *
      FROM CumulativeReturns
      ORDER BY date ASC;
    `;

    const result = await request.query(query);
    const calculatedReturns = result.recordset;
    res.status(200).json({ calculatedReturns });
  } catch (error) {
    console.error('Fout bij het berekenen van rendement:', error);
    res.status(500).json({ message: 'Serverfout bij het berekenen van rendement.' });
  }
};

const getPortfolioReturns = async (req, res) => {
  try {
    const userId = getEffectiveUserId(req);
    const pool = await sql.connect(config);

    const result = await pool.request()
      .input('userId', sql.Int, userId)
      .query(`
        SELECT date, return_value
        FROM DailyPortfolioValue
        WHERE user_id = @userId
        ORDER BY date ASC;
      `);

    res.status(200).json(result.recordset);
  } catch (error) {
    console.error('Fout bij het ophalen van rendementen:', error);
    res.status(500).json({ message: 'Fout bij het ophalen van rendementen.' });
  }
};

const getCurrentPortfolioHoldings = async (req, res) => {
  const userId = getEffectiveUserId(req);
  const { period, customStartDate, customEndDate, currency, asOfDate } = req.query;
  const isEur = currency === 'EUR' || !currency ? 1 : 0;
  const cacheKey = `holdings_v2_${userId}_${period || 'All'}_${customStartDate || ''}_${customEndDate || ''}_${asOfDate || ''}_${isEur}`;

  const cached = portfolioValuesCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
    return res.status(200).json(cached.data);
  }

  if (portfolioInFlightRequests.has(cacheKey)) {
    try {
      const data = await portfolioInFlightRequests.get(cacheKey);
      return res.status(200).json(data);
    } catch (err) {
      return res.status(500).json({ message: 'Serverfout bij ophalen van actuele holdings.' });
    }
  }

  const computePromise = (async () => {
    let { endDate } = parseDateRange(period, customStartDate, customEndDate);
    if (asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(String(asOfDate).trim())) {
      endDate = new Date(`${String(asOfDate).trim()}T23:59:59.999Z`);
    }
    const pool = await sql.connect(config);

    // 1. Haal alle transacties, wisselkoers en slotkoersen op voor de accurate Moving Average Cost Basis
    const txQuery = `
      SELECT 
        t.id, t.aandeel_id, 
        COALESCE(NULLIF(t.broker_id, 0), CASE WHEN t.currency = 'USD' THEN 1 ELSE 2 END) AS broker_id,
        COALESCE(b.name, CASE WHEN t.broker_id = 1 OR t.import_source LIKE '%etoro%' THEN 'Etoro' WHEN t.broker_id = 2 OR t.import_source LIKE '%degiro%' THEN 'Degiro' WHEN t.currency = 'USD' THEN 'Etoro' ELSE 'Degiro' END) AS broker_name,
        t.transaction_type, t.quantity, t.price, t.currency, t.taxes, t.purchase_time,
        s.ticker_symbol AS ticker, s.name, s.isin, s.tob_rate,
        CASE WHEN UPPER(ISNULL(at.type_name, '')) IN ('STOCK', 'STOCKS', 'EQUITY') THEN 'Stocks' WHEN UPPER(ISNULL(at.type_name, '')) IN ('ETF', 'ETFS', 'FUND') THEN 'ETF' ELSE ISNULL(at.type_name, 'Stocks') END AS asset_type
      FROM PF_transactions t
      LEFT JOIN Stocks s ON t.aandeel_id = s.aandeel_id
      LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
      LEFT JOIN Brokers b ON t.broker_id = b.broker_id
      WHERE t.user_id = @userId AND t.aandeel_id IS NOT NULL AND t.purchase_time <= @endDate
      ORDER BY t.purchase_time ASC, t.id ASC
    `;

    const [txRes, fxRes] = await Promise.all([
      pool.request().input('userId', sql.Int, userId).input('endDate', sql.DateTime, endDate).query(txQuery),
      pool.request().input('endDate', sql.DateTime, endDate).query(`
        SELECT TOP 1 rate FROM DailyExchangeRates WHERE currency_pair = 'EURUSD' AND date <= @endDate ORDER BY date DESC
      `)
    ]);

    const fxRate = Number(fxRes.recordset[0]?.rate || 1.13);
    const transactions = txRes.recordset || [];

    if (transactions.length === 0) {
      portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: [] });
      return res.status(200).json([]);
    }

    const stockIds = [...new Set(transactions.map(t => Number(t.aandeel_id)).filter(Boolean))];

    // Haal de meest recente slotkoers op tot @endDate voor elke aandeel_id
    const pricesRes = await pool.request()
      .input('endDate', sql.DateTime, endDate)
      .query(`
        SELECT dcp.aandeel_id, dcp.closing_price
        FROM DailyClosingPrices dcp
        INNER JOIN (
          SELECT aandeel_id, MAX(date) AS max_date
          FROM DailyClosingPrices
          WHERE aandeel_id IN (${stockIds.join(',')}) AND date <= @endDate
          GROUP BY aandeel_id
        ) latest ON dcp.aandeel_id = latest.aandeel_id AND dcp.date = latest.max_date
      `);

    const priceMap = {};
    for (const p of (pricesRes.recordset || [])) {
      priceMap[p.aandeel_id] = Number(p.closing_price || 0);
    }

    // Chronologische berekening van Weighted Moving Average Cost Basis
    const stockMap = new Map();

    for (const tx of transactions) {
      const sid = tx.aandeel_id;
      if (!stockMap.has(sid)) {
        stockMap.set(sid, {
          aandeel_id: sid,
          ticker: tx.ticker,
          name: tx.name,
          isin: tx.isin || null,
          tob_rate: tx.tob_rate !== undefined && tx.tob_rate !== null ? Number(tx.tob_rate) : null,
          asset_type: tx.asset_type,
          lastTxPrice: Number(tx.price || 0),
          lastTxCurrency: tx.currency,
          brokerMap: new Map()
        });
      }
      const sEntry = stockMap.get(sid);
      sEntry.lastTxPrice = Number(tx.price || 0);
      sEntry.lastTxCurrency = tx.currency;

      const bName = String(tx.broker_name || (tx.broker_id === 1 ? 'Etoro' : 'Degiro')).trim();
      if (!sEntry.brokerMap.has(bName)) {
        sEntry.brokerMap.set(bName, {
          broker_id: tx.broker_id,
          broker_name: bName,
          qty: 0,
          invEur: 0,
          invUsd: 0,
          divEur: 0,
          divUsd: 0
        });
      }
      const bState = sEntry.brokerMap.get(bName);
      const qty = Number(tx.quantity || 0);
      const price = Number(tx.price || 0);

      if (tx.transaction_type === 'BUY') {
        bState.qty += qty;
        if (tx.currency === 'EUR') bState.invEur += qty * price;
        else bState.invUsd += qty * price;
      } else if (tx.transaction_type === 'SELL') {
        // Verminder inleg proportioneel met de gemiddelde aankoopprijs (geen negatieve inleg!)
        const avgCostEur = bState.qty > 0 ? (bState.invEur / bState.qty) : 0;
        const avgCostUsd = bState.qty > 0 ? (bState.invUsd / bState.qty) : 0;
        bState.invEur = Math.max(0, bState.invEur - (qty * avgCostEur));
        bState.invUsd = Math.max(0, bState.invUsd - (qty * avgCostUsd));
        bState.qty = Math.max(0, bState.qty - qty);
      } else if (tx.transaction_type === 'DIVIDEND') {
        const divNet = Math.max(0, (qty * price) - Number(tx.taxes || 0));
        if (tx.currency === 'EUR') bState.divEur += divNet;
        else bState.divUsd += divNet;
      }
    }

    // Stel holdings samen
    const unweightedHoldings = [];
    let totalPortfolioVal = 0;

    for (const s of stockMap.values()) {
      let totQty = 0;
      let totInvEur = 0;
      let totInvUsd = 0;
      let totDivEur = 0;
      let totDivUsd = 0;
      const brokersList = [];

      const isNativeEur = (s.ticker.endsWith('.DE') || s.ticker.endsWith('.AS') || s.ticker.endsWith('.BR') || s.ticker.endsWith('.PA') || s.asset_type === 'ETF');
      const rawPrice = priceMap[s.aandeel_id] || s.lastTxPrice || 0;
      
      const priceInTarget = isEur
        ? (isNativeEur ? rawPrice : rawPrice / fxRate)
        : (isNativeEur ? rawPrice * fxRate : rawPrice);

      for (const b of s.brokerMap.values()) {
        const bDiv = isEur
          ? (b.divEur + (b.divUsd / fxRate))
          : ((b.divEur * fxRate) + b.divUsd);
        totDivEur += b.divEur;
        totDivUsd += b.divUsd;

        if (b.qty <= 0.0001) continue;

        totQty += b.qty;
        totInvEur += b.invEur;
        totInvUsd += b.invUsd;

        const bInv = isEur
          ? (b.invEur + (b.invUsd / fxRate))
          : ((b.invEur * fxRate) + b.invUsd);
        const bVal = b.qty * priceInTarget;
        const bGain = bVal - bInv;
        const bGainPct = bInv > 0 ? (bGain / bInv) * 100 : 0;

        brokersList.push({
          broker_id: b.broker_id,
          broker_name: b.broker_name,
          quantity: Number(b.qty.toFixed(5)),
          value: Number(bVal.toFixed(2)),
          total_invested: Number(bInv.toFixed(2)),
          average_price: b.qty > 0 ? Number((bInv / b.qty).toFixed(2)) : 0,
          cumulative_dividends: Number(bDiv.toFixed(2)),
          gainLoss: Number(bGain.toFixed(2)),
          gainLossPercent: Number(bGainPct.toFixed(2))
        });
      }

      if (totQty <= 0.0001) continue;

      brokersList.sort((a, b) => b.value - a.value);
      const primaryBroker = brokersList.map(b => b.broker_name).join(' + ');

      const totInv = isEur
        ? (totInvEur + (totInvUsd / fxRate))
        : ((totInvEur * fxRate) + totInvUsd);
      const totVal = totQty * priceInTarget;
      const totGain = totVal - totInv;
      const totGainPct = totInv > 0 ? (totGain / totInv) * 100 : 0;
      const totDiv = isEur
        ? (totDivEur + (totDivUsd / fxRate))
        : ((totDivEur * fxRate) + totDivUsd);

      totalPortfolioVal += totVal;

      unweightedHoldings.push({
        aandeel_id: s.aandeel_id,
        ticker: s.ticker,
        name: s.name,
        isin: s.isin,
        tob_rate: s.tob_rate,
        asset_type: s.asset_type,
        quantity: Number(totQty.toFixed(5)),
        fx_rate: fxRate,
        native_currency: isNativeEur ? 'EUR' : 'USD',
        price: Number(priceInTarget.toFixed(2)),
        value: Number(totVal.toFixed(2)),
        total_invested: Number(totInv.toFixed(2)),
        cumulative_dividends: Number(totDiv.toFixed(2)),
        average_price: totQty > 0 ? Number((totInv / totQty).toFixed(2)) : 0,
        gainLoss: Number(totGain.toFixed(2)),
        gainLossPercent: Number(totGainPct.toFixed(2)),
        irr: Number(totGainPct.toFixed(2)),
        primary_broker: primaryBroker,
        broker_name: brokersList.length === 1 ? brokersList[0].broker_name : primaryBroker,
        brokers: brokersList
      });
    }

    const enrichedHoldings = unweightedHoldings.map(h => ({
      ...h,
      weight: totalPortfolioVal > 0 ? Number(((h.value / totalPortfolioVal) * 100).toFixed(2)) : 0
    })).sort((a, b) => b.value - a.value);

    portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: enrichedHoldings });
    return enrichedHoldings;
  })();

  portfolioInFlightRequests.set(cacheKey, computePromise);
  try {
    const data = await computePromise;
    return res.status(200).json(data);
  } catch (error) {
    console.error('Fout bij het ophalen van actuele holdings:', error);
    return res.status(500).json({ message: 'Serverfout bij ophalen van actuele holdings.' });
  } finally {
    portfolioInFlightRequests.delete(cacheKey);
  }
};

// NIEUW: Historische Portfolio Tijdmachine voor het echte gebruikers-portfolio (dag-voor-dag / transactiedag snapshots met broker-uitsplitsing)
const getPortfolioHistoryTimeline = async (req, res) => {
  const userId = getEffectiveUserId(req);
  const { currency } = req.query;
  const isEur = currency === 'EUR' || !currency ? true : false;
  const cacheKey = `history_timeline_v2_${userId}_${isEur ? 'EUR' : 'USD'}`;

  const cached = portfolioValuesCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
    return res.status(200).json(cached.data);
  }

  try {
    const pool = await sql.connect(config);

    // 1. Haal alle transacties van de gebruiker chronologisch op
    const txRes = await pool.request()
      .input('userId', sql.Int, userId)
      .query(`
        SELECT 
          t.id, t.aandeel_id, 
          COALESCE(NULLIF(t.broker_id, 0), CASE WHEN t.currency = 'USD' THEN 1 ELSE 2 END) AS broker_id,
          t.transaction_type, t.quantity, t.price, t.currency,
          ISNULL(t.fees, 0) AS fees, ISNULL(t.taxes, 0) AS taxes, t.purchase_time,
          s.ticker_symbol AS ticker, s.name AS stock_name,
          CASE WHEN UPPER(ISNULL(at.type_name, '')) IN ('STOCK', 'STOCKS', 'EQUITY') THEN 'Stocks' WHEN UPPER(ISNULL(at.type_name, '')) IN ('ETF', 'ETFS', 'FUND') THEN 'ETF' ELSE ISNULL(at.type_name, 'Stocks') END AS asset_type,
          COALESCE(b.name, CASE WHEN t.broker_id = 1 OR t.import_source LIKE '%etoro%' THEN 'Etoro' WHEN t.broker_id = 2 OR t.import_source LIKE '%degiro%' THEN 'Degiro' WHEN t.currency = 'USD' THEN 'Etoro' ELSE 'Degiro' END) AS broker_name
        FROM PF_transactions t
        LEFT JOIN Stocks s ON t.aandeel_id = s.aandeel_id
        LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
        LEFT JOIN Brokers b ON t.broker_id = b.broker_id
        WHERE t.user_id = @userId
        ORDER BY t.purchase_time ASC, t.id ASC
      `);

    const transactions = txRes.recordset || [];
    if (transactions.length === 0) {
      return res.status(200).json({ timeline: [], availableBrokers: [], availableYears: [] });
    }

    const stockIds = [...new Set(transactions.map(t => Number(t.aandeel_id)).filter(Boolean))];
    const firstDateStr = new Date(transactions[0].purchase_time).toISOString().split('T')[0];
    const todayStr = new Date().toISOString().split('T')[0];

    // 2. Haal slotkoersen, wisselkoersen en actuele broker cash op
    const [pricesRes, fxRes, credRes, availRes] = await Promise.all([
      pool.request()
        .input('firstDate', sql.Date, new Date(firstDateStr))
        .query(`
          SELECT aandeel_id, CAST(date AS DATE) AS date, closing_price
          FROM DailyClosingPrices
          WHERE aandeel_id IN (${stockIds.length > 0 ? stockIds.join(',') : '0'})
            AND date >= DATEADD(day, -10, @firstDate)
          ORDER BY date ASC
        `),
      pool.request().query(`
        SELECT CAST(date AS DATE) AS date, rate
        FROM DailyExchangeRates
        WHERE currency_pair = 'EURUSD'
        ORDER BY date ASC
      `),
      pool.request()
        .input('userId', sql.Int, userId)
        .query(`
          SELECT broker_name, cash_balance, cash_currency
          FROM UserBrokerCredentials
          WHERE user_id = @userId
        `),
      pool.request()
        .input('userId', sql.Int, userId)
        .query(`
          WITH LatestBalances AS (
            SELECT ab.balance_type_id, ab.amount,
                   ROW_NUMBER() OVER (PARTITION BY ab.balance_type_id ORDER BY ab.update_date DESC, ab.balance_id DESC) as rn
            FROM AvailableBalances ab
            WHERE ab.user_id = @userId
          )
          SELECT balance_type_id, amount
          FROM LatestBalances
          WHERE rn = 1
        `)
    ]);

    // Huidige geverifieerde cashbalansen als referentiepunt
    let currentDegiroCashEur = 0;
    let currentEtoroCashUsd = 0;
    for (const c of (credRes.recordset || [])) {
      const b = String(c.broker_name || '').toLowerCase();
      if (b.includes('degiro')) currentDegiroCashEur = Number(c.cash_balance || 0);
      else if (b.includes('etoro')) currentEtoroCashUsd = Number(c.cash_balance || 0);
    }
    let currentOtherCashEur = 0;
    for (const a of (availRes.recordset || [])) {
      if (Number(a.balance_type_id) > 2) currentOtherCashEur += Number(a.amount || 0);
    }

    // Cashflows per transactie voorbereiden
    const txCashFlows = transactions.map(tx => {
      const isEtoro = Number(tx.broker_id) === 1 || String(tx.currency).toUpperCase() === 'USD' || String(tx.broker_name).toLowerCase().includes('etoro');
      const qty = Number(tx.quantity || 0);
      const price = Number(tx.price || 0);
      const gross = qty * price;
      const fees = Number(tx.fees || 0);
      const taxes = Number(tx.taxes || 0);
      let flow = 0;
      if (tx.transaction_type === 'DEPOSIT') flow = gross;
      else if (tx.transaction_type === 'WITHDRAWAL') flow = -gross;
      else if (tx.transaction_type === 'BUY') flow = -(gross + fees + taxes);
      else if (tx.transaction_type === 'SELL') flow = gross - fees - taxes;
      else if (tx.transaction_type === 'DIVIDEND') flow = gross - taxes;
      return {
        date: new Date(tx.purchase_time).toISOString().split('T')[0],
        isEtoro,
        flow
      };
    });

    const fxMap = {};
    let lastKnownFx = 1.10;
    for (const r of (fxRes.recordset || [])) {
      const dStr = new Date(r.date).toISOString().split('T')[0];
      fxMap[dStr] = Number(r.rate || 1.10);
    }

    const pricesByDateMap = {};
    const allDatesSet = new Set();
    const lastKnownPriceByStock = {};
    const stockMeta = {};

    for (const t of transactions) {
      const sid = Number(t.aandeel_id);
      const ticker = String(t.ticker || '').trim();
      const assetType = String(t.asset_type || 'Stocks').trim();
      const isNativeEur = ticker.endsWith('.DE') || ticker.endsWith('.AS') || ticker.endsWith('.BR') || ticker.endsWith('.PA') || assetType.toUpperCase() === 'ETF' || t.currency === 'EUR';
      if (!stockMeta[sid]) {
        stockMeta[sid] = {
          aandeel_id: sid,
          ticker,
          name: t.stock_name || ticker,
          asset_type: assetType,
          isNativeEur
        };
      }
      const dStr = new Date(t.purchase_time).toISOString().split('T')[0];
      allDatesSet.add(dStr);
    }

    for (const p of (pricesRes.recordset || [])) {
      const dStr = new Date(p.date).toISOString().split('T')[0];
      if (dStr < firstDateStr) {
        lastKnownPriceByStock[p.aandeel_id] = Number(p.closing_price || 0);
      } else {
        allDatesSet.add(dStr);
        if (!pricesByDateMap[dStr]) pricesByDateMap[dStr] = {};
        pricesByDateMap[dStr][p.aandeel_id] = Number(p.closing_price || 0);
      }
    }
    allDatesSet.add(todayStr);

    // Vul elke kalenderdag tussen eerste transactie en vandaag aan zodat het portfolio op elke dag te bekijken is
    // (dagen zonder nieuwe slotkoers houden automatisch de laatst bekende koers vast via lastKnownPriceByStock)
    const startCursor = new Date(`${firstDateStr}T00:00:00Z`);
    const endCursor = new Date(`${todayStr}T00:00:00Z`);
    const totalDays = Math.max(0, Math.round((endCursor - startCursor) / (24 * 60 * 60 * 1000)));
    const dailyStart = totalDays > 2000
      ? new Date(endCursor.getTime() - 2000 * 24 * 60 * 60 * 1000)
      : startCursor;

    for (let d = new Date(dailyStart); d <= endCursor; d.setUTCDate(d.getUTCDate() + 1)) {
      allDatesSet.add(d.toISOString().split('T')[0]);
    }

    const sortedDates = Array.from(allDatesSet).sort();

    // State per stock & per broker: Map<stockId, Map<brokerName, { qty, invEur, invUsd, divEur, divUsd }>>
    const stateByStock = new Map();
    const availableBrokersSet = new Set();
    let txIdx = 0;

    const timeline = [];

    for (let dIdx = 0; dIdx < sortedDates.length; dIdx++) {
      const dateStr = sortedDates[dIdx];
      if (fxMap[dateStr] !== undefined) {
        lastKnownFx = fxMap[dateStr];
      }
      const fx = lastKnownFx || 1.10;

      // Update slotkoersen van deze dag
      const dayPrices = pricesByDateMap[dateStr];
      if (dayPrices) {
        for (const [sidStr, pr] of Object.entries(dayPrices)) {
          lastKnownPriceByStock[sidStr] = pr;
        }
      }

      const tradesOnDate = [];
      while (txIdx < transactions.length) {
        const tx = transactions[txIdx];
        const txDateStr = new Date(tx.purchase_time).toISOString().split('T')[0];
        if (txDateStr > dateStr) break;

        const sid = Number(tx.aandeel_id);
        const brokerName = String(tx.broker_name || 'Onbekend').trim();
        availableBrokersSet.add(brokerName);

        if (sid) {
          if (!stateByStock.has(sid)) stateByStock.set(sid, new Map());
          const brokerMap = stateByStock.get(sid);
          if (!brokerMap.has(brokerName)) {
            brokerMap.set(brokerName, { qty: 0, invEur: 0, invUsd: 0, divEur: 0, divUsd: 0 });
          }
          const bState = brokerMap.get(brokerName);

          const qty = Number(tx.quantity || 0);
          const price = Number(tx.price || 0);
          if (!lastKnownPriceByStock[sid]) lastKnownPriceByStock[sid] = price;

          if (tx.transaction_type === 'BUY') {
            bState.qty += qty;
            if (tx.currency === 'EUR') bState.invEur += qty * price;
            else bState.invUsd += qty * price;
          } else if (tx.transaction_type === 'SELL') {
            // Verminder inleg proportioneel met gewogen gemiddelde aankoopprijs (geen negatieve inleg!)
            const avgCostEur = bState.qty > 0 ? (bState.invEur / bState.qty) : 0;
            const avgCostUsd = bState.qty > 0 ? (bState.invUsd / bState.qty) : 0;
            bState.invEur = Math.max(0, bState.invEur - (qty * avgCostEur));
            bState.invUsd = Math.max(0, bState.invUsd - (qty * avgCostUsd));
            bState.qty = Math.max(0, bState.qty - qty);
          } else if (tx.transaction_type === 'DIVIDEND') {
            const divNet = Math.max(0, (qty * price) - Number(tx.taxes || 0));
            if (tx.currency === 'EUR') bState.divEur += divNet;
            else bState.divUsd += divNet;
          }
        }

        if (txDateStr === dateStr) {
          tradesOnDate.push({
            type: tx.transaction_type,
            ticker: tx.ticker || (tx.transaction_type === 'DEPOSIT' ? 'Storting' : (tx.transaction_type === 'WITHDRAWAL' ? 'Opname' : 'Cash')),
            name: tx.stock_name || (tx.transaction_type === 'DEPOSIT' ? 'Cash Storting' : (tx.transaction_type === 'WITHDRAWAL' ? 'Cash Opname' : tx.ticker || 'Transactie')),
            quantity: Number(Number(tx.quantity || 0).toFixed(4)),
            price: Number(Number(tx.price || 0).toFixed(2)),
            currency: tx.currency,
            broker_name: brokerName
          });
        }
        txIdx++;
      }

      // Bereken dynamische historische cash op deze datum
      let degiroFlowAfter = 0;
      let etoroFlowAfter = 0;
      for (let i = txCashFlows.length - 1; i >= 0; i--) {
        const cf = txCashFlows[i];
        if (cf.date <= dateStr) break;
        if (cf.isEtoro) etoroFlowAfter += cf.flow;
        else degiroFlowAfter += cf.flow;
      }
      const degiroCashAtDate = Math.max(0, currentDegiroCashEur - degiroFlowAfter);
      const etoroCashAtDate = Math.max(0, currentEtoroCashUsd - etoroFlowAfter);
      const totalCashAtDate = isEur
        ? (degiroCashAtDate + (etoroCashAtDate / fx) + currentOtherCashEur)
        : ((degiroCashAtDate * fx) + etoroCashAtDate + (currentOtherCashEur * fx));

      const hadTradeToday = tradesOnDate.length > 0;
      const isLastDay = dIdx === sortedDates.length - 1;
      // Neem elke transactiedag, elke 5de handelsdag (~wekelijks) en de laatste dag op in de slider
      if (!hadTradeToday && !isLastDay && dIdx % 5 !== 0) {
        continue;
      }

      const snapshotHoldings = [];
      let dayTotalVal = 0;
      let dayTotalInv = 0;
      let dayTotalDiv = 0;

      for (const [sid, brokerMap] of stateByStock.entries()) {
        const meta = stockMeta[sid];
        if (!meta) continue;
        const rawPrice = Number(lastKnownPriceByStock[sid] || 0);
        const priceInTarget = isEur
          ? (meta.isNativeEur ? rawPrice : rawPrice / fx)
          : (meta.isNativeEur ? rawPrice * fx : rawPrice);

        let stockQty = 0;
        let stockInv = 0;
        let stockDiv = 0;
        const brokersList = [];

        for (const [bName, bState] of brokerMap.entries()) {
          const bDiv = isEur
            ? (bState.divEur + (bState.divUsd / fx))
            : ((bState.divEur * fx) + bState.divUsd);
          stockDiv += bDiv;

          if (bState.qty <= 0.0001) continue;
          const bInv = isEur
            ? (bState.invEur + (bState.invUsd / fx))
            : ((bState.invEur * fx) + bState.invUsd);
          const bVal = bState.qty * priceInTarget;
          const bGain = bVal - bInv;
          const bGainPct = bInv > 0 ? (bGain / bInv) * 100 : 0;

          stockQty += bState.qty;
          stockInv += bInv;

          brokersList.push({
            broker_name: bName,
            quantity: Number(bState.qty.toFixed(5)),
            value: Number(bVal.toFixed(2)),
            total_invested: Number(bInv.toFixed(2)),
            average_price: bState.qty > 0 ? Number((bInv / bState.qty).toFixed(2)) : 0,
            cumulative_dividends: Number(bDiv.toFixed(2)),
            gainLoss: Number(bGain.toFixed(2)),
            gainLossPercent: Number(bGainPct.toFixed(2))
          });
        }

        dayTotalDiv += stockDiv;
        if (stockQty <= 0.0001) continue;

        brokersList.sort((a, b) => b.value - a.value);
        const stockVal = stockQty * priceInTarget;
        const stockGain = stockVal - stockInv;
        const stockGainPct = stockInv > 0 ? (stockGain / stockInv) * 100 : 0;
        const primaryBroker = brokersList.map(b => b.broker_name).join(' + ');

        dayTotalVal += stockVal;
        dayTotalInv += stockInv;

        snapshotHoldings.push({
          aandeel_id: sid,
          ticker: meta.ticker,
          name: meta.name,
          asset_type: meta.asset_type,
          quantity: Number(stockQty.toFixed(5)),
          price: Number(priceInTarget.toFixed(2)),
          value: Number(stockVal.toFixed(2)),
          total_invested: Number(stockInv.toFixed(2)),
          average_price: stockQty > 0 ? Number((stockInv / stockQty).toFixed(2)) : 0,
          cumulative_dividends: Number(stockDiv.toFixed(2)),
          gainLoss: Number(stockGain.toFixed(2)),
          gainLossPercent: Number(stockGainPct.toFixed(2)),
          irr: Number(stockGainPct.toFixed(2)),
          primary_broker: primaryBroker,
          broker_name: brokersList.length === 1 ? brokersList[0].broker_name : primaryBroker,
          brokers: brokersList
        });
      }

      // Bereken gewicht % per holding en sorteer op waarde DESC
      snapshotHoldings.forEach(h => {
        h.weight = dayTotalVal > 0 ? Number(((h.value / dayTotalVal) * 100).toFixed(2)) : 0;
      });
      snapshotHoldings.sort((a, b) => b.value - a.value);

      const dayGain = dayTotalVal - dayTotalInv;
      const dayGainPct = dayTotalInv > 0 ? (dayGain / dayTotalInv) * 100 : 0;

      // Bereken snapshot totalen per broker voor deze dag
      const dayBrokerMap = new Map();
      snapshotHoldings.forEach(h => {
        (h.brokers || []).forEach(b => {
          const bName = String(b.broker_name || 'Etoro').trim();
          if (bName && bName !== 'Onbekend') {
            if (!dayBrokerMap.has(bName)) {
              dayBrokerMap.set(bName, { broker_name: bName, value: 0, invested: 0, gainLoss: 0, count: 0 });
            }
            const e = dayBrokerMap.get(bName);
            e.value += Number(b.value || 0);
            e.invested += Number(b.total_invested || 0);
            e.gainLoss += Number(b.gainLoss || 0);
            e.count += 1;
          }
        });
      });
      const dayBrokerTotals = Array.from(dayBrokerMap.values()).map(b => ({
        ...b,
        value: Number(b.value.toFixed(2)),
        invested: Number(b.invested.toFixed(2)),
        gainLoss: Number(b.gainLoss.toFixed(2)),
        percentage: dayTotalVal > 0 ? Number(((b.value / dayTotalVal) * 100).toFixed(2)) : 0
      })).sort((a, b) => b.value - a.value);

      // Voeg berekende broker cash toe
      const degiroTotalEntry = dayBrokerTotals.find(b => b.broker_name.toLowerCase().includes('degiro'));
      const etoroTotalEntry = dayBrokerTotals.find(b => b.broker_name.toLowerCase().includes('etoro'));
      if (degiroTotalEntry) degiroTotalEntry.cash = Number((isEur ? degiroCashAtDate : degiroCashAtDate * fx).toFixed(2));
      if (etoroTotalEntry) etoroTotalEntry.cash = Number((isEur ? etoroCashAtDate / fx : etoroCashAtDate).toFixed(2));

      timeline.push({
        date: dateStr,
        isToday: isLastDay,
        hadTrade: hadTradeToday,
        tradesOnDate,
        totalValue: Number(dayTotalVal.toFixed(2)),
        totalInvested: Number(dayTotalInv.toFixed(2)),
        totalGainLoss: Number(dayGain.toFixed(2)),
        totalGainLossPct: Number(dayGainPct.toFixed(2)),
        cumulativeDividends: Number(dayTotalDiv.toFixed(2)),
        cash: Number(totalCashAtDate.toFixed(2)),
        degiroCash: Number(degiroCashAtDate.toFixed(2)),
        etoroCash: Number(etoroCashAtDate.toFixed(2)),
        brokerTotals: dayBrokerTotals,
        holdings: snapshotHoldings
      });
    }

    const availableYears = Array.from(new Set(timeline.map(pt => pt.date.substring(0, 4))));
    const responsePayload = {
      timeline,
      availableBrokers: Array.from(availableBrokersSet).filter(b => b && b !== 'Onbekend'),
      availableYears
    };

    portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: responsePayload });
    return res.status(200).json(responsePayload);
  } catch (error) {
    console.error('Fout bij opbouwen historische portfolio tijdlijn:', error);
    return res.status(500).json({ message: 'Serverfout bij opbouwen historische portfolio tijdlijn.' });
  }
};

const getTransactions = async (req, res) => {
  const userId = getEffectiveUserId(req);
  const { period, customStartDate, customEndDate } = req.query;
  const cacheKey = `tx_${userId}_${period || 'All'}_${customStartDate || ''}_${customEndDate || ''}`;

  const cached = portfolioValuesCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
    return res.status(200).json(cached.data);
  }

  if (portfolioInFlightRequests.has(cacheKey)) {
    try {
      const data = await portfolioInFlightRequests.get(cacheKey);
      return res.status(200).json(data);
    } catch (err) {
      return res.status(500).json({ message: 'Serverfout bij ophalen van transacties.' });
    }
  }

  const computePromise = (async () => {
    const { startDate, endDate } = parseDateRange(period, customStartDate, customEndDate);
    const pool = await sql.connect(config);
    const result = await pool.request()
      .input('userId', sql.Int, userId)
      .input('startDate', sql.DateTime, startDate)
      .input('endDate', sql.DateTime, endDate)
      .query(`
        WITH DistinctStocks AS (
            SELECT DISTINCT aandeel_id FROM PF_transactions WHERE user_id = @userId AND aandeel_id IS NOT NULL
        ),
        BaselinePrices2025 AS (
            SELECT ds.aandeel_id, p.closing_price
            FROM DistinctStocks ds
            OUTER APPLY (
                SELECT TOP 1 closing_price 
                FROM DailyClosingPrices 
                WHERE aandeel_id = ds.aandeel_id AND date <= '2025-12-31' 
                ORDER BY date DESC
            ) p
        ),
        BaselineFx2025 AS (
            SELECT TOP 1 rate 
            FROM DailyExchangeRates 
            WHERE currency_pair = 'EURUSD' AND date <= '2025-12-31' 
            ORDER BY date DESC
        )
        SELECT t.*, s.ticker_symbol, s.name as stock_name, s.isin, s.tob_rate, at.type_name as asset_type,
               COALESCE(b.name, CASE WHEN t.broker_id = 1 OR t.import_source LIKE '%etoro%' THEN 'Etoro' WHEN t.broker_id = 2 OR t.import_source LIKE '%degiro%' THEN 'Degiro' WHEN t.currency = 'USD' THEN 'Etoro' ELSE 'Degiro' END) as broker_name,
               er.rate as historical_exchange_rate,
               p2025.closing_price as baseline_price_2025,
               er2025.rate as baseline_fx_rate_2025
        FROM PF_transactions t
        LEFT JOIN Stocks s ON t.aandeel_id = s.aandeel_id
        LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
        LEFT JOIN Brokers b ON t.broker_id = b.broker_id
        LEFT JOIN BaselinePrices2025 p2025 ON t.aandeel_id = p2025.aandeel_id
        OUTER APPLY (
            SELECT TOP 1 rate 
            FROM DailyExchangeRates 
            WHERE currency_pair = 'EURUSD' AND date <= CAST(t.purchase_time AS DATE) 
            ORDER BY date DESC
        ) er
        OUTER APPLY (
            SELECT rate FROM BaselineFx2025
        ) er2025
        WHERE t.user_id = @userId
        AND t.purchase_time >= @startDate AND t.purchase_time <= @endDate
        ORDER BY t.purchase_time DESC
      `);
    portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: result.recordset });
    return result.recordset;
  })();

  portfolioInFlightRequests.set(cacheKey, computePromise);
  try {
    const data = await computePromise;
    return res.status(200).json(data);
  } catch (error) {
    console.error('Fout bij het ophalen van transacties:', error);
    return res.status(500).json({ message: 'Serverfout bij ophalen van transacties.' });
  } finally {
    portfolioInFlightRequests.delete(cacheKey);
  }
};

const fetchAndStorePricesForStock = async (aandeel_id) => {
  try {
    const pool = await sql.connect(config);
    const stockQuery = `
      SELECT s.ticker_symbol, at.type_name as asset_type 
      FROM Stocks s
      LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
      WHERE s.aandeel_id = @aandeel_id
    `;
    const stockResult = await pool.request().input('aandeel_id', sql.Int, aandeel_id).query(stockQuery);
    if (stockResult.recordset.length === 0) return;
    const stock = stockResult.recordset[0];

    const today = new Date();
    const todayFormatted = today.toISOString().split("T")[0];
    const tenYearsAgo = new Date();
    tenYearsAgo.setFullYear(today.getFullYear() - 10);
    const apiFetchStartDateFormatted = tenYearsAgo.toISOString().split("T")[0];

    let apiData = [];
    if (stock.asset_type === 'ETF' || stock.asset_type === 'CRYPTO') {
      let yahooTicker = stock.ticker_symbol;
      if (stock.asset_type === 'CRYPTO') {
        if (!yahooTicker.includes('-')) {
          yahooTicker = `${yahooTicker}-EUR`;
        }
      } else if (!yahooTicker.includes('.')) {
        yahooTicker = `${yahooTicker}.DE`;
      }
      const period1 = Math.floor(tenYearsAgo.getTime() / 1000);
      const period2 = Math.floor(today.getTime() / 1000) + 86400;
      const apiUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooTicker}?interval=1d&period1=${period1}&period2=${period2}`;

      console.log(`[Background Sync] Ophalen van ${stock.asset_type} data voor ${stock.ticker_symbol} via Yahoo Finance: ${apiUrl}`);
      const response = await fetch(apiUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        }
      });
      if (response.ok) {
        const json = await response.json();
        const result = json.chart?.result?.[0];
        if (result) {
          const timestamps = result.timestamp || [];
          const closes = result.indicators?.quote?.[0]?.close || [];
          apiData = timestamps.map((ts, idx) => {
            if (closes[idx] === null || closes[idx] === undefined) return null;
            return {
              t: ts,
              c: closes[idx]
            };
          }).filter(Boolean);
        }
      }
    } else if (stock.asset_type === 'STOCK') {
      const apiKey = process.env.PROFIT_COM_API_KEY;
      if (apiKey && !stock.ticker_symbol.includes('.')) {
        const apiUrl = `https://api.profit.com/data-api/market-data/historical/daily/${stock.ticker_symbol}?start_date=${apiFetchStartDateFormatted}&end_date=${todayFormatted}&token=${apiKey}`;
        console.log(`[Background Sync] Ophalen van STOCK data voor ${stock.ticker_symbol} via Profit.com: ${apiUrl}`);
        try {
          const response = await fetch(apiUrl);
          if (response.ok) {
            apiData = await response.json();
          }
        } catch (pErr) {
          console.warn(`[Background Sync] Profit.com fout voor ${stock.ticker_symbol}:`, pErr.message);
        }
      }

      // Automatische Yahoo Finance fallback voor internationale aandelen (.BR, .AS, .PA, .DE) of als Profit.com niets vindt
      if (!apiData || apiData.length === 0) {
        const period1 = Math.floor(tenYearsAgo.getTime() / 1000);
        const period2 = Math.floor(today.getTime() / 1000) + 86400;
        const apiUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${stock.ticker_symbol}?interval=1d&period1=${period1}&period2=${period2}`;
        console.log(`[Background Sync] Ophalen van STOCK data voor ${stock.ticker_symbol} via Yahoo Finance: ${apiUrl}`);
        try {
          const response = await fetch(apiUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            }
          });
          if (response.ok) {
            const json = await response.json();
            const result = json.chart?.result?.[0];
            if (result) {
              const timestamps = result.timestamp || [];
              const closes = result.indicators?.quote?.[0]?.close || [];
              apiData = timestamps.map((ts, idx) => {
                if (closes[idx] === null || closes[idx] === undefined) return null;
                return {
                  t: ts,
                  c: closes[idx]
                };
              }).filter(Boolean);
            }
          }
        } catch (yErr) {
          console.warn(`[Background Sync] Yahoo Finance fout voor ${stock.ticker_symbol}:`, yErr.message);
        }
      }
    }

    if (apiData && apiData.length > 0) {
      console.log(`[Background Sync] Opslaan van ${apiData.length} prijsrecords voor ${stock.ticker_symbol}...`);
      for (const record of apiData) {
        if (!record || !record.t) continue;
        const recordDateStr = new Date(record.t * 1000).toISOString().split('T')[0];

        await pool.request()
          .input("aandeel_id", sql.Int, aandeel_id)
          .input("closing_price", sql.Decimal(18, 2), record.c)
          .input("date", sql.VarChar, recordDateStr)
          .input("last_updated_at", sql.DateTime, new Date())
          .query(`
            MERGE INTO DailyClosingPrices AS target
            USING (SELECT @aandeel_id AS aandeel_id, @closing_price AS closing_price, CAST(@date AS DATE) AS date) AS source
            ON target.date = source.date AND target.aandeel_id = source.aandeel_id
            WHEN MATCHED THEN UPDATE SET closing_price = source.closing_price, last_updated_at = @last_updated_at
            WHEN NOT MATCHED THEN INSERT (aandeel_id, closing_price, date, last_updated_at) VALUES (source.aandeel_id, source.closing_price, source.date, @last_updated_at);
          `);
      }
      console.log(`[Background Sync] Prijsdata succesvol gesynchroniseerd voor ${stock.ticker_symbol}.`);
    }
  } catch (error) {
    console.error(`[Background Sync Error] Fout bij prijs-synchronisatie voor aandeel_id ${aandeel_id}:`, error);
  }
};

const addTransaction = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen transacties toevoegen.' });
    }
    const user_id = getEffectiveUserId(req);
    const { aandeel_id, broker_id, transaction_type, quantity, currency, price, purchase_time, fees = 0, taxes = 0, exchange_rate = 1, import_source = 'manual' } = req.body;
    const effectiveBrokerId = Number(broker_id) > 0 ? Number(broker_id) : (currency === 'EUR' ? 2 : 1);
    const pool = await sql.connect(config);
    const isCash = ['DEPOSIT', 'WITHDRAWAL'].includes(transaction_type);
    
    // Check of transactie al bestaat
    const duplicateCheck = await pool.request()
      .input('user_id', sql.Int, user_id)
      .input('aandeel_id', sql.Int, isCash ? null : aandeel_id)
      .input('broker_id', sql.Int, effectiveBrokerId)
      .input('transaction_type', sql.VarChar, transaction_type)
      .input('quantity', sql.Decimal(18, 5), quantity)
      .input('price', sql.Decimal(18, 4), isCash ? 1 : price)
      .input('purchase_time', sql.DateTime, purchase_time)
      .query(`
        SELECT 1 FROM PF_transactions
        WHERE user_id = @user_id 
        AND (@aandeel_id IS NULL OR aandeel_id = @aandeel_id)
        AND (@broker_id IS NULL OR broker_id = @broker_id)
        AND transaction_type = @transaction_type 
        AND ABS(quantity - @quantity) < 0.0001
        AND ABS(price - @price) <= 0.015 
        AND CAST(purchase_time AS DATE) = CAST(@purchase_time AS DATE)
      `);

    if (duplicateCheck.recordset.length > 0) {
        return res.status(409).json({ message: 'Deze transactie bestaat al in de database (duplicaat).' });
    }

    const insertRes = await pool.request()
      .input('user_id', sql.Int, user_id)
      .input('aandeel_id', sql.Int, isCash ? null : aandeel_id)
      .input('broker_id', sql.Int, effectiveBrokerId)
      .input('transaction_type', sql.VarChar, transaction_type)
      .input('quantity', sql.Decimal(18, 5), quantity)
      .input('currency', sql.VarChar, currency)
      .input('price', sql.Decimal(18, 4), isCash ? 1 : price)
      .input('purchase_time', sql.DateTime, purchase_time)
      .input('fees', sql.Decimal(18, 4), fees)
      .input('taxes', sql.Decimal(18, 4), taxes)
      .input('exchange_rate', sql.Decimal(18, 6), exchange_rate)
      .input('import_source', sql.NVarChar, import_source)
      .query(`
        INSERT INTO PF_transactions (user_id, aandeel_id, broker_id, transaction_type, quantity, currency, price, purchase_time, fees, taxes, exchange_rate, import_source, created_at, updated_at)
        OUTPUT INSERTED.id
        VALUES (@user_id, @aandeel_id, @broker_id, @transaction_type, @quantity, @currency, @price, @purchase_time, @fees, @taxes, @exchange_rate, @import_source, GETDATE(), GETDATE())
      `);

    const insertedId = insertRes.recordset?.[0]?.id || null;

    if (aandeel_id && insertedId) {
      await autoAllocateTransactionToGoals(pool, {
        userId: user_id,
        transactionId: insertedId,
        aandeelId: aandeel_id,
        transactionType: transaction_type,
        quantity,
        price: isCash ? 1 : price,
        currency,
        purchaseTime: purchase_time
      });
    }

    // Synchroniseer prijzen op de achtergrond alleen indien aandeel_id aanwezig is
    if (aandeel_id) {
      fetchAndStorePricesForStock(aandeel_id);
    }
    clearPortfolioCache(user_id);
    autoSyncBrokerBalancesInternal(user_id).catch(e => console.warn('Auto cash sync error:', e.message));

    res.status(201).json({ message: 'Transactie succesvol toegevoegd', transaction_id: insertedId });
  } catch (error) {
    console.error('Fout bij toevoegen transactie:', error);
    res.status(500).json({ message: 'Serverfout bij toevoegen transactie' });
  }
};

const updateTransaction = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen transacties bewerken.' });
    }
    const { id } = req.params;
    const user_id = getEffectiveUserId(req);
    const { aandeel_id, broker_id, transaction_type, quantity, currency, price, purchase_time, fees = 0, taxes = 0, exchange_rate = 1, force = false } = req.body;
    const pool = await sql.connect(config);
    
    // Controleer of de transactie van deze gebruiker is en of hij afkomstig is van een broker import
    const existing = await pool.request()
      .input('id', sql.Int, id)
      .input('user_id', sql.Int, user_id)
      .query('SELECT import_source FROM PF_transactions WHERE id = @id AND user_id = @user_id');
    if (existing.recordset.length === 0) {
      return res.status(404).json({ message: 'Transactie niet gevonden voor deze gebruiker.' });
    }
    if (existing.recordset.length > 0) {
      const src = existing.recordset[0].import_source;
      if (src && src !== 'manual' && !force) {
        return res.status(403).json({ 
          message: `Deze transactie is automatisch geïmporteerd via ${src} en kan niet rechtstreeks worden aangepast om de zuiverheid van het grootboek te waarborgen.` 
        });
      }
    }

    const result = await pool.request()
      .input('id', sql.Int, id).input('user_id', sql.Int, user_id).input('aandeel_id', sql.Int, aandeel_id).input('broker_id', sql.Int, broker_id)
      .input('transaction_type', sql.VarChar, transaction_type).input('quantity', sql.Decimal(18, 5), quantity).input('currency', sql.VarChar, currency)
      .input('price', sql.Decimal(18, 4), price).input('purchase_time', sql.DateTime, purchase_time).input('fees', sql.Decimal(18, 4), fees)
      .input('taxes', sql.Decimal(18, 4), taxes).input('exchange_rate', sql.Decimal(18, 6), exchange_rate)
      .query(`
        UPDATE PF_transactions 
        SET aandeel_id = @aandeel_id, broker_id = @broker_id, transaction_type = @transaction_type, 
            quantity = @quantity, currency = @currency, price = @price, purchase_time = @purchase_time, 
            fees = @fees, taxes = @taxes, exchange_rate = @exchange_rate, updated_at = GETDATE()
        WHERE id = @id AND user_id = @user_id
      `);
    
    if (result.rowsAffected[0] > 0) {
      // Synchroniseer prijzen op de achtergrond
      fetchAndStorePricesForStock(aandeel_id);
      clearPortfolioCache(user_id);
      autoSyncBrokerBalancesInternal(user_id).catch(e => console.warn('Auto cash sync error:', e.message));

      res.status(200).json({ message: 'Transactie succesvol bijgewerkt' });
    }
    else res.status(404).json({ message: 'Transactie niet gevonden.' });
  } catch (error) {
    console.error('Fout bij bewerken transactie:', error);
    res.status(500).json({ message: 'Serverfout bij bewerken transactie' });
  }
};

const addMultipleTransactions = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen transacties importeren.' });
    }
    const effectiveUserId = getEffectiveUserId(req);
    const { transactions } = req.body;
    if (!transactions || !Array.isArray(transactions)) {
        return res.status(400).json({ message: 'Geen geldige transacties meegegeven.' });
    }

    const pool = await sql.connect(config);
    let added = 0; let duplicates = 0; let errors = 0;
    const importedAandeelIds = new Set();

    for (const t of transactions) {
      try {
          const isCash = ['DEPOSIT', 'WITHDRAWAL'].includes(t.transaction_type);
          let aandeel_id = t.aandeel_id || null;
          let matchedTicker = t.ticker;

          // 1. Zoek aandeel_id op basis van ISIN, Ticker of Naam (alleen voor aandelen/etfs)
          if (!isCash && !aandeel_id) {
              let stockResult;
              const cleanIsin = t.isin ? String(t.isin).trim().toUpperCase() : null;
              const cleanTicker = t.ticker ? String(t.ticker).trim().toUpperCase() : null;
              const cleanName = t.ticker ? String(t.ticker).trim() : '';

              // A. Zoek op ISIN
              if (cleanIsin) {
                  stockResult = await pool.request()
                      .input('isin', sql.VarChar, cleanIsin)
                      .query(`SELECT aandeel_id, ticker_symbol, name, isin FROM Stocks WHERE isin = @isin`);
              }

              // B. Zoek op Ticker Symbol
              if ((!stockResult || stockResult.recordset.length === 0) && cleanTicker) {
                  stockResult = await pool.request()
                      .input('ticker', sql.NVarChar, cleanTicker)
                      .query(`SELECT aandeel_id, ticker_symbol, name, isin FROM Stocks WHERE ticker_symbol = @ticker`);
              }

              // C. Zoek op Bedrijfsnaam (voor DeGiro Product namen zoals "APPLE INC.")
              if ((!stockResult || stockResult.recordset.length === 0) && cleanName) {
                  stockResult = await pool.request()
                      .input('namePattern', sql.NVarChar, `%${cleanName}%`)
                      .query(`SELECT TOP 1 aandeel_id, ticker_symbol, name, isin FROM Stocks WHERE name LIKE @namePattern OR @namePattern LIKE '%' + name + '%'`);
              }

              // D. Als niet gevonden in DB: Doe realtime lookup via Yahoo Finance search op ISIN of Naam
              if ((!stockResult || stockResult.recordset.length === 0) && (cleanIsin || cleanName)) {
                  try {
                      const lookupQuery = cleanIsin || cleanName;
                      const yResponse = await axios.get(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(lookupQuery)}`, {
                          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                          timeout: 5000
                      });

                      const firstQuote = yResponse.data?.quotes?.[0];
                      if (firstQuote && firstQuote.symbol) {
                          const resolvedSymbol = firstQuote.symbol.toUpperCase();
                          const resolvedName = firstQuote.shortname || firstQuote.longname || cleanName || resolvedSymbol;
                          const isEtf = firstQuote.quoteType === 'ETF';

                          // Check of deze resolvedSymbol al in DB bestaat
                          const checkSym = await pool.request()
                              .input('sym', sql.NVarChar, resolvedSymbol)
                              .query(`SELECT aandeel_id, ticker_symbol, isin FROM Stocks WHERE ticker_symbol = @sym`);

                          if (checkSym.recordset.length > 0) {
                              aandeel_id = checkSym.recordset[0].aandeel_id;
                              matchedTicker = checkSym.recordset[0].ticker_symbol;
                              // Update ISIN als die nog leeg was
                              if (cleanIsin && !checkSym.recordset[0].isin) {
                                  await pool.request().input('aid', sql.Int, aandeel_id).input('isin', sql.VarChar, cleanIsin)
                                      .query(`UPDATE Stocks SET isin = @isin WHERE aandeel_id = @aid`);
                              }
                          } else {
                          // Voeg nieuw aandeel toe aan Stocks tabel met automatische beurs-herkenning!
                              const { resolveOrCreateStockExchangeId } = require('./secController');
                              const autoExchangeId = await resolveOrCreateStockExchangeId(
                                  firstQuote.exchDisp || firstQuote.exchange || '',
                                  resolvedSymbol,
                                  firstQuote.quoteType || ''
                              );
                              const insertStock = await pool.request()
                                  .input('ticker', sql.NVarChar, resolvedSymbol)
                                  .input('name', sql.NVarChar, resolvedName)
                                  .input('isin', sql.VarChar, cleanIsin || null)
                                  .input('asset_type_id', sql.Int, isEtf ? 2 : 1)
                                  .input('stock_exchange_id', sql.Int, autoExchangeId || 1)
                                  .query(`
                                      INSERT INTO Stocks (ticker_symbol, name, isin, asset_type_id, stock_exchange_id, inWatchlist, inIdealePortfolio)
                                      OUTPUT INSERTED.aandeel_id
                                      VALUES (@ticker, @name, @isin, @asset_type_id, @stock_exchange_id, 0, 0)
                                  `);
                              if (insertStock.recordset.length > 0) {
                                  aandeel_id = insertStock.recordset[0].aandeel_id;
                                  matchedTicker = resolvedSymbol;
                              }
                          }
                      }
                  } catch (yahooErr) {
                      console.warn('Yahoo ISIN lookup fout:', yahooErr.message);
                  }
              }

              if (!aandeel_id && stockResult && stockResult.recordset.length > 0) {
                  aandeel_id = stockResult.recordset[0].aandeel_id;
                  matchedTicker = stockResult.recordset[0].ticker_symbol;
                  // Update ISIN als die nog leeg was in DB
                  if (cleanIsin && !stockResult.recordset[0].isin) {
                      await pool.request().input('aid', sql.Int, aandeel_id).input('isin', sql.VarChar, cleanIsin)
                          .query(`UPDATE Stocks SET isin = @isin WHERE aandeel_id = @aid`);
                  }
              }
          }

          if (!isCash && !aandeel_id) { 
              console.warn(`Kon aandeel niet matchen voor ticker: ${t.ticker}, isin: ${t.isin}`);
              errors++; 
              continue; 
          }

          // 2. Duplicaat check op datum, aandeel, type, qty en prijs
          const duplicateCheck = await pool.request()
            .input('user_id', sql.Int, effectiveUserId)
            .input('aandeel_id', sql.Int, isCash ? null : aandeel_id)
            .input('broker_id', sql.Int, t.broker_id || null)
            .input('transaction_type', sql.VarChar, t.transaction_type)
            .input('quantity', sql.Decimal(18, 5), Math.abs(t.quantity))
            .input('price', sql.Decimal(18, 4), isCash ? 1 : Math.abs(t.price))
            .input('purchase_time', sql.DateTime, t.purchase_time)
            .query(`
              SELECT 1 FROM PF_transactions 
              WHERE user_id = @user_id 
              AND ((@aandeel_id IS NULL AND aandeel_id IS NULL) OR (aandeel_id = @aandeel_id))
              AND (@broker_id IS NULL OR broker_id = @broker_id)
              AND transaction_type = @transaction_type 
              AND ABS(quantity - @quantity) < 0.0001 
              AND ABS(price - @price) <= 0.02 
              AND CAST(purchase_time AS DATE) = CAST(@purchase_time AS DATE)
            `);

          if (duplicateCheck.recordset.length > 0) { 
              duplicates++; 
              continue; 
          }

          const rowImportSource = t.import_source || req.body.import_source || 'degiro_upload';
          const externalId = t.external_id || t.order_id || null;

          // 3. Invoegen in PF_transactions
          const bulkInsRes = await pool.request()
            .input('user_id', sql.Int, effectiveUserId)
            .input('aandeel_id', sql.Int, aandeel_id)
            .input('broker_id', sql.Int, t.broker_id || 1)
            .input('transaction_type', sql.VarChar, t.transaction_type)
            .input('quantity', sql.Decimal(18, 5), Math.abs(t.quantity))
            .input('currency', sql.VarChar, t.currency || 'USD')
            .input('price', sql.Decimal(18, 4), Math.abs(t.price))
            .input('purchase_time', sql.DateTime, t.purchase_time)
            .input('fees', sql.Decimal(18, 4), t.fees || 0)
            .input('taxes', sql.Decimal(18, 4), t.taxes || 0)
            .input('exchange_rate', sql.Decimal(18, 6), t.exchange_rate || 1)
            .input('import_source', sql.NVarChar, rowImportSource)
            .input('external_id', sql.NVarChar, externalId)
            .query(`
              INSERT INTO PF_transactions (user_id, aandeel_id, broker_id, transaction_type, quantity, currency, price, purchase_time, fees, taxes, exchange_rate, import_source, external_id, created_at, updated_at)
              OUTPUT INSERTED.id
              VALUES (@user_id, @aandeel_id, @broker_id, @transaction_type, @quantity, @currency, @price, @purchase_time, @fees, @taxes, @exchange_rate, @import_source, @external_id, GETDATE(), GETDATE())
            `);

          const bulkTxId = bulkInsRes.recordset?.[0]?.id || null;
          if (!isCash && aandeel_id && bulkTxId) {
            await autoAllocateTransactionToGoals(pool, {
              userId: effectiveUserId,
              transactionId: bulkTxId,
              aandeelId: aandeel_id,
              transactionType: t.transaction_type,
              quantity: Math.abs(t.quantity),
              price: Math.abs(t.price),
              currency: t.currency || 'USD',
              purchaseTime: t.purchase_time
            });
          }

          added++;
          importedAandeelIds.add(aandeel_id);
      } catch (rowError) {
          console.error('Fout bij verwerken specifieke transactierij:', rowError);
          errors++;
      }
    }

    // Synchroniseer prijzen op de achtergrond voor alle unieke aandeelIds die succesvol zijn geïmporteerd
    for (const aandeel_id of importedAandeelIds) {
        fetchAndStorePricesForStock(aandeel_id);
    }

    clearPortfolioCache(effectiveUserId);
    await autoSyncBrokerBalancesInternal(effectiveUserId).catch(e => console.warn('Auto cash sync error:', e.message));

    res.status(200).json({ 
        message: `Import voltooid! Toegevoegd: ${added}, Duplicaten overgeslagen: ${duplicates}, Fouten/Niet herkend: ${errors}.`,
        added,
        duplicates,
        errors
    });
  } catch (error) {
    console.error('Fout bij importeren van meerdere transacties:', error);
    res.status(500).json({ message: 'Serverfout bij bulk import: ' + error.message });
  }
};

const deleteTransaction = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen transacties verwijderen.' });
    }
    const { id } = req.params;
    const { force = false } = req.query;
    const userId = getEffectiveUserId(req);
    const pool = await sql.connect(config);

    // Controleer of transactie van deze gebruiker is en of hij afkomstig is van een broker import
    const existing = await pool.request()
      .input('id', sql.Int, id)
      .input('user_id', sql.Int, userId)
      .query('SELECT import_source FROM PF_transactions WHERE id = @id AND user_id = @user_id');
    if (existing.recordset.length === 0) {
      return res.status(404).json({ message: 'Transactie niet gevonden voor deze gebruiker.' });
    }
    if (existing.recordset.length > 0) {
      const src = existing.recordset[0].import_source;
      if (src && src !== 'manual' && String(force) !== 'true') {
        return res.status(403).json({ 
          message: `Deze transactie is automatisch geïmporteerd via ${src} en kan niet zomaar worden verwijderd om het grootboek intact te houden.` 
        });
      }
    }

    const result = await pool.request()
      .input('id', sql.Int, id)
      .input('user_id', sql.Int, userId)
      .query('DELETE FROM PF_transactions WHERE id = @id AND user_id = @user_id');

    if (result.rowsAffected[0] > 0) {
      clearPortfolioCache(userId);
      autoSyncBrokerBalancesInternal(userId).catch(e => console.warn('Auto cash sync error:', e.message));
      res.status(200).json({ message: 'Transactie succesvol verwijderd.' });
    } else {
      res.status(404).json({ message: 'Transactie niet gevonden.' });
    }
  } catch (error) {
    console.error('Fout bij verwijderen transactie:', error);
    res.status(500).json({ message: 'Serverfout bij verwijderen transactie.' });
  }
};

const markTobPaid = async (req, res) => {
  try {
      const userId = getEffectiveUserId(req);
      const { transactionIds, isPaid } = req.body;
      if (!transactionIds || !Array.isArray(transactionIds) || transactionIds.length === 0) {
          return res.status(400).json({ message: 'Geen transacties opgegeven.' });
      }
      
      const pool = await sql.connect(config);
      const cleanIds = transactionIds.map(id => parseInt(id)).filter(id => !isNaN(id));
      if (cleanIds.length === 0) return res.status(400).json({ message: 'Ongeldige IDs.' });
      
      await pool.request()
          .input('isPaid', sql.Bit, isPaid ? 1 : 0)
          .input('user_id', sql.Int, userId)
          .query(`UPDATE PF_transactions SET tob_paid = @isPaid WHERE user_id = @user_id AND id IN (${cleanIds.join(',')})`);
          
      clearPortfolioCache(userId);
      res.status(200).json({ message: 'TOB status succesvol bijgewerkt.' });
  } catch (error) {
      console.error('Fout bij updaten TOB status:', error);
      res.status(500).json({ message: 'Serverfout bij updaten TOB status.' });
  }
};

const getPortfolioReturnsDynamics = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const { period, customStartDate, customEndDate, currency, periodGrouping = 'monthly' } = req.query;

        const { startDate, endDate } = parseDateRange(period, customStartDate, customEndDate);
        const isEur = currency === 'EUR';

        const pool = await sql.connect(config);

        // Fetch all data needed in one go
        const transactionsResult = await pool.request()
            .input('userId', sql.Int, userId)
            .input('endDate', sql.Date, endDate)
            .query(`
                SELECT purchase_time, transaction_type, quantity, price, fees, taxes, currency
                FROM PF_transactions
                WHERE user_id = @userId AND purchase_time <= @endDate;
            `);
        
        const valuesResult = await pool.request()
            .input('userId', sql.Int, userId)
            .input('endDate', sql.Date, endDate)
            .query(`
                SELECT date, total_value
                FROM DailyPortfolioValue
                WHERE user_id = @userId AND date <= @endDate
                ORDER BY date ASC;
            `);

        const exchangeRatesResult = await pool.request().query("SELECT date, rate FROM DailyExchangeRates WHERE currency_pair = 'EURUSD' ORDER BY date ASC");

        const transactions = transactionsResult.recordset;
        const dailyValues = valuesResult.recordset;
        const exchangeRates = exchangeRatesResult.recordset;

        if (dailyValues.length === 0) {
            return res.status(200).json([]);
        }

        // Create fast lookup maps
        const valueMap = new Map(dailyValues.map(v => [new Date(v.date).toISOString().split('T')[0], v.total_value]));
        const rateMap = new Map(exchangeRates.map(r => [new Date(r.date).toISOString().split('T')[0], r.rate]));

        const memoizedRates = {};
        const getRateOnDate = (date) => {
            const dateStr = date.toISOString().split('T')[0];
            if (memoizedRates[dateStr]) return memoizedRates[dateStr];
            if (rateMap.has(dateStr)) {
                memoizedRates[dateStr] = rateMap.get(dateStr);
                return memoizedRates[dateStr];
            }
            const closest = exchangeRates.filter(r => new Date(r.date) <= date).pop();
            memoizedRates[dateStr] = closest ? closest.rate : 1;
            return memoizedRates[dateStr];
        };

        const memoizedValues = {};
        const getValueOnDate = (date) => {
            const dateStr = date.toISOString().split('T')[0];
            if (memoizedValues[dateStr]) return memoizedValues[dateStr];

            let value = 0;
            if (valueMap.has(dateStr)) {
                value = valueMap.get(dateStr);
            } else {
                const closest = dailyValues.filter(v => new Date(v.date) <= date).pop();
                value = closest ? closest.total_value : 0;
            }

            if (isEur) {
                const rate = getRateOnDate(date);
                memoizedValues[dateStr] = value / (rate || 1);
                return memoizedValues[dateStr];
            }
            memoizedValues[dateStr] = value;
            return value;
        };

        // Generate period buckets
        const buckets = [];
        
        let actualStartDate = new Date(Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate()));
        if (transactions.length > 0) {
            const earliestTxDate = new Date(Math.min(...transactions.map(t => new Date(t.purchase_time).getTime())));
            if (earliestTxDate > startDate) {
                actualStartDate = new Date(earliestTxDate);
                actualStartDate.setHours(0, 0, 0, 0);
                actualStartDate = new Date(Date.UTC(actualStartDate.getFullYear(), actualStartDate.getMonth(), actualStartDate.getDate()));
            }
        }

        let cursorDate = new Date(actualStartDate);
        const endUtc = new Date(Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 23, 59, 59));

        while(cursorDate <= endUtc) {
            const year = cursorDate.getUTCFullYear();
            const month = cursorDate.getUTCMonth();
            const quarter = Math.floor(month / 3);

            let bucketStartDate, bucketEndDate, bucketLabel;

            switch(periodGrouping) {
                case 'annually':
                    bucketStartDate = new Date(Date.UTC(year, 0, 1));
                    bucketEndDate = new Date(Date.UTC(year, 11, 31));
                    bucketLabel = `${year}`;
                    cursorDate = new Date(Date.UTC(year + 1, 0, 1));
                    break;
                case 'quarterly':
                    bucketStartDate = new Date(Date.UTC(year, quarter * 3, 1));
                    bucketEndDate = new Date(Date.UTC(year, quarter * 3 + 3, 0));
                    bucketLabel = `${year}-Q${quarter + 1}`;
                    cursorDate = new Date(Date.UTC(year, quarter * 3 + 3, 1));
                    break;
                case 'weekly':
                    const day = cursorDate.getUTCDay();
                    const diff = cursorDate.getUTCDate() - day + (day === 0 ? -6 : 1);
                    bucketStartDate = new Date(cursorDate);
                    bucketStartDate.setUTCDate(diff);
                    bucketEndDate = new Date(bucketStartDate);
                    bucketEndDate.setUTCDate(bucketStartDate.getUTCDate() + 6);
                    bucketLabel = bucketStartDate.toISOString().split('T')[0];
                    cursorDate = new Date(bucketEndDate);
                    cursorDate.setUTCDate(cursorDate.getUTCDate() + 1);
                    break;
                default: // monthly
                    bucketStartDate = new Date(Date.UTC(year, month, 1));
                    bucketEndDate = new Date(Date.UTC(year, month + 1, 0));
                    bucketLabel = `${year}-${String(month + 1).padStart(2, '0')}`;
                    cursorDate = new Date(Date.UTC(year, month + 1, 1));
                    break;
            }
            
            if (bucketStartDate < actualStartDate) bucketStartDate = new Date(actualStartDate);
            if (bucketEndDate > endUtc) bucketEndDate = new Date(endUtc);
            if (bucketStartDate > bucketEndDate) continue;

            if (!buckets.find(b => b.label === bucketLabel)) {
                 buckets.push({ start: bucketStartDate, end: bucketEndDate, label: bucketLabel });
            }
        }

        const results = buckets.map(bucket => {
            const dayBeforeStart = new Date(bucket.start);
            dayBeforeStart.setUTCDate(dayBeforeStart.getUTCDate() - 1);

            const startValue = getValueOnDate(dayBeforeStart);
            const endValue = getValueOnDate(bucket.end);

            const netFlows = transactions.reduce((sum, t) => {
                const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
                const startStr = bucket.start.toISOString().split('T')[0];
                const endStr = bucket.end.toISOString().split('T')[0];
                
                if (tDateStr >= startStr && tDateStr <= endStr) {
                    let flow = 0;
                    switch (t.transaction_type) {
                        case 'BUY': flow = ((t.quantity * t.price) + (t.fees || 0) + (t.taxes || 0)); break;
                        case 'SELL': flow = -((t.quantity * t.price) - (t.fees || 0) - (t.taxes || 0)); break;
                        case 'DIVIDEND': flow = -((t.quantity * t.price) - (t.taxes || 0)); break;
                        case 'DEPOSIT': 
                        case 'WITHDRAWAL': flow = 0; break;
                    }
                    
                    const rate = getRateOnDate(new Date(t.purchase_time));
                    if (isEur) {
                        if (t.currency !== 'EUR') {
                            flow = flow / (rate || 1);
                        }
                    } else {
                        if (t.currency === 'EUR') {
                            flow = flow * (rate || 1);
                        }
                    }
                    return sum + flow;
                }
                return sum;
            }, 0);

            const dividendsReceived = transactions.reduce((sum, t) => {
                const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
                const startStr = bucket.start.toISOString().split('T')[0];
                const endStr = bucket.end.toISOString().split('T')[0];
                
                if (tDateStr >= startStr && tDateStr <= endStr && t.transaction_type === 'DIVIDEND') {
                    let flow = (t.quantity * t.price) - (t.taxes || 0);
                    const rate = getRateOnDate(new Date(t.purchase_time));
                    if (isEur) {
                        if (t.currency !== 'EUR') flow = flow / (rate || 1);
                    } else {
                        if (t.currency === 'EUR') flow = flow * (rate || 1);
                    }
                    return sum + flow;
                }
                return sum;
            }, 0);

            const taxes = transactions.reduce((sum, t) => {
                const tDateStr = new Date(t.purchase_time).toISOString().split('T')[0];
                const startStr = bucket.start.toISOString().split('T')[0];
                const endStr = bucket.end.toISOString().split('T')[0];
                
                if (tDateStr >= startStr && tDateStr <= endStr) {
                    let tax = (t.taxes || 0) + (t.fees || 0);
                    const rate = getRateOnDate(new Date(t.purchase_time));
                    if (isEur) {
                        if (t.currency !== 'EUR') tax = tax / (rate || 1);
                    } else {
                        if (t.currency === 'EUR') tax = tax * (rate || 1);
                    }
                    return sum + tax;
                }
                return sum;
            }, 0);

            const returnValue = endValue - startValue - netFlows;
            const capitalGain = returnValue - dividendsReceived;
            
            // Gebruik de 'Modified Dietz' benadering voor het percentage
            const averageCapital = startValue + (netFlows / 2);
            let returnPercent = 0;
            if (Math.abs(averageCapital) > 0.01) {
                returnPercent = (returnValue / averageCapital) * 100;
            }

            return { 
                period: bucket.label, 
                returnValue, 
                returnPercent, 
                irr: returnPercent, 
                capitalGain, 
                dividendsReceived, 
                taxes 
            };
        });

        res.status(200).json(results);

    } catch (error) {
        console.error("Error fetching portfolio returns dynamics:", error);
        res.status(500).json({ message: "Server error fetching portfolio returns dynamics." });
    }
};

const forceUpdateExchangeRates = async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Transfer-Encoding', 'chunked');
    const write = (payload) => res.write(JSON.stringify(payload) + '\n');
    
    try {
        const pool = await sql.connect(config);
        write({ type: 'info', message: 'Ophalen van historische EUR/USD wisselkoersen via Profit.com (10 jaar)...' });
        
        let fxStartDate = new Date();
        fxStartDate.setFullYear(fxStartDate.getFullYear() - 10);
        const fxStartDateFormatted = fxStartDate.toISOString().split("T")[0];
        const todayFormatted = new Date().toISOString().split("T")[0];

        const apiKey = process.env.PROFIT_COM_API_KEY;
        const fxUrl = `https://api.profit.com/data-api/market-data/historical/daily/EURUSD.FOREX?start_date=${fxStartDateFormatted}&end_date=${todayFormatted}&token=${apiKey}`;

        const fxResponse = await fetch(fxUrl);
        if (fxResponse.ok) {
            const fxData = await fxResponse.json();
            if (fxData && fxData.length > 0) {
                let insertedFx = 0;
                for (const [index, record] of fxData.entries()) {
                    if (!record || !record.t) continue;
                    const recordDateStr = new Date(record.t * 1000).toISOString().split('T')[0];
                    const rate = parseFloat(record.c);
                    await pool.request()
                        .input('currency_pair', sql.VarChar, 'EURUSD')
                        .input('date', sql.VarChar, recordDateStr)
                        .input('rate', sql.Decimal(18, 6), rate)
                        .query(`
                            MERGE INTO DailyExchangeRates AS target
                            USING (SELECT @currency_pair AS currency_pair, CAST(@date AS DATE) AS date, @rate AS rate) AS source
                            ON target.date = source.date AND target.currency_pair = source.currency_pair
                            WHEN MATCHED THEN UPDATE SET rate = source.rate, last_updated_at = GETDATE()
                            WHEN NOT MATCHED THEN INSERT (date, currency_pair, rate, last_updated_at) VALUES (source.date, source.currency_pair, source.rate, GETDATE());
                        `);
                    insertedFx++;
                    
                    if (insertedFx % 100 === 0 || index === fxData.length - 1) {
                         write({ type: 'progress', message: `Bezig met opslaan... (${insertedFx}/${fxData.length})`, progress: ((insertedFx/fxData.length)*100).toFixed(0) });
                    }
                }
                write({ type: 'complete', message: `EUR/USD wisselkoersen succesvol bijgewerkt (${insertedFx} records).` });
            } else {
                write({ type: 'warn', message: 'Profit.com gaf geen data terug.' });
            }
        } else {
            write({ type: 'error', message: `Profit.com FX API error: ${fxResponse.statusText}` });
        }
        res.end();
    } catch (error) {
        console.error(error);
        write({ type: 'error', message: `Fout: ${error.message}` });
        res.end();
    }
};

const applyStockSplit = async (req, res) => {
    const { stockId, splitDate, splitRatio } = req.body;
    
    if (!stockId || !splitDate || !splitRatio || isNaN(parseFloat(splitRatio))) {
        return res.status(400).json({ message: 'Missing required parameters.' });
    }

    try {
        const pool = await sql.connect(config);
        
        // 1. Controleer of deze specifieke split al eens is toegepast
        const checkResult = await pool.request()
            .input('stockId', sql.Int, stockId)
            .input('splitDate', sql.Date, new Date(splitDate))
            .query(`SELECT id FROM PF_StockSplits WHERE aandeel_id = @stockId AND CAST(split_date AS DATE) = CAST(@splitDate AS DATE)`);
            
        if (checkResult.recordset.length > 0) {
            return res.status(409).json({ message: 'Deze stock split is al eerder toegepast voor deze datum. Om dubbele eenheden te voorkomen is deze actie geblokkeerd.' });
        }

        // 2. Pas de split toe op de transacties
        const result = await pool.request()
            .input('stockId', sql.Int, stockId)
            .input('splitDate', sql.Date, new Date(splitDate))
            .input('splitRatio', sql.Decimal(18, 6), parseFloat(splitRatio))
            .query(`
                UPDATE PF_transactions
                SET quantity = quantity * @splitRatio,
                    price = price / @splitRatio
                WHERE aandeel_id = @stockId 
                  AND CAST(purchase_time AS DATE) < @splitDate
                  AND transaction_type IN ('BUY', 'SELL', 'DIVIDEND')
            `);

        // 3. Sla op in het logboek dat deze split is uitgevoerd
        await pool.request()
            .input('stockId', sql.Int, stockId)
            .input('splitDate', sql.Date, new Date(splitDate))
            .input('splitRatio', sql.Decimal(18, 6), parseFloat(splitRatio))
            .query(`INSERT INTO PF_StockSplits (aandeel_id, split_date, split_ratio) VALUES (@stockId, @splitDate, @splitRatio)`);

        clearPortfolioCache();
        res.status(200).json({ message: `Stock split toegepast. ${result.rowsAffected[0]} transacties bijgewerkt.` });
    } catch (error) {
        console.error('Error applying stock split:', error);
        res.status(500).json({ message: 'Server error applying stock split.' });
    }
};

const getBenchmarkHistory = async (req, res) => {
    const userId = getEffectiveUserId(req);
    const { ticker = 'SPY', displayCurrency = 'USD' } = req.query;
    const yahooTicker = ticker.toUpperCase().trim();
    const cacheKey = `bench_${userId}_${yahooTicker}_${displayCurrency}`;

    const cached = portfolioValuesCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
        return res.json(cached.data);
    }

    if (portfolioInFlightRequests.has(cacheKey)) {
        try {
            const data = await portfolioInFlightRequests.get(cacheKey);
            return res.json(data);
        } catch (err) {
            return res.status(500).json({ message: 'Serverfout bij ophalen benchmark geschiedenis' });
        }
    }

    const computePromise = (async () => {
        const pool = await sql.connect(config);

        // 1. Haal de vroegste transactiedatum van de gebruiker op
        const firstTxResult = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`SELECT MIN(CAST(purchase_time AS DATE)) as first_date FROM PF_transactions WHERE user_id = @userId`);
        
        let firstDate = firstTxResult.recordset[0].first_date;
        if (!firstDate) {
            firstDate = new Date();
            firstDate.setFullYear(firstDate.getFullYear() - 1);
        } else {
            firstDate = new Date(firstDate);
        }

        // Neem een buffer van 5 dagen in het verleden
        firstDate.setDate(firstDate.getDate() - 5);
        const period1 = Math.floor(firstDate.getTime() / 1000);
        const period2 = Math.floor(Date.now() / 1000);

        // 2. Haal de koershistorie van de benchmark op via Yahoo Finance API (met 1-uurs cache op ticker)
        let benchmarkPrices = null;
        const cachedYahoo = yahooBenchmarkCache.get(yahooTicker);
        if (cachedYahoo && (Date.now() - cachedYahoo.timestamp < YAHOO_BENCHMARK_TTL_MS)) {
            benchmarkPrices = cachedYahoo.prices;
        } else {
            const apiUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${yahooTicker}?interval=1d&period1=${period1}&period2=${period2}`;
            console.log(`[Benchmark] Ophalen van benchmark ${yahooTicker} via Yahoo: ${apiUrl}`);
            
            const response = await axios.get(apiUrl, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
                }
            });

            const chartData = response.data?.chart?.result?.[0];
            if (!chartData) {
                const err = new Error(`Geen koersdata gevonden voor benchmark ${yahooTicker}`);
                err.statusCode = 404;
                throw err;
            }

            const timestamps = chartData.timestamp || [];
            const closes = chartData.indicators?.quote?.[0]?.close || [];

            benchmarkPrices = {};
            timestamps.forEach((ts, idx) => {
                const dateStr = new Date(ts * 1000).toISOString().split('T')[0];
                const price = closes[idx];
                if (price != null) {
                    benchmarkPrices[dateStr] = price;
                }
            });
            yahooBenchmarkCache.set(yahooTicker, { timestamp: Date.now(), prices: benchmarkPrices });
        }

        // 3. Haal alle BUY & SELL transacties van de gebruiker op
        const txResult = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                SELECT CAST(purchase_time AS DATE) as date, transaction_type, quantity, price, currency
                FROM PF_transactions
                WHERE user_id = @userId AND transaction_type IN ('BUY', 'SELL')
                ORDER BY purchase_time ASC
            `);
        const transactions = txResult.recordset;
        const txByDateMap = new Map();
        transactions.forEach(t => {
            const dStr = new Date(t.date).toISOString().split('T')[0];
            if (!txByDateMap.has(dStr)) txByDateMap.set(dStr, []);
            txByDateMap.get(dStr).push(t);
        });

        // Wisselkoersen inladen voor EUR/USD conversie
        const fxResult = await pool.request().query(`
            SELECT CAST(date AS DATE) as date, rate
            FROM DailyExchangeRates
            WHERE currency_pair = 'EURUSD'
        `);
        const fxMap = {};
        fxResult.recordset.forEach(r => {
            const dateStr = new Date(r.date).toISOString().split('T')[0];
            fxMap[dateStr] = parseFloat(r.rate);
        });

        const getExchangeRateForDate = (dateStr) => {
            if (fxMap[dateStr]) return fxMap[dateStr];
            let curr = new Date(dateStr);
            for (let i = 0; i < 30; i++) {
                const checkStr = curr.toISOString().split('T')[0];
                if (fxMap[checkStr]) return fxMap[checkStr];
                curr.setDate(curr.getDate() - 1);
            }
            return 1.1; // Default fallback
        };

        // 4. Bouw de dagelijkse tijdlijn op op basis van de datums uit DailyPortfolioValue
        const valDatesResult = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                SELECT CAST(date AS DATE) as date
                FROM DailyPortfolioValue
                WHERE user_id = @userId
                ORDER BY date ASC
            `);
        
        const timelineDates = valDatesResult.recordset.map(r => new Date(r.date).toISOString().split('T')[0]);

        if (timelineDates.length === 0) {
            portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: [] });
            return [];
        }

        const sortedBenchmarkDates = Object.keys(benchmarkPrices).sort();
        const getBenchmarkPriceForDate = (dateStr) => {
            if (benchmarkPrices[dateStr]) return benchmarkPrices[dateStr];
            let lastPrice = 1.0;
            for (let i = 0; i < sortedBenchmarkDates.length; i++) {
                const bDate = sortedBenchmarkDates[i];
                if (bDate > dateStr) break;
                lastPrice = benchmarkPrices[bDate];
            }
            return lastPrice;
        };

        let simulatedShares = 0;
        let simulatedCostBasis = 0;
        const resultTimeline = [];

        timelineDates.forEach(dateStr => {
            const rate = getExchangeRateForDate(dateStr);
            const benchmarkPrice = getBenchmarkPriceForDate(dateStr);

            // Verwerk de transacties die op deze dag hebben plaatsgevonden (O(1) map lookup)
            const dayTxs = txByDateMap.get(dateStr) || [];
            dayTxs.forEach(t => {
                let cashValue = t.quantity * t.price;
                
                // Converteer transactiebedrag naar USD (waarin de benchmarks SPY, QQQ genoteerd staan)
                if (t.currency === 'EUR') {
                    cashValue = cashValue * rate;
                }

                if (t.transaction_type === 'BUY') {
                    simulatedShares += cashValue / benchmarkPrice;
                    simulatedCostBasis += cashValue;
                } else if (t.transaction_type === 'SELL') {
                    const fractionSold = simulatedShares > 0 ? (cashValue / benchmarkPrice) / simulatedShares : 0;
                    simulatedShares -= cashValue / benchmarkPrice;
                    simulatedCostBasis -= simulatedCostBasis * fractionSold;
                }
            });

            if (simulatedShares < 0) {
                simulatedShares = 0;
                simulatedCostBasis = 0;
            }

            let simulatedValue = simulatedShares * benchmarkPrice;
            let displayCostBasis = simulatedCostBasis;

            // Omrekenen naar display valuta van de gebruiker (EUR of USD)
            if (displayCurrency === 'EUR') {
                simulatedValue = simulatedValue / rate;
                displayCostBasis = displayCostBasis / rate;
            }

            resultTimeline.push({
                date: dateStr,
                value: parseFloat(simulatedValue.toFixed(2)),
                costBasis: parseFloat(displayCostBasis.toFixed(2)),
                rawPrice: parseFloat(benchmarkPrice.toFixed(2))
            });
        });

        portfolioValuesCache.set(cacheKey, { timestamp: Date.now(), data: resultTimeline });
        return resultTimeline;
    })();

    portfolioInFlightRequests.set(cacheKey, computePromise);
    try {
        const data = await computePromise;
        return res.json(data);
    } catch (err) {
        if (err.statusCode === 404) {
            return res.status(404).json({ message: err.message });
        }
        console.error('Fout bij ophalen benchmark geschiedenis:', err);
        return res.status(500).json({ message: 'Serverfout bij ophalen benchmark geschiedenis' });
    } finally {
        portfolioInFlightRequests.delete(cacheKey);
    }
};


/**
 * Genereert de Strategie Assistent data en concrete signalen voor het huidige portfolio van de gebruiker.
 * Vergelijkt huidige posities met de optimale Super-Kwaliteit strategie (Score 5, intrinsieke waardering <= 1.3x, 200 SMA, lage schuld).
 */
const calculateStrategyAdvisorInternal = async (userId = 1, options = {}) => {
    try {
        const currency = options.currency || 'EUR';
    const maxPriceToIntrinsic = parseFloat(options.maxPriceToIntrinsic || 1.3);
    const takeProfitRatio = parseFloat(options.takeProfitRatio || 2.0);
    const maxDebtRatio = parseFloat(options.maxDebtRatio || 1.0);
    const isEur = currency === 'EUR';
    const forceRefresh = options.forceRefresh === true;

    const toIsoDateOnly = (d) => {
        if (!d) return null;
        if (typeof d === 'string') {
            const m = d.match(/^\d{4}-\d{2}-\d{2}/);
            if (m) return m[0];
        }
        const dateObj = new Date(d);
        if (isNaN(dateObj.getTime())) return null;
        return dateObj.toISOString().split('T')[0];
    };

    const toUtcMidnight = (d) => {
        const s = toIsoDateOnly(d);
        return s ? new Date(`${s}T00:00:00.000Z`) : null;
    };

    const pool = await sql.connect(config);

    // Haal gebruikersinstellingen op voor ordergroottes, deelaandelen en actieve strategie
    const userSettingsRes = await pool.request()
        .input('userId', sql.Int, userId)
        .query(`
            SELECT 
                allow_fractional_shares, min_order_amount, min_order_skip_threshold, 
                active_strategy_id, active_etf_strategy_id,
                ISNULL(stocks_funding_mode, 'available_cash') AS stocks_funding_mode,
                ISNULL(stocks_monthly_budget, 500) AS stocks_monthly_budget,
                ISNULL(stocks_allow_selling, 'full_strategy') AS stocks_allow_selling,
                ISNULL(etf_funding_mode, 'monthly_amount') AS etf_funding_mode,
                ISNULL(etf_monthly_budget, 450) AS etf_monthly_budget,
                ISNULL(etf_allow_selling, 'buy_only') AS etf_allow_selling,
                stocks_strategy_activated_at,
                etf_strategy_activated_at
            FROM PF_Users WHERE id = @userId
        `);
    const userSettings = (userSettingsRes.recordset && userSettingsRes.recordset[0]) || {};
    const allowFractionalShares = userSettings.allow_fractional_shares !== false && userSettings.allow_fractional_shares !== 0;
    const minOrderAmount = parseFloat(userSettings.min_order_amount || 100);
    const minOrderSkipThreshold = parseFloat(userSettings.min_order_skip_threshold || 50);
    const stocksFundingMode = userSettings.stocks_funding_mode || 'available_cash';
    const stocksMonthlyBudget = parseFloat(userSettings.stocks_monthly_budget || 500);
    const stocksAllowSelling = userSettings.stocks_allow_selling || 'full_strategy';

    // Ophalen van gekoppelde actieve strategie + historiek
    let activeStrategyRecord = null;
    let strategyHistoryList = [];
    let oldStrategyNotifications = [];
    try {
        if (userSettings.active_strategy_id) {
            const stratRes = await pool.request()
                .input('stratId', sql.Int, userSettings.active_strategy_id)
                .query(`SELECT strategy_id, name, description, parameters_json, performance_summary_json FROM PF_Strategies WHERE strategy_id = @stratId`);
            if (stratRes.recordset && stratRes.recordset.length > 0) {
                activeStrategyRecord = stratRes.recordset[0];
            }
        }
        if (!activeStrategyRecord) {
            const defStratRes = await pool.request()
                .query(`SELECT TOP 1 strategy_id, name, description, parameters_json, performance_summary_json FROM PF_Strategies WHERE ISNULL(strategy_type, 'STOCKS') = 'STOCKS' AND is_system_default = 1`);
            if (defStratRes.recordset && defStratRes.recordset.length > 0) {
                activeStrategyRecord = defStratRes.recordset[0];
            }
        }
        const histRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`SELECT TOP 30 * FROM PF_UserStrategyHistory WHERE user_id = @userId ORDER BY changed_at DESC, history_id DESC`);
        strategyHistoryList = histRes.recordset || [];

        const activeStratId = activeStrategyRecord?.strategy_id || 1;
        const oldNotifRes = await pool.request()
            .input('userId', sql.Int, userId)
            .input('activeStratId', sql.Int, activeStratId)
            .query(`
                SELECT id, stock_id, ticker, message, created_at, is_read, action_required, action_type, action_shares, action_pct, action_title, strategy_id, strategy_name, strategy_type
                FROM PF_Notifications
                WHERE user_id = @userId
                  AND (
                    (strategy_id IS NOT NULL AND strategy_id != @activeStratId AND ISNULL(strategy_type, 'STOCKS') = 'STOCKS')
                    OR action_type = 'STRATEGY_SWITCH'
                  )
                ORDER BY created_at DESC
            `);
        oldStrategyNotifications = oldNotifRes.recordset || [];
    } catch (err) {
        console.warn('Kon PF_Strategies / PF_UserStrategyHistory niet uitlezen voor portfolioController:', err.message);
    }

    const cacheKey = `adv_v5_${userId}_${currency}_${maxPriceToIntrinsic}_${takeProfitRatio}_${maxDebtRatio}_${allowFractionalShares ? 1 : 0}_${minOrderAmount}_${minOrderSkipThreshold}_${activeStrategyRecord?.strategy_id || 0}_${stocksFundingMode}_${stocksMonthlyBudget}_${stocksAllowSelling}_${strategyHistoryList.length}`;
    if (!forceRefresh) {
        const cached = advisorDataCache.get(cacheKey);
        if (cached && (Date.now() - cached.timestamp < ADVISOR_CACHE_TTL_MS)) {
            return cached.data;
        }
        const diskCached = getDiskCache(cacheKey);
        if (diskCached) {
            advisorDataCache.set(cacheKey, { timestamp: Date.now(), data: diskCached });
            return diskCached;
        }
    }

        // 1. holdingsQuery: strikt gefilterd op losse aandelen (GEEN ETF's, asset_type_id != 2)
        const holdingsQuery = `
            WITH UserHoldings AS (
                SELECT
                    t.aandeel_id,
                    SUM(CASE WHEN t.transaction_type = 'BUY' THEN t.quantity WHEN t.transaction_type = 'SELL' THEN -t.quantity ELSE 0 END) AS total_quantity,
                    SUM(CASE WHEN t.transaction_type = 'BUY' THEN (t.quantity * t.price) WHEN t.transaction_type = 'SELL' THEN -(t.quantity * t.price) ELSE 0 END) AS total_invested
                FROM PF_transactions t
                JOIN Stocks s ON t.aandeel_id = s.aandeel_id
                WHERE t.user_id = @userId AND (s.asset_type_id != 2 OR s.asset_type_id IS NULL)
                GROUP BY t.aandeel_id
                HAVING SUM(CASE WHEN t.transaction_type = 'BUY' THEN t.quantity WHEN t.transaction_type = 'SELL' THEN -t.quantity ELSE 0 END) > 0.0001
            ),
            LatestPrices AS (
                SELECT aandeel_id, closing_price, date,
                       ROW_NUMBER() OVER(PARTITION BY aandeel_id ORDER BY date DESC) as rn
                FROM DailyClosingPrices
                WHERE date >= DATEADD(day, -45, GETDATE())
            ),
            LatestTxPrices AS (
                SELECT aandeel_id, price,
                       ROW_NUMBER() OVER(PARTITION BY aandeel_id ORDER BY purchase_time DESC) as rn
                FROM PF_transactions
                WHERE user_id = @userId
            )
            SELECT
                h.aandeel_id,
                s.ticker_symbol AS ticker,
                s.name,
                ISNULL(at.type_name, 'Aandeel') AS asset_type,
                s.asset_type_id,
                h.total_quantity AS quantity,
                (h.total_invested / NULLIF(h.total_quantity, 0)) AS avg_buy_price_raw,
                COALESCE(p.closing_price, ltp.price, 0) AS current_price_raw,
                p.date AS last_price_date
            FROM UserHoldings h
            JOIN Stocks s ON h.aandeel_id = s.aandeel_id
            LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
            LEFT JOIN LatestPrices p ON h.aandeel_id = p.aandeel_id AND p.rn = 1
            LEFT JOIN LatestTxPrices ltp ON h.aandeel_id = ltp.aandeel_id AND ltp.rn = 1;
        `;

        // 2. Snelle, parallelle queries ter vervanging van zware CTE joins
        const stocksBasicQuery = `
            SELECT s.aandeel_id, s.ticker_symbol AS ticker, s.name, ISNULL(at.type_name, 'Aandeel') AS asset_type, s.asset_type_id
            FROM Stocks s
            LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
            WHERE (s.asset_type_id = 1 OR s.asset_type_id IS NULL OR s.inWatchlist = 1 OR s.inIdealePortfolio = 1)
              AND (s.asset_type_id != 2 OR s.asset_type_id IS NULL);
        `;

        const latestStockPricesQuery = `
            WITH RankedPrices AS (
                SELECT aandeel_id, closing_price, date,
                       ROW_NUMBER() OVER(PARTITION BY aandeel_id ORDER BY date DESC) as rn
                FROM DailyClosingPrices
                WHERE date >= DATEADD(day, -45, GETDATE())
            )
            SELECT aandeel_id, closing_price, date
            FROM RankedPrices
            WHERE rn = 1;
        `;

        const allCalcsQuery = `
            SELECT stock_id, period_end_date, waarde_verdeling, selectiecriteria, intrinsieke_waarde,
                   waardefactor_LTD_equity, ltd_equity_mean, calculation_date, created_at
            FROM stock_calculations
            ORDER BY stock_id, period_end_date DESC;
        `;

        const fundamentalsQuery = `
            SELECT stock_id, period_end_date, MAX(report_date) as report_date
            FROM fundamental_data
            WHERE report_date IS NOT NULL
            GROUP BY stock_id, period_end_date;
        `;

        // 3. pricesQuery voor 200 SMA & MACD(30,90,9) (strikt losse aandelen en DATEADD -500 / 280 handelsdagen)
        const pricesQuery = `
            WITH RecentPrices AS (
                SELECT p.aandeel_id, p.closing_price, p.date,
                       ROW_NUMBER() OVER(PARTITION BY p.aandeel_id ORDER BY p.date DESC) as rn
                FROM DailyClosingPrices p
                JOIN Stocks s ON p.aandeel_id = s.aandeel_id
                WHERE p.date >= DATEADD(day, -500, GETDATE())
                  AND (s.asset_type_id != 2 OR s.asset_type_id IS NULL)
            )
            SELECT aandeel_id, closing_price, date
            FROM RecentPrices
            WHERE rn <= 280
            ORDER BY aandeel_id, date ASC;
        `;

        // 4. balanceQuery voor actuele cash van deze gebruiker
        const balanceQuery = `
            SELECT SUM(amount) as total
            FROM AvailableBalances ab
            WHERE ab.user_id = @userId
              AND ab.update_date = (
                SELECT MAX(update_date)
                FROM AvailableBalances ab2
                WHERE ab2.user_id = @userId
                  AND ab2.balance_type_id = ab.balance_type_id
            )
        `;

        // 5. userTxQuery voor alle transacties van losse aandelen (GEEN ETF's)
        const userTxQuery = `
            SELECT t.id, t.aandeel_id, s.ticker_symbol, s.name, t.transaction_type, t.quantity, t.price, t.purchase_time,
                   ISNULL(b.name, 'Onbekend') AS broker_name
            FROM PF_transactions t
            JOIN Stocks s ON t.aandeel_id = s.aandeel_id
            LEFT JOIN Brokers b ON t.broker_id = b.broker_id
            WHERE t.user_id = @userId 
              AND (t.transaction_type = 'BUY' OR t.transaction_type = 'SELL')
              AND (s.asset_type_id != 2 OR s.asset_type_id IS NULL)
            ORDER BY t.purchase_time ASC;
        `;

        // 6. recentAlertsQuery voor MACD Alerts van losse aandelen (GEEN ETF's)
        const recentAlertsQuery = `
            SELECT TOP 1000 a.alert_id, a.aandeel_id, s.ticker_symbol, s.name, a.date, a.type_melding, 
                   a.prijs_op_moment, a.signal_line_value, a.trade_amount
            FROM [dbo].[MACDAlerts] a
            JOIN [dbo].[Stocks] s ON a.aandeel_id = s.aandeel_id
            WHERE (s.asset_type_id != 2 OR s.asset_type_id IS NULL)
              AND (s.inIdealePortfolio = 1 OR s.inWatchlist = 1 OR a.aandeel_id IN (
                SELECT DISTINCT aandeel_id FROM PF_transactions
            ))
            ORDER BY a.date DESC, a.alert_id DESC
        `;

        // 7. etfTxQuery voor berekening van ETF cash reservering
        const etfTxQuery = `
            SELECT t.id, t.aandeel_id, s.ticker_symbol, t.transaction_type, t.quantity, t.price, t.purchase_time
            FROM PF_transactions t
            JOIN Stocks s ON t.aandeel_id = s.aandeel_id
            WHERE t.user_id = @userId AND s.aandeel_id IN (48, 49, 50, 39, 56)
            ORDER BY t.purchase_time DESC
        `;

        // VOER ALLE QUERIES GELIJKTIJDIG IN PARALLEL UIT
        const [
            fxResult,
            holdingsResult,
            stocksBasicResult,
            latestPricesResult,
            allCalcsResult,
            fundamentalsResult,
            pricesResult,
            balanceResult,
            userTxResult,
            alertsDbRes,
            etfTxResult
        ] = await Promise.all([
            pool.request().query(`
                SELECT TOP 1 rate, date 
                FROM DailyExchangeRates 
                WHERE currency_pair = 'EURUSD'
                ORDER BY date DESC
            `),
            pool.request().input('userId', sql.Int, userId).query(holdingsQuery),
            pool.request().query(stocksBasicQuery),
            pool.request().query(latestStockPricesQuery),
            pool.request().query(allCalcsQuery),
            pool.request().query(fundamentalsQuery),
            pool.request().query(pricesQuery),
            pool.request().input('userId', sql.Int, userId).query(balanceQuery),
            pool.request().input('userId', sql.Int, userId).query(userTxQuery),
            pool.request().query(recentAlertsQuery),
            pool.request().input('userId', sql.Int, userId).query(etfTxQuery)
        ]);

        const latestFxRate = (fxResult.recordset.length > 0 && fxResult.recordset[0].rate > 0) 
            ? fxResult.recordset[0].rate 
            : 1.08;

        const rawHoldings = holdingsResult.recordset;

        // Snelle in-memory koppeling van fundamentals & berekeningen
        const fundsMap = new Map();
        for (const f of fundamentalsResult.recordset) {
            const key = `${f.stock_id}_${toIsoDateOnly(f.period_end_date)}`;
            fundsMap.set(key, f.report_date);
        }

        const calcsHistoryByStock = new Map();
        for (const c of allCalcsResult.recordset) {
            if (!calcsHistoryByStock.has(c.stock_id)) calcsHistoryByStock.set(c.stock_id, []);
            const pDateStr = toIsoDateOnly(c.period_end_date);
            const key = `${c.stock_id}_${pDateStr}`;
            const reportDate = fundsMap.get(key) || c.calculation_date || c.created_at || c.period_end_date;
            calcsHistoryByStock.get(c.stock_id).push({
                date: pDateStr,
                waardeVerdeling: parseFloat(c.waarde_verdeling) || 0,
                score: c.selectiecriteria ?? 5,
                intrinsiekeWaarde: parseFloat(c.intrinsieke_waarde) || 0,
                waardefactor_LTD_equity: c.waardefactor_LTD_equity,
                ltd_equity_mean: c.ltd_equity_mean,
                period_end_date: c.period_end_date,
                report_date: reportDate
            });
        }

        const latestPricesMap = new Map();
        for (const p of latestPricesResult.recordset) {
            latestPricesMap.set(p.aandeel_id, p);
        }

        const allStocks = stocksBasicResult.recordset.map(s => {
            const calcs = calcsHistoryByStock.get(s.aandeel_id) || [];
            const rc1 = calcs[0] || null;
            const rc2 = calcs[1] || null;
            const lp = latestPricesMap.get(s.aandeel_id) || null;
            return {
                aandeel_id: s.aandeel_id,
                ticker: s.ticker,
                name: s.name,
                asset_type: s.asset_type,
                asset_type_id: s.asset_type_id,
                waarde_verdeling: rc1?.waardeVerdeling ?? 0,
                prev_waarde_verdeling: rc2?.waardeVerdeling ?? null,
                intrinsieke_waarde: rc1?.intrinsiekeWaarde ?? null,
                selectiecriteria: rc1?.score ?? 5,
                waardefactor_LTD_equity: rc1?.waardefactor_LTD_equity ?? null,
                ltd_equity_mean: rc1?.ltd_equity_mean ?? null,
                period_end_date: rc1?.period_end_date ?? null,
                report_date: rc1?.report_date ?? null,
                prev_report_date: rc2?.report_date ?? null,
                current_price: lp?.closing_price ?? null,
                last_price_date: lp?.date ?? null
            };
        });

        const pricesByStock = new Map();
        for (const row of pricesResult.recordset) {
            if (!pricesByStock.has(row.aandeel_id)) {
                pricesByStock.set(row.aandeel_id, []);
            }
            pricesByStock.get(row.aandeel_id).push(row);
        }

        // Helper: haal de LAATSTE N kwartalen van Waardeverdeling op in chronologische volgorde (oud -> nieuw, links -> rechts)
        // Let op: calcsHistoryByStock staat gesorteerd op period_end_date DESC (index 0 = nieuwste kwartaal),
        // dus .slice(0, count).reverse() pakt exact de meest recente kwartalen en zet het nieuwste kwartaal rechts!
        const getRecentChronologicalWvHistory = (stockId, count = 8) => {
            const list = calcsHistoryByStock.get(stockId) || [];
            return list.slice(0, count).reverse();
        };

        // Helper: bereken EMA serie (conform backtestController MACD(30,90,9))
        const calcEmaSeriesForMacd = (data, period) => {
            if (!data || data.length < period) return Array(data ? data.length : 0).fill(NaN);
            const k = 2 / (period + 1);
            const emaArray = Array(data.length).fill(NaN);
            const initialSma = data.slice(0, period).reduce((sum, val) => sum + val, 0) / period;
            emaArray[period - 1] = initialSma;
            let prevEma = initialSma;
            for (let i = period; i < data.length; i++) {
                const cur = data[i] * k + prevEma * (1 - k);
                emaArray[i] = cur;
                prevEma = cur;
            }
            return emaArray;
        };

        // Helper: bereken live MACD(30,90,9) status per aandeel ("Is MACD rood geweest en kan het groen worden?")
        const calculateStockMacdStatus = (stockId) => {
            const history = pricesByStock.get(stockId) || [];
            if (history.length < 100) {
                return {
                    statusKey: 'UNKNOWN',
                    isRed: false,
                    wasRedAndTurningGreen: false,
                    isGreenCrossover: false,
                    badge: '⚪ Onvoldoende Koersdata',
                    detail: 'Minder dan 100 handelsdagen beschikbaar'
                };
            }

            const pricesOnly = history.map(p => parseFloat(p.closing_price) || 0);
            const fastEma = calcEmaSeriesForMacd(pricesOnly, 30);
            const slowEma = calcEmaSeriesForMacd(pricesOnly, 90);
            const macdLines = pricesOnly.map((_, i) => (
                !isNaN(fastEma[i]) && !isNaN(slowEma[i]) ? fastEma[i] - slowEma[i] : NaN
            ));
            const validStart = macdLines.findIndex(v => !isNaN(v));
            if (validStart === -1 || (macdLines.length - validStart) < 12) {
                return {
                    statusKey: 'UNKNOWN',
                    isRed: false,
                    wasRedAndTurningGreen: false,
                    isGreenCrossover: false,
                    badge: '⚪ Onvoldoende MACD Data',
                    detail: 'Te weinig datapunten voor signaallijn'
                };
            }

            const validMacd = macdLines.slice(validStart);
            const validSignal = calcEmaSeriesForMacd(validMacd, 9);
            const signalLines = Array(validStart).fill(NaN).concat(validSignal);

            const n = pricesOnly.length - 1;
            const macdNow = macdLines[n];
            const sigNow = signalLines[n];
            const histNow = macdNow - sigNow;
            const histPrev1 = macdLines[n - 1] - signalLines[n - 1];
            const histPrev2 = macdLines[n - 2] - signalLines[n - 2];
            const histPrev3 = macdLines[n - 3] - signalLines[n - 3];

            if (isNaN(histNow) || isNaN(histPrev1)) {
                return {
                    statusKey: 'UNKNOWN',
                    isRed: false,
                    wasRedAndTurningGreen: false,
                    isGreenCrossover: false,
                    badge: '⚪ Geen MACD',
                    detail: '-'
                };
            }

            // Tel hoeveel dagen de MACD in het rood zit (of zat vóór een recente crossover)
            let daysInRed = 0;
            for (let k = n; k >= Math.max(validStart + 9, n - 90); k--) {
                const h = macdLines[k] - signalLines[k];
                if (h < 0) daysInRed++;
                else if (k < n) break;
            }

            // Zoek diepste rode punt van de afgelopen 25 handelsdagen om herstel-% richting groen te meten
            let minHistRecent = histNow;
            for (let k = Math.max(validStart + 9, n - 25); k <= n; k++) {
                const h = macdLines[k] - signalLines[k];
                if (!isNaN(h) && h < minHistRecent) minHistRecent = h;
            }
            const recoveryPct = (histNow < 0 && minHistRecent < 0)
                ? Math.max(0, Math.min(99, Math.round(((histNow - minHistRecent) / Math.abs(minHistRecent)) * 100)))
                : (histNow >= 0 ? 100 : 0);

            // Check of er in de laatste 5 handelsdagen een crossover van Rood (<0) naar Groen (>=0) plaatsvond
            let recentCrossoverDaysAgo = null;
            if (histNow >= 0) {
                for (let back = 0; back <= 5; back++) {
                    const idx = n - back;
                    if (idx > validStart + 9) {
                        const hCur = macdLines[idx] - signalLines[idx];
                        const hPrev = macdLines[idx - 1] - signalLines[idx - 1];
                        if (hCur >= 0 && hPrev < 0) {
                            recentCrossoverDaysAgo = back;
                            break;
                        }
                    }
                }
            }

            const isRed = histNow < 0;
            const isTurningUpInRed = isRed && histNow > histPrev1;
            const isSustainedTurnInRed = isRed && histNow > histPrev1 && (histPrev1 >= histPrev2 || recoveryPct >= 25);

            let statusKey = 'GREEN_TREND';
            let badge = '🔵 MACD Groen (Loopt al)';
            let detail = `MACD (${macdNow.toFixed(2)}) boven Signaal (${sigNow.toFixed(2)})`;

            if (recentCrossoverDaysAgo !== null) {
                statusKey = 'GREEN_CROSSOVER';
                badge = '🟢 Net Groen Gekruist! (Koopsignaal)';
                detail = recentCrossoverDaysAgo === 0
                    ? 'Vandaag van rood naar groen gekruist!'
                    : `${recentCrossoverDaysAgo} handelsdag(en) geleden van rood naar groen gekruist`;
            } else if (isSustainedTurnInRed) {
                statusKey = 'RED_TURNING_GREEN';
                badge = `🔥 Was Rood ➔ Draait naar Groen (${recoveryPct}%)`;
                detail = `Al ${daysInRed}d rood, histogram stijgt nu richting crossover (${recoveryPct}% hersteld vanaf bodem)`;
            } else if (isTurningUpInRed) {
                statusKey = 'RED_TURNING_GREEN';
                badge = `👀 Rood ➔ Eerste Ommekeer (${recoveryPct}%)`;
                detail = `Al ${daysInRed}d rood, MACD krult vandaag omhoog richting signaallijn`;
            } else if (isRed) {
                statusKey = 'RED_FALLING';
                badge = `🔴 MACD Rood (${daysInRed}d • Nog Dalend)`;
                detail = `MACD zit in rode fase maar daalt nog; wacht op bodem en ommekeer omhoog`;
            } else if (histNow < histPrev1 && histPrev1 < histPrev2) {
                statusKey = 'GREEN_COOLING';
                badge = '🔵 MACD Groen ( zwakt af richting Rood)';
                detail = 'Nog boven signaallijn, maar momentum neemt af';
            }

            // Bouw de laatste 60 handelsdagen van MACD, Signaallijn, Histogram en Koers voor de Koopkans-Radar Geschiedenis Grafiek
            const historySeries = [];
            const seriesStart = Math.max(validStart + 9, n - 59);
            for (let k = seriesStart; k <= n; k++) {
                const mVal = macdLines[k];
                const sVal = signalLines[k];
                if (isNaN(mVal) || isNaN(sVal)) continue;
                const rawDate = history[k]?.date;
                const dStr = rawDate instanceof Date ? rawDate.toISOString().split('T')[0] : String(rawDate || '').split('T')[0];
                historySeries.push({
                    date: dStr,
                    close: parseFloat((pricesOnly[k] || 0).toFixed(2)),
                    macd: parseFloat(mVal.toFixed(3)),
                    signal: parseFloat(sVal.toFixed(3)),
                    hist: parseFloat((mVal - sVal).toFixed(3))
                });
            }

            return {
                statusKey,
                isRed,
                wasRedAndTurningGreen: statusKey === 'RED_TURNING_GREEN',
                isGreenCrossover: statusKey === 'GREEN_CROSSOVER',
                macdLine: parseFloat(macdNow.toFixed(3)),
                signalLine: parseFloat(sigNow.toFixed(3)),
                histogram: parseFloat(histNow.toFixed(3)),
                prevHistogram: parseFloat(histPrev1.toFixed(3)),
                prev2Histogram: !isNaN(histPrev2) ? parseFloat(histPrev2.toFixed(3)) : null,
                prev3Histogram: !isNaN(histPrev3) ? parseFloat(histPrev3.toFixed(3)) : null,
                recoveryPct,
                daysInRed,
                badge,
                detail,
                historySeries
            };
        };

        // Helper: bereken 200 SMA
        const calculateSma200 = (stockId) => {
            const history = pricesByStock.get(stockId) || [];
            if (history.length < 20) return null;
            const windowSize = Math.min(200, history.length);
            const slice = history.slice(-windowSize);
            const sum = slice.reduce((acc, p) => acc + (parseFloat(p.closing_price) || 0), 0);
            return sum / slice.length;
        };

        // Helper: bereken schuldgraad
        const getStockDebtRatio = (stockDetails) => {
            if (!stockDetails) return 0;
            return stockDetails.ltd_equity_mean ?? stockDetails.waardefactor_LTD_equity ?? 0;
        };

        // Helper: valutaconversie
        const toDisplayCurrency = (val, ticker, assetType) => {
            if (val === null || val === undefined || isNaN(val)) return 0;
            const isEurStock = (ticker && (ticker.endsWith('.DE') || ticker.endsWith('.AS') || ticker.endsWith('.BR'))) || assetType === 'ETF';
            if (isEur) {
                return isEurStock ? val : val / latestFxRate;
            } else {
                return isEurStock ? val * latestFxRate : val;
            }
        };

        // BEREKEN EXACTE CASH RESERVERING VOOR ETF's VS LOSSE AANDELEN
        // Gebruiker stort maandelijks minimaal €450 voor ETF's (€15/dag).
        // Startdatum ETF DCA: 1 oktober 2026 met startbedrag 0.
        const totalBrokerCash = balanceResult.recordset[0]?.total || 0;
        const etfStartDate = new Date('2026-10-01T00:00:00Z');
        const now = new Date();
        const daysSinceEtfStart = Math.max(0, (now.getTime() - etfStartDate.getTime()) / (1000 * 60 * 60 * 24));
        const theoreticalEtfPotAccrued = +(daysSinceEtfStart * 15.0).toFixed(2);

        // Werkelijke ETF aankopen sinds 1 oktober 2026
        let actualEtfSpentSinceStart = 0;
        for (const tx of (etfTxResult.recordset || [])) {
            const txDate = new Date(tx.purchase_time);
            if (txDate >= etfStartDate && tx.transaction_type === 'BUY') {
                actualEtfSpentSinceStart += (Number(tx.quantity) * Number(tx.price)) || 0;
            }
        }
        actualEtfSpentSinceStart = +actualEtfSpentSinceStart.toFixed(2);

        // Resterende actieve ETF pot = aangegroeid min werkelijk gekocht
        const etfReservedCash = Math.max(0, +(theoreticalEtfPotAccrued - actualEtfSpentSinceStart).toFixed(2));
        const rawFreeCashAfterEtf = Math.max(0, +(totalBrokerCash - Math.min(totalBrokerCash, etfReservedCash)).toFixed(2));
        let stocksAvailableCash = rawFreeCashAfterEtf;
        if (stocksFundingMode === 'pct_available_cash') {
            const pct = Math.max(1, Math.min(100, stocksMonthlyBudget || 100)) / 100;
            stocksAvailableCash = +(rawFreeCashAfterEtf * pct).toFixed(2);
        } else if (stocksFundingMode === 'monthly_amount') {
            stocksAvailableCash = +Math.min(rawFreeCashAfterEtf, Math.max(0, stocksMonthlyBudget || 500)).toFixed(2);
        }

        const cashAllocation = {
            totalBrokerCash: +totalBrokerCash.toFixed(2),
            etfReservedCash: +etfReservedCash.toFixed(2),
            stocksAvailableCash: +stocksAvailableCash.toFixed(2),
            monthlyEtfBudget: 450.0,
            dailyEtfRate: 15.0,
            etfStartDate: '2026-10-01',
            daysSinceEtfStart: Math.floor(daysSinceEtfStart),
            theoreticalEtfPotAccrued,
            actualEtfSpentSinceStart,
            explanation: `Van de totale broker cash (€${totalBrokerCash.toFixed(2)}) is €${etfReservedCash.toFixed(2)} gereserveerd voor de ETF DCA-pot (€15/dag sinds 01-10-2026). Het restant van €${stocksAvailableCash.toFixed(2)} is direct vrij beschikbaar voor kwaliteitsaandelen.`
        };

        // Verwerk de huidige holdings van de gebruiker
        let totalPortfolioValue = 0;
        let totalPortfolioCost = 0;
        const evaluatedHoldings = [];

        // Bereken broker-uitsplitsing per aandeel uit userTxResult
        const brokerQtyByStock = new Map();
        for (const tx of (userTxResult.recordset || [])) {
            const sid = tx.aandeel_id;
            const bName = String(tx.broker_name || 'Onbekend').trim();
            if (!brokerQtyByStock.has(sid)) brokerQtyByStock.set(sid, new Map());
            const bMap = brokerQtyByStock.get(sid);
            const curQty = bMap.get(bName) || 0;
            if (tx.transaction_type === 'BUY') bMap.set(bName, curQty + Number(tx.quantity || 0));
            else if (tx.transaction_type === 'SELL') bMap.set(bName, Math.max(0, curQty - Number(tx.quantity || 0)));
        }

        for (const h of rawHoldings) {
            const currentPriceConverted = toDisplayCurrency(h.current_price_raw, h.ticker, h.asset_type);
            const avgBuyPriceConverted = toDisplayCurrency(h.avg_buy_price_raw, h.ticker, h.asset_type);
            const holdingValue = h.quantity * currentPriceConverted;
            const holdingCost = h.quantity * avgBuyPriceConverted;

            const bMap = brokerQtyByStock.get(h.aandeel_id) || new Map();
            const holdingBrokers = [];
            for (const [bName, bQty] of bMap.entries()) {
                if (bQty > 0.0001) {
                    holdingBrokers.push({
                        broker_name: bName,
                        quantity: Number(bQty.toFixed(5)),
                        holdingValue: Number((bQty * currentPriceConverted).toFixed(2))
                    });
                }
            }
            holdingBrokers.sort((a, b) => b.holdingValue - a.holdingValue);
            const primaryBroker = holdingBrokers.length > 0
                ? holdingBrokers.map(b => b.broker_name).join(' + ')
                : 'Onbekend';

            totalPortfolioValue += holdingValue;
            totalPortfolioCost += holdingCost;

            const stockDetails = allStocks.find(s => s.aandeel_id === h.aandeel_id);
            const sma200Raw = calculateSma200(h.aandeel_id);
            const sma200 = sma200Raw !== null ? toDisplayCurrency(sma200Raw, h.ticker, h.asset_type) : null;
            const debtRatio = getStockDebtRatio(stockDetails);

            const intrinsicValueRaw = stockDetails?.intrinsieke_waarde || null;
            const intrinsicValue = intrinsicValueRaw !== null ? toDisplayCurrency(intrinsicValueRaw, h.ticker, h.asset_type) : null;
            const priceToIntrinsicRatio = (intrinsicValue && intrinsicValue > 0) ? (currentPriceConverted / intrinsicValue) : null;
            const score = stockDetails?.selectiecriteria ?? 5;
            const waardeVerdeling = stockDetails?.waarde_verdeling || 0;
            const prevWaardeVerdeling = stockDetails?.prev_waarde_verdeling ?? null;
            const isWvDropping = (prevWaardeVerdeling !== null && waardeVerdeling < prevWaardeVerdeling && prevWaardeVerdeling > 0);
            const wvDropFraction = isWvDropping ? Math.min(1, Math.max(0, (prevWaardeVerdeling - waardeVerdeling) / prevWaardeVerdeling)) : 0;
            const wvDropPct = wvDropFraction * 100;

            const isAbove200Sma = sma200 !== null ? (currentPriceConverted >= sma200) : true;
            const isLowDebt = debtRatio <= maxDebtRatio;

            // Bepaal het signaal
            let actionType = 'HOLD';
            let actionLabel = '🟡 Behouden';
            let actionSeverity = 'neutral';
            let actionReason = 'Positie voldoet aan kwaliteitsstandaarden en ligt netjes binnen de bandbreedte.';
            let isAligned = true;

            if (h.asset_type === 'ETF' || h.asset_type_id === 2) {
                actionType = 'ETF_INDEX';
                actionLabel = 'ℹ️ Index ETF';
                actionSeverity = 'info';
                actionReason = 'Brede index-tracker. Wordt beheerd via de ETF DCA & Timing Strategie (€450/mnd).';
                isAligned = true;
            } else if (score < 5) {
                actionType = 'MANDATORY_SELL_SCORE';
                actionLabel = '🔴 Verplichte Verkoop (Score < 5)';
                actionSeverity = 'danger';
                actionReason = `Score (${score}/5) voldoet niet meer aan de Super-Kwaliteit criteria. Sluit positie (100%) verplicht om kapitaal te beschermen.`;
                isAligned = false;
            } else if (isWvDropping && wvDropFraction > 0) {
                const rawSellRatio = Math.max(0.01, Math.min(1.0, wvDropFraction || 0.1));
                const rawSellAmountEur = holdingValue * rawSellRatio;
                const absWvDiff = (waardeVerdeling - prevWaardeVerdeling);

                // STRATEGIE REGEL VOOR DEELVERKOPEN (Dynamisch volgens gebruikersinstellingen):
                // - < minOrderSkipThreshold (€50): NIET VERKOPEN (onevenredige transactiekosten)
                // - minOrderSkipThreshold tot minOrderAmount: Afronden naar minOrderAmount (€100)
                // - >= minOrderAmount: Normaal voorgesteld bedrag (afgerond op 0,1 stuks bij fractioneel)
                if (rawSellAmountEur < minOrderSkipThreshold) {
                    actionType = 'MANDATORY_PARTIAL_SELL_WV_TOO_SMALL';
                    actionLabel = `🟡 Deelverkoop Te Klein (< €${minOrderSkipThreshold.toFixed(0)}: Niet Verkopen)`;
                    actionSeverity = 'neutral';
                    actionReason = `Waardeverdeling is gedaald van ${prevWaardeVerdeling.toFixed(2)}% naar ${waardeVerdeling.toFixed(2)}% (${absWvDiff.toFixed(2)}% verschil, -${wvDropPct.toFixed(1)}%). Het berekende verkoopbedrag is echter slechts € ${rawSellAmountEur.toFixed(2)} (< € ${minOrderSkipThreshold.toFixed(0)} minimum drempel). Conform de strategie wordt dit NIET verkocht om onevenredige transactiekosten te vermijden.`;
                    isAligned = true;
                } else if (rawSellAmountEur >= minOrderSkipThreshold && rawSellAmountEur < minOrderAmount) {
                    actionType = 'MANDATORY_PARTIAL_SELL_WV';
                    actionLabel = `🔴 Verplichte Deelverkoop (Afgerond naar €${minOrderAmount.toFixed(0)})`;
                    actionSeverity = 'danger';
                    actionReason = `Waardeverdeling is gedaald van ${prevWaardeVerdeling.toFixed(2)}% naar ${waardeVerdeling.toFixed(2)}% (${absWvDiff.toFixed(2)}% verschil, -${wvDropPct.toFixed(1)}%). Voorstel was € ${rawSellAmountEur.toFixed(2)}, afgerond naar minimum effectieve ordergrootte van € ${minOrderAmount.toFixed(0)}.`;
                    isAligned = false;
                } else {
                    actionType = 'MANDATORY_PARTIAL_SELL_WV';
                    actionLabel = `🔴 Verplichte Deelverkoop (-${wvDropPct.toFixed(1)}%)`;
                    actionSeverity = 'danger';
                    actionReason = `Waardeverdeling is gedaald van ${prevWaardeVerdeling.toFixed(2)}% naar ${waardeVerdeling.toFixed(2)}% (${absWvDiff.toFixed(2)}% verschil, -${wvDropPct.toFixed(1)}%). Verkoop ${wvDropPct.toFixed(1)}% van deze positie verplicht conform de strategie.`;
                    isAligned = false;
                }
            } else if (priceToIntrinsicRatio !== null && priceToIntrinsicRatio >= takeProfitRatio) {
                actionType = 'TAKE_PROFIT';
                actionLabel = '💰 Winstnemen';
                actionSeverity = 'warning';
                actionReason = `Koers (${priceToIntrinsicRatio.toFixed(2)}x intrinsiek) is fors overgewaardeerd (> ${takeProfitRatio}x). Behoud als sterke winnaar, of room af bij rotatie naar een nieuw ondergewaardeerd 5/5 aandeel.`;
                isAligned = true;
            } else if (!isAbove200Sma) {
                actionType = 'TRIM_DOWNTREND';
                actionLabel = '🔴 Afbouwen (Trendbreuk)';
                actionSeverity = 'warning';
                actionReason = `Koers is onder het 200-daags gemiddelde (${sma200 ? sma200.toFixed(2) : '-'}) gezakt. Beperk neerwaarts marktrisico bij rotatie.`;
                isAligned = false;
            } else if (score >= 5 && priceToIntrinsicRatio !== null && priceToIntrinsicRatio <= maxPriceToIntrinsic && isAbove200Sma && isLowDebt) {
                actionType = 'BUY_MORE';
                actionLabel = '🟢 Uitbreiden (Koopkans)';
                actionSeverity = 'success';
                actionReason = 'Voldoet aan alle 5/5 criteria, koers boven 200 SMA en noteert onder intrinsieke waarde.';
                isAligned = true;
            }

            evaluatedHoldings.push({
                stockId: h.aandeel_id,
                ticker: h.ticker,
                name: h.name,
                assetType: h.asset_type,
                quantity: h.quantity,
                avgBuyPrice: avgBuyPriceConverted,
                currentPrice: currentPriceConverted,
                holdingValue,
                holdingCost,
                profit: holdingValue - holdingCost,
                profitPct: holdingCost > 0 ? ((holdingValue - holdingCost) / holdingCost) * 100 : 0,
                intrinsicValue,
                priceToIntrinsicRatio,
                sma200,
                isAbove200Sma,
                debtRatio,
                isLowDebt,
                score,
                waardeVerdeling,
                prevWaardeVerdeling,
                wvDiff: prevWaardeVerdeling !== null ? parseFloat((waardeVerdeling - prevWaardeVerdeling).toFixed(2)) : 0,
                wvDiffPct: (prevWaardeVerdeling !== null && prevWaardeVerdeling > 0) ? parseFloat((((waardeVerdeling - prevWaardeVerdeling) / prevWaardeVerdeling) * 100).toFixed(1)) : 0,
                isWvDropping,
                wvHistory: getRecentChronologicalWvHistory(h.aandeel_id, 8),
                wvDropFraction,
                wvDropPct,
                periodEndDate: stockDetails?.period_end_date ? (stockDetails.period_end_date instanceof Date ? stockDetails.period_end_date.toISOString().split('T')[0] : String(stockDetails.period_end_date).split('T')[0]) : null,
                reportDate: stockDetails?.report_date ? (stockDetails.report_date instanceof Date ? stockDetails.report_date.toISOString().split('T')[0] : String(stockDetails.report_date).split('T')[0]) : null,
                actionType,
                actionLabel,
                actionSeverity,
                actionReason,
                isAligned,
                primaryBroker,
                brokers: holdingBrokers
            });
        }

        // Voeg gewichten toe aan holdings
        evaluatedHoldings.forEach(h => {
            h.weightPct = totalPortfolioValue > 0 ? (h.holdingValue / totalPortfolioValue) * 100 : 0;
        });

        // Zoek alle Top Aankoopkandidaten van Vandaag uit het hele universum
        const topBuyCandidates = [];
        for (const s of allStocks) {
            if (s.asset_type === 'ETF' || s.asset_type_id === 2 || !s.current_price || s.current_price <= 0) continue;

            const currentPriceConverted = toDisplayCurrency(s.current_price, s.ticker, s.asset_type);
            const intrinsicValueRaw = s.intrinsieke_waarde;
            if (!intrinsicValueRaw || intrinsicValueRaw <= 0) continue;

            const intrinsicValueConverted = toDisplayCurrency(intrinsicValueRaw, s.ticker, s.asset_type);
            const priceToIntrinsicRatio = currentPriceConverted / intrinsicValueConverted;
            const sma200Raw = calculateSma200(s.aandeel_id);
            const sma200 = sma200Raw !== null ? toDisplayCurrency(sma200Raw, s.ticker, s.asset_type) : null;
            const isAbove200Sma = sma200 !== null ? (currentPriceConverted >= sma200) : true;
            const debtRatio = getStockDebtRatio(s);
            const isLowDebt = debtRatio <= maxDebtRatio;
            const score = s.selectiecriteria ?? 5;
            const waardeVerdeling = s.waarde_verdeling || 0;

            const isWvDroppingStock = (s.prev_waarde_verdeling !== null && s.waarde_verdeling < s.prev_waarde_verdeling);
            if (score === 5 && priceToIntrinsicRatio <= maxPriceToIntrinsic && isAbove200Sma && isLowDebt && !isWvDroppingStock) {
                const existingHolding = evaluatedHoldings.find(h => h.stockId === s.aandeel_id);
                topBuyCandidates.push({
                    stockId: s.aandeel_id,
                    ticker: s.ticker,
                    name: s.name,
                    score,
                    waardeVerdeling,
                    prevWaardeVerdeling: s.prev_waarde_verdeling ?? null,
                    wvDiff: s.prev_waarde_verdeling !== null ? parseFloat((waardeVerdeling - s.prev_waarde_verdeling).toFixed(2)) : 0,
                    wvDiffPct: (s.prev_waarde_verdeling !== null && s.prev_waarde_verdeling > 0) ? parseFloat((((waardeVerdeling - s.prev_waarde_verdeling) / s.prev_waarde_verdeling) * 100).toFixed(1)) : 0,
                    wvHistory: getRecentChronologicalWvHistory(s.aandeel_id, 8),
                    currentPrice: currentPriceConverted,
                    intrinsicValue: intrinsicValueConverted,
                    priceToIntrinsicRatio,
                    discountPct: ((intrinsicValueConverted - currentPriceConverted) / intrinsicValueConverted) * 100,
                    sma200,
                    isAbove200Sma,
                    debtRatio,
                    currentlyOwned: !!existingHolding,
                    currentWeightPct: existingHolding ? existingHolding.weightPct : 0,
                    targetWeightPct: 10.0,
                    suggestedAction: existingHolding ? 'Positie verder uitbreiden' : 'Nieuwe toppositie openen'
                });
            }
        }

        topBuyCandidates.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return a.priceToIntrinsicRatio - b.priceToIntrinsicRatio;
        });

        // Bereken het Ideale Portfolio (Uitsluitend Super-Kwaliteit aandelen met Score 5/5)
        const idealUniverse = allStocks
            .filter(s => s.asset_type !== 'ETF' && s.asset_type_id !== 2 && s.current_price > 0 && s.intrinsieke_waarde > 0)
            .map(s => {
                const curPrice = toDisplayCurrency(s.current_price, s.ticker, s.asset_type);
                const intVal = toDisplayCurrency(s.intrinsieke_waarde, s.ticker, s.asset_type);
                const ratio = curPrice / intVal;
                const sma = calculateSma200(s.aandeel_id);
                const debt = getStockDebtRatio(s);
                const score = s.selectiecriteria ?? 5;
                const wv = s.waarde_verdeling || 0;
                return {
                    stockId: s.aandeel_id,
                    ticker: s.ticker,
                    name: s.name,
                    score,
                    waardeVerdeling: wv,
                    currentPrice: curPrice,
                    intrinsicValue: intVal,
                    priceToIntrinsicRatio: ratio,
                    discountPct: ((intVal - curPrice) / intVal) * 100,
                    isAbove200Sma: sma !== null ? (curPrice >= toDisplayCurrency(sma, s.ticker, s.asset_type)) : true,
                    debtRatio: debt
                };
            })
            .filter(s => s.score === 5)
            .sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score;
                return b.waardeVerdeling - a.waardeVerdeling;
            });

        const topIdealStocks = idealUniverse;
        const totalIdealWaardeverdeling = topIdealStocks.reduce((sum, s) => sum + (parseFloat(s.waardeVerdeling) > 0 ? parseFloat(s.waardeVerdeling) : 1), 0);
        // BELANGRIJK: Bereken het doelkapitaal van deze strategie volgens de gekozen kapitaalverdeling (funding_mode):
        // - 'pct_total_portfolio': X% van (Belegde waarde + Vrije Cash)
        // - 'pct_available_cash' / 'monthly_amount' / 'available_cash' / 'cash_plus_rotation': Belegde waarde + toegewezen vrije cash
        let totalDeployableStocksCapital = (totalPortfolioValue + stocksAvailableCash) > 0
            ? (totalPortfolioValue + stocksAvailableCash)
            : 1000;
        if (stocksFundingMode === 'pct_total_portfolio') {
            const pct = Math.max(1, Math.min(100, stocksMonthlyBudget || 50)) / 100;
            const totalCombinedWealth = totalPortfolioValue + rawFreeCashAfterEtf;
            totalDeployableStocksCapital = Math.max(100, totalCombinedWealth * pct);
            stocksAvailableCash = +Math.min(rawFreeCashAfterEtf, Math.max(0, totalDeployableStocksCapital - totalPortfolioValue)).toFixed(2);
            cashAllocation.stocksAvailableCash = stocksAvailableCash;
        }
        
        const idealPortfolio = topIdealStocks.map(s => {
            const stockWv = (parseFloat(s.waardeVerdeling) > 0 ? parseFloat(s.waardeVerdeling) : 1);
            const targetWeightPct = totalIdealWaardeverdeling > 0 
                ? ((stockWv / totalIdealWaardeverdeling) * 100) 
                : (100 / topIdealStocks.length);

            const targetValueEur = totalDeployableStocksCapital * (targetWeightPct / 100);
            const targetShares = s.currentPrice > 0 ? (targetValueEur / s.currentPrice) : 0;
            const currentHolding = evaluatedHoldings.find(h => h.stockId === s.stockId);
            const currentValueEur = currentHolding ? currentHolding.holdingValue : 0;
            const currentWeightPct = totalDeployableStocksCapital > 0 ? ((currentValueEur / totalDeployableStocksCapital) * 100) : 0;
            const currentShares = currentHolding ? currentHolding.quantity : 0;

            const stockDetails = allStocks.find(st => st.aandeel_id === s.stockId);
            const prevWv = stockDetails?.prev_waarde_verdeling ?? null;
            const wvDiff = prevWv !== null ? parseFloat((s.waardeVerdeling - prevWv).toFixed(2)) : 0;
            const wvDiffPct = (prevWv !== null && prevWv > 0) ? parseFloat((((s.waardeVerdeling - prevWv) / prevWv) * 100).toFixed(1)) : 0;
            const isWvDropping = prevWv !== null && s.waardeVerdeling < prevWv;
            const isWvRising = prevWv !== null && s.waardeVerdeling > prevWv;
            const isWvOk = !isWvDropping;

            // Pijler 1: MACD status ("Is MACD rood geweest en kan het groen worden?")
            const macdStatus = calculateStockMacdStatus(s.stockId);

            // Pijler 2: Onderwaardering ("Is het genoeg ondergewaardeerd?")
            // Statistisch optimale hybride regel:
            // - <= 1.00x intrinsiek (korting, incl. <= 0.75x): ELK MACD signaal telt (ook boven de 0-lijn)
            // - 1.00x - 1.30x intrinsiek (lichte premie): ENKEL MACD signaal ONDER de 0-lijn (signalLine < 0) telt
            const ratio = s.priceToIntrinsicRatio;
            const isUndervaluedEnough = ratio !== null && ratio !== undefined && ratio <= maxPriceToIntrinsic;
            const isDeeplyUndervalued = ratio !== null && ratio !== undefined && ratio <= 1.0;
            const requiresMacdUnderZero = ratio !== null && ratio !== undefined && ratio > 1.0 && ratio <= maxPriceToIntrinsic;
            const isMacdUnderZeroNow = (macdStatus.signalLine ?? 0) < 0;
            const isMacdZeroRuleOk = !requiresMacdUnderZero || isMacdUnderZeroNow;

            const valuationStatus = {
                isUndervaluedEnough,
                isDeeplyUndervalued,
                requiresMacdUnderZero,
                isMacdZeroRuleOk,
                ratio: ratio ? parseFloat(ratio.toFixed(2)) : null,
                maxAllowedRatio: maxPriceToIntrinsic,
                badge: isDeeplyUndervalued
                    ? `🟢 Korting (${ratio.toFixed(2)}x ≤ 1.0x • Elk MACD telt)`
                    : isUndervaluedEnough
                    ? `🟡 Premie (${ratio.toFixed(2)}x ≤ ${maxPriceToIntrinsic}x • Enkel MACD < 0)`
                    : `🔴 Te Duur (${ratio ? ratio.toFixed(2) : '-'}x > ${maxPriceToIntrinsic}x)`,
                detail: isDeeplyUndervalued
                    ? `${s.discountPct.toFixed(1)}% onder intrinsieke waarde (elk MACD signaal telt)`
                    : isUndervaluedEnough
                    ? `Tussen 1.0x en ${maxPriceToIntrinsic}x intrinsiek: koopsignaal telt enkel als MACD onder de 0-lijn kruist`
                    : `Boven de maximale koopgrens van ${maxPriceToIntrinsic}x intrinsiek`
            };

            // Pijler 3: Stijgende Waardeverdeling ("Is er een stijgende waardeverdeling?")
            const wvTrendStatus = {
                isRising: isWvRising,
                isStable: !isWvRising && !isWvDropping,
                isDropping: isWvDropping,
                isOkForBuy: isWvOk,
                badge: isWvRising
                    ? `🟢 Stijgend (+${wvDiff.toFixed(1)}%)`
                    : isWvDropping
                    ? `🔴 Dalend (${wvDiff.toFixed(1)}%)`
                    : `🟢 Stabiel (0.0%)`
            };

            // Gecombineerde Koopkans-Radar ("Waar zit een koopkans aan te komen en moet ik op beginnen letten?")
            let opportunityRadar = {
                status: 'WAIT_FOR_DIP',
                priorityRank: 4,
                badge: '⏳ Wacht op MACD Dip',
                reason: 'Fundamenteel koopwaardig, maar MACD loopt al in het groen'
            };

            if (!isWvOk && !isUndervaluedEnough) {
                opportunityRadar = {
                    status: 'BLOCKED',
                    priorityRank: 5,
                    badge: '⛔ Geen Koop (Te Duur & Dalende WV)',
                    reason: `Noteert > ${maxPriceToIntrinsic}x intrinsiek én dalende waardeverdeling`
                };
            } else if (!isUndervaluedEnough) {
                opportunityRadar = {
                    status: 'BLOCKED',
                    priorityRank: 5,
                    badge: `⛔ Te Duur (> ${maxPriceToIntrinsic}x)`,
                    reason: macdStatus.wasRedAndTurningGreen
                        ? `MACD draait naar groen, maar koers (${ratio?.toFixed(2)}x) is te hoog (> ${maxPriceToIntrinsic}x)`
                        : `Wacht op lagere koers (≤ ${maxPriceToIntrinsic}x intrinsiek)`
                };
            } else if (!isWvOk) {
                opportunityRadar = {
                    status: 'BLOCKED',
                    priorityRank: 5,
                    badge: '⛔ Dalende Waardeverdeling',
                    reason: `Waardeverdeling daalde recent (${wvDiff.toFixed(1)}%); strategie koopt niet bij daling`
                };
            } else if (requiresMacdUnderZero && !isMacdUnderZeroNow) {
                opportunityRadar = {
                    status: 'WAIT_FOR_DIP',
                    priorityRank: 4,
                    badge: '⏳ Wacht op MACD < 0 (Koers > 1.0x)',
                    reason: `Koers noteert ${ratio?.toFixed(2)}x (tussen 1.0x en ${maxPriceToIntrinsic}x): enkel aankoop bij een MACD-kruising ONDER de 0-lijn (huidig signaal: ${macdStatus.signalLine})`
                };
            } else if (macdStatus.isGreenCrossover) {
                opportunityRadar = {
                    status: 'BUY_NOW',
                    priorityRank: 1,
                    badge: '🟢 NU KOOPKANS! (3/3 Groen)',
                    reason: isDeeplyUndervalued
                        ? `Korting (${ratio?.toFixed(2)}x ≤ 1.0x) + Stijgende/Stabiele WV + MACD net groen gekruist!`
                        : `Waardering ${ratio?.toFixed(2)}x + Stijgende/Stabiele WV + MACD net ONDER de 0-lijn groen gekruist!`
                };
            } else if (macdStatus.wasRedAndTurningGreen) {
                opportunityRadar = {
                    status: 'WATCH_TURNING_GREEN',
                    priorityRank: 2,
                    badge: '🔥 OPLETTEN: Koopkans op Komst!',
                    reason: `Waardering (${ratio?.toFixed(2)}x) + Stijgende WV + MACD was rood en draait nu richting groen (${macdStatus.recoveryPct}%)!`
                };
            } else if (macdStatus.isRed) {
                opportunityRadar = {
                    status: 'WATCH_IN_RED',
                    priorityRank: 3,
                    badge: '👀 Op Watchlist (MACD in Rood)',
                    reason: `Waardering (${ratio?.toFixed(2)}x) & WV staan klaar! Wacht tot rode MACD (${macdStatus.daysInRed}d) omhoog krult`
                };
            }

            // Bereken exact wat je MORGEN moet investeren als het koopsignaal morgen valt (conform strategie-formule!)
            let tomorrowOrder = {
                canBuyTomorrow: false,
                shares: 0,
                amountEur: 0,
                valuationFactor: 1.0,
                fundingStatus: 'BLOCKED',
                badge: '🛑 € 0 (Geen aankoop)',
                detail: ''
            };

            if (!isUndervaluedEnough) {
                tomorrowOrder = {
                    canBuyTomorrow: false,
                    shares: 0,
                    amountEur: 0,
                    valuationFactor: 0,
                    fundingStatus: 'BLOCKED_OVERVALUED',
                    badge: `🛑 € 0 (Te duur > ${maxPriceToIntrinsic}x)`,
                    detail: `Strategie koopt niet boven ${maxPriceToIntrinsic}x intrinsiek`
                };
            } else if (!isWvOk) {
                tomorrowOrder = {
                    canBuyTomorrow: false,
                    shares: 0,
                    amountEur: 0,
                    valuationFactor: 0,
                    fundingStatus: 'BLOCKED_WV_DROP',
                    badge: '🛑 € 0 (Dalende WV)',
                    detail: 'Strategie koopt niet bij dalende waardeverdeling'
                };
            } else {
                // 100% IDENTIEK AAN BACKTEST: Benodigde aankoop = Doelbedrag (op basis van Aandelen + Vrije Cash) min Huidig Bezit
                let simAmountEur = Math.max(0, targetValueEur - currentValueEur);

                if (simAmountEur < minOrderSkipThreshold) {
                    tomorrowOrder = {
                        canBuyTomorrow: false,
                        shares: 0,
                        amountEur: 0,
                        valuationFactor: 1.0,
                        fundingStatus: 'TARGET_REACHED',
                        badge: '🎯 € 0 (Streefdoel bereikt)',
                        detail: `Tekort (€${simAmountEur.toFixed(0)}) < €${minOrderSkipThreshold.toFixed(0)} minimum drempel`
                    };
                } else {
                    if (simAmountEur < minOrderAmount) {
                        simAmountEur = minOrderAmount;
                    }
                    const simShares = s.currentPrice > 0
                        ? (allowFractionalShares
                            ? Math.round((simAmountEur / s.currentPrice) * 10) / 10
                            : Math.floor(simAmountEur / s.currentPrice))
                        : 0;
                    const finalSimAmountEur = parseFloat((simShares * s.currentPrice).toFixed(2));

                    if (simShares <= 0 || finalSimAmountEur < minOrderSkipThreshold) {
                        tomorrowOrder = {
                            canBuyTomorrow: false,
                            shares: 0,
                            amountEur: 0,
                            valuationFactor: 1.0,
                            fundingStatus: 'TARGET_REACHED',
                            badge: '🎯 € 0 (Streefdoel bereikt)',
                            detail: 'Reeds voldoende stuks in bezit'
                        };
                    } else {
                        const hasDirectCash = stocksAvailableCash >= finalSimAmountEur;
                        tomorrowOrder = {
                            canBuyTomorrow: true,
                            shares: parseFloat(simShares.toFixed(2)),
                            amountEur: finalSimAmountEur,
                            valuationFactor: 1.0,
                            fundingStatus: hasDirectCash ? 'DIRECT_CASH' : 'ROTATION_OR_PARTIAL',
                            badge: `Koop ${parseFloat(simShares.toFixed(2))} stuks (€ ${finalSimAmountEur.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
                            detail: hasDirectCash
                                ? `🟢 Direct uit vrije cash (€${stocksAvailableCash.toFixed(0)} vrij • Conform Backtest)`
                                : `⚠️ Vrije cash is €${stocksAvailableCash.toFixed(0)} (tekort €${(finalSimAmountEur - stocksAvailableCash).toFixed(0)} via snoei van zwakkere positie)`
                        };
                    }
                }
            }

            return {
                stockId: s.stockId,
                ticker: s.ticker,
                name: s.name,
                score: s.score,
                currentPrice: s.currentPrice,
                intrinsicValue: s.intrinsicValue,
                discountPct: s.discountPct,
                priceToIntrinsicRatio: s.priceToIntrinsicRatio,
                targetWeightPct: parseFloat(targetWeightPct.toFixed(1)),
                targetValueEur: parseFloat(targetValueEur.toFixed(2)),
                targetShares: parseFloat(targetShares.toFixed(2)),
                currentWeightPct: parseFloat(currentWeightPct.toFixed(1)),
                currentValueEur: parseFloat(currentValueEur.toFixed(2)),
                currentShares: parseFloat(currentShares.toFixed(2)),
                diffValueEur: parseFloat((targetValueEur - currentValueEur).toFixed(2)),
                diffShares: parseFloat((targetShares - currentShares).toFixed(2)),
                waardeVerdeling: s.waardeVerdeling,
                prevWaardeVerdeling: prevWv,
                wvDiff,
                wvDiffPct,
                isWvDropping,
                isWvRising,
                wvHistory: getRecentChronologicalWvHistory(s.stockId, 8),
                macdStatus,
                valuationStatus,
                wvTrendStatus,
                opportunityRadar,
                tomorrowOrder
            };
        });

        const formatEur = (v) => '€ ' + (v || 0).toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

        // Exact Actieplan
        const exactActions = [];

        // Actie 1: VERPLICHTE VERKOOPORDERS (Score < 5 of Daling Waardeverdeling >= minOrderSkipThreshold)
        // BELANGRIJK: Verkooporder kan pas ten vroegste worden ingelegd op de RAPPORTAGEDATUM!
        const mandatorySellHoldings = evaluatedHoldings.filter(h => h.actionType === 'MANDATORY_SELL_SCORE' || h.actionType === 'MANDATORY_PARTIAL_SELL_WV');
        mandatorySellHoldings.forEach(h => {
            const isFullSell = h.actionType === 'MANDATORY_SELL_SCORE';
            const rawSellRatio = isFullSell ? 1.0 : Math.max(0.01, Math.min(1.0, h.wvDropFraction || 0.1));
            const rawSellAmountEur = h.holdingValue * rawSellRatio;
            const effectiveSellDate = h.reportDate || h.periodEndDate || new Date().toISOString().split('T')[0];

            let sellAmountEur = rawSellAmountEur;
            let sellShares = h.quantity * rawSellRatio;
            let isRoundedToThreshold = false;

            if (!isFullSell) {
                if (rawSellAmountEur < minOrderSkipThreshold) {
                    return; // Onder skip-drempel (€50): overslaan wegens transactiekosten
                } else if (rawSellAmountEur < minOrderAmount) {
                    sellAmountEur = Math.min(h.holdingValue, minOrderAmount);
                    isRoundedToThreshold = true;
                }
            }

            if (isFullSell) {
                sellShares = h.quantity;
            } else if (allowFractionalShares) {
                sellShares = Math.min(h.quantity, Math.round((sellAmountEur / h.currentPrice) * 10) / 10);
            } else {
                sellShares = Math.min(h.quantity, Math.ceil(sellAmountEur / h.currentPrice));
            }
            sellAmountEur = sellShares * h.currentPrice;

            if (sellShares <= 0) return;

            exactActions.push({
                type: isFullSell ? 'MANDATORY_SELL' : 'MANDATORY_PARTIAL_SELL',
                isMandatory: true,
                badge: isFullSell 
                    ? '🔴 Verplichte Verkoop (Score < 5)' 
                    : (isRoundedToThreshold ? `🔴 Verplichte Deelverkoop (Afgerond naar €${minOrderAmount.toFixed(0)})` : `🔴 Verplichte Deelverkoop (-${h.wvDropPct.toFixed(1)}%)`),
                ticker: h.ticker,
                name: h.name,
                actionVerb: isFullSell 
                    ? 'Volledig Verkopen (100%)' 
                    : (isRoundedToThreshold ? `Deelverkoop (€ ${minOrderAmount.toFixed(0)})` : `Deelverkoop (${h.wvDropPct.toFixed(1)}%)`),
                amountEur: parseFloat(sellAmountEur.toFixed(2)),
                shares: parseFloat(sellShares.toFixed(2)),
                currentPrice: h.currentPrice,
                currentWeightPct: parseFloat(h.weightPct.toFixed(1)),
                reportDate: h.reportDate,
                periodEndDate: h.periodEndDate,
                timingTrigger: isFullSell 
                    ? `Rapportagedatum (${effectiveSellDate}): Score is gezakt naar ${h.score}/5. Verkooporder direct inleggen vanaf deze publicatiedatum.`
                    : (isRoundedToThreshold
                        ? `Rapportagedatum (${effectiveSellDate}): Waardeverdeling gedaald van ${h.prevWaardeVerdeling?.toFixed(1)}% naar ${h.waardeVerdeling?.toFixed(1)}% (-${h.wvDropPct.toFixed(1)}%). Oorspronkelijk voorstel was € ${rawSellAmountEur.toFixed(2)}, afgerond naar € ${minOrderAmount.toFixed(0)} (${parseFloat(sellShares.toFixed(2))} stuks) vanaf deze datum.`
                        : `Rapportagedatum (${effectiveSellDate}): Waardeverdeling gedaald van ${h.prevWaardeVerdeling?.toFixed(1)}% naar ${h.waardeVerdeling?.toFixed(1)}% (-${h.wvDropPct.toFixed(1)}%). Verkoop ${parseFloat(sellShares.toFixed(2))} stuks vanaf deze datum.`),
                rationale: isFullSell
                    ? `Sluit de positie van ${formatEur(h.holdingValue)} ten vroegste op de rapportagedatum (${effectiveSellDate}) om kapitaal te beschermen tegen fundamentele verzwakking.`
                    : (isRoundedToThreshold
                        ? `Verkoop ${parseFloat(sellShares.toFixed(2))} stuks (${formatEur(sellAmountEur)}) ten vroegste vanaf de rapportagedatum (${effectiveSellDate}). Voorstel van ${formatEur(rawSellAmountEur)} is verhoogd naar de minimum effectieve orderdrempel van € ${minOrderAmount.toFixed(0)}.`
                        : `Verkoop ${parseFloat(sellShares.toFixed(2))} stuks (${formatEur(sellAmountEur)}) ten vroegste vanaf de rapportagedatum (${effectiveSellDate}) om de positie terug te brengen naar de lagere waardeverdeling.`)
            });
        });

        // Actie 2: Winstnemen
        const takeProfitHoldings = evaluatedHoldings.filter(h => h.actionType === 'TAKE_PROFIT');
        takeProfitHoldings.forEach(h => {
            const sellRatio = (h.priceToIntrinsicRatio >= 2.5) ? 1.0 : 0.5;
            const sellAmountEur = h.holdingValue * sellRatio;
            const sellShares = h.quantity * sellRatio;

            exactActions.push({
                type: 'TAKE_PROFIT',
                badge: '💰 Winstnemen',
                ticker: h.ticker,
                name: h.name,
                actionVerb: sellRatio === 1.0 ? 'Volledig Verkopen (100%)' : 'Winst Afromen (50%)',
                amountEur: parseFloat(sellAmountEur.toFixed(2)),
                shares: parseFloat(sellShares.toFixed(2)),
                currentPrice: h.currentPrice,
                currentWeightPct: parseFloat(h.weightPct.toFixed(1)),
                timingTrigger: `Koers (${h.priceToIntrinsicRatio.toFixed(2)}x intrinsiek) is extreem overgewaardeerd. Voer order in bij de opening.`,
                rationale: `Stel ${formatEur(sellAmountEur)} veilig om direct te herbeleggen in 5/5 koopkansen.`
            });
        });

        // Actie 3: Snoeien / Roteren bij trendbreuk
        const trimHoldings = evaluatedHoldings.filter(h => h.actionType === 'TRIM_DOWNTREND');
        trimHoldings.forEach((h, idx) => {
            const targetBuy = topBuyCandidates[idx % Math.max(1, topBuyCandidates.length)];
            const sellAmountEur = h.holdingValue;
            const sellShares = h.quantity;
            const buyShares = targetBuy && targetBuy.currentPrice > 0 ? (sellAmountEur / targetBuy.currentPrice) : 0;

            exactActions.push({
                type: 'TRIM_ROTATE',
                badge: '🔄 Snoeien & Roteren',
                ticker: h.ticker,
                name: h.name,
                actionVerb: 'Sluiten & Herinvesteren',
                amountEur: parseFloat(sellAmountEur.toFixed(2)),
                shares: parseFloat(sellShares.toFixed(2)),
                currentPrice: h.currentPrice,
                currentWeightPct: parseFloat(h.weightPct.toFixed(1)),
                targetRotateTicker: targetBuy ? targetBuy.ticker : null,
                targetRotateShares: parseFloat(buyShares.toFixed(2)),
                timingTrigger: targetBuy 
                    ? `Snoei ${h.ticker} alleen om DIRECT ${targetBuy.ticker} aan te kopen (wacht op MACD koopsignaal / koers > 200 SMA van ${targetBuy.ticker}).`
                    : `Snoei ${h.ticker} wegens trendbreuk onder 200 SMA.`,
                rationale: targetBuy
                    ? `Verkoop ${parseFloat(sellShares.toFixed(2))} stuks ${h.ticker} (€${sellAmountEur.toFixed(0)}) en koop circa ${parseFloat(buyShares.toFixed(2))} stuks ${targetBuy.ticker} (Score 5/5, ${targetBuy.discountPct.toFixed(0)}% korting).`
                    : `Beperk risico op positie onder de 200 SMA.`
            });
        });

        // Actie 4: Bijkopen / Uitbreiden van Top Kansen
        topBuyCandidates.slice(0, 4).forEach(c => {
            const idealHolding = idealPortfolio.find(i => i.ticker === c.ticker);
            const targetTotalValue = idealHolding ? idealHolding.targetValueEur : (totalPortfolioValue * 0.10);
            const currentOwnedValue = c.currentlyOwned ? (evaluatedHoldings.find(h => h.ticker === c.ticker)?.holdingValue || 0) : 0;
            const neededBuyAmountEur = Math.max(0, targetTotalValue - currentOwnedValue);
            const neededShares = c.currentPrice > 0 ? (neededBuyAmountEur / c.currentPrice) : 0;

            if (neededBuyAmountEur > 50) {
                exactActions.push({
                    type: 'BUY_TARGET',
                    badge: '🟢 Doel-Aankoop',
                    ticker: c.ticker,
                    name: c.name,
                    actionVerb: c.currentlyOwned ? 'Positie Bijkopen' : 'Nieuwe Positie Openen',
                    amountEur: parseFloat(neededBuyAmountEur.toFixed(2)),
                    shares: parseFloat(neededShares.toFixed(2)),
                    currentPrice: c.currentPrice,
                    currentWeightPct: parseFloat(c.currentWeightPct.toFixed(1)),
                    targetWeightPct: parseFloat((idealHolding?.targetWeightPct || 10).toFixed(1)),
                    timingTrigger: `MACD Instap: Koop zodra de MACD Histogram groen kleurt of bij markt-dip boven de 200 SMA.`,
                    rationale: `Score 5/5 met ${c.discountPct.toFixed(0)}% intrinsieke korting. Doelstreefbedrag: ${formatEur(targetTotalValue)} (${idealHolding?.targetWeightPct || 10}% van portefeuille conform Waardeverdeling).`
                });
            }
        });

        // =========================================================================
        // TIJDLIJN & HISTORIE VAN ACTIES VOOR LOSSE AANDELEN
        // Koppelt algoritmische koopsignalen strikt aan werkelijke aankopen:
        // 1. Slechts 1 aankoop per signaal (1-op-1 matching)
        // 2. Alleen gekoppeld als aankoop plaatsvond VÓÓR nieuwe kwartaalcijfers (report_date)
        //    en VÓÓR een volgend koopsignaal van hetzelfde aandeel.
        // 3. Toont exact prijsverschil in € en % (goedkoper/duurder dan signaal).
        // =========================================================================
        const allUserTx = userTxResult.recordset || [];
        const rawAlerts = alertsDbRes.recordset || [];
        const todayStr = toIsoDateOnly(new Date());
        const todayDate = toUtcMidnight(todayStr);

        const fundsByStock = new Map();
        for (const f of (fundamentalsResult?.recordset || [])) {
            if (!fundsByStock.has(f.stock_id)) fundsByStock.set(f.stock_id, []);
            fundsByStock.get(f.stock_id).push(f);
        }

        const alertsByStock = new Map();
        for (const a of rawAlerts) {
            const stockDetails = allStocks.find(s => s.aandeel_id === a.aandeel_id);
            if (stockDetails && (stockDetails.asset_type === 'ETF' || stockDetails.asset_type_id === 2)) {
                continue;
            }
            if (a.type_melding === 'Koopsignaal') {
                if (!alertsByStock.has(a.aandeel_id)) alertsByStock.set(a.aandeel_id, []);
                alertsByStock.get(a.aandeel_id).push(a);
            }
        }
        // Sorteer alerts per aandeel chronologisch oplopend voor vensterbepaling
        for (const [stockId, sAlerts] of alertsByStock.entries()) {
            sAlerts.sort((a, b) => new Date(a.date) - new Date(b.date));
        }

        const txsByStock = new Map();
        for (const t of allUserTx) {
            const stockDetails = allStocks.find(s => s.aandeel_id === t.aandeel_id);
            if (stockDetails && (stockDetails.asset_type === 'ETF' || stockDetails.asset_type_id === 2)) {
                continue;
            }
            if (!txsByStock.has(t.aandeel_id)) txsByStock.set(t.aandeel_id, []);
            txsByStock.get(t.aandeel_id).push(t);
        }
        for (const [stockId, sTxs] of txsByStock.entries()) {
            sTxs.sort((a, b) => new Date(a.purchase_time) - new Date(b.purchase_time));
        }

        const stockTimeline = [];
        const alertTimelineStatusMap = new Map();
        const usedTxIds = new Set();
        let totalMatched = 0;
        let totalExpired = 0;
        let totalOpen = 0;
        let totalUnderSupervision = 0;
        let cheaperCount = 0;
        let higherCount = 0;
        let totalDiffPctSum = 0;

        for (const [stockId, stockAlerts] of alertsByStock.entries()) {
            const stockDetails = allStocks.find(s => s.aandeel_id === stockId);
            // Skip ETFs from stock timeline (ETFs belong to the ETF DCA Strategy)
            if (stockDetails && (stockDetails.asset_type === 'ETF' || stockDetails.asset_type_id === 2)) continue;

            const stockFunds = fundsByStock.get(stockId) || [];
            const stockTxs = (txsByStock.get(stockId) || []).filter(t => t.transaction_type === 'BUY');

            for (let i = 0; i < stockAlerts.length; i++) {
                const alert = stockAlerts[i];
                const alertDateStr = toIsoDateOnly(alert.date);
                const alertDate = toUtcMidnight(alertDateStr);

                // 1. Bepaal datum van het eerstvolgende koopsignaal voor dit aandeel
                let nextAlertDate = null;
                let nextAlertDateStr = null;
                if (i + 1 < stockAlerts.length) {
                    nextAlertDateStr = toIsoDateOnly(stockAlerts[i + 1].date);
                    nextAlertDate = toUtcMidnight(nextAlertDateStr);
                }

                // 2. Bepaal datum van de eerstvolgende kwartaalcijfers (report_date) strictly after alertDate
                let nextReportDate = null;
                let nextReportDateStr = null;
                for (const f of stockFunds) {
                    const rDateStr = toIsoDateOnly(f.report_date);
                    const rDate = toUtcMidnight(rDateStr);
                    if (rDate && alertDate && rDate > alertDate) {
                        if (!nextReportDate || rDate < nextReportDate) {
                            nextReportDate = rDate;
                            nextReportDateStr = rDateStr;
                        }
                    }
                }

                // 3. Geldigheidsvenster: min(nextAlertDate, nextReportDate)
                let windowEndDate = null;
                let windowEndDateStr = null;
                let expireReason = null;
                let expireType = null; // 'NEW_SIGNAL' | 'NEW_QUARTER'

                if (nextAlertDate && nextReportDate) {
                    if (nextAlertDate <= nextReportDate) {
                        windowEndDate = nextAlertDate;
                        windowEndDateStr = nextAlertDateStr;
                        expireType = 'NEW_SIGNAL';
                        expireReason = `Nieuw koopsignaal op ${nextAlertDateStr}`;
                    } else {
                        windowEndDate = nextReportDate;
                        windowEndDateStr = nextReportDateStr;
                        expireType = 'NEW_QUARTER';
                        expireReason = `Nieuwe kwartaalcijfers gepubliceerd op ${nextReportDateStr}`;
                    }
                } else if (nextAlertDate) {
                    windowEndDate = nextAlertDate;
                    windowEndDateStr = nextAlertDateStr;
                    expireType = 'NEW_SIGNAL';
                    expireReason = `Nieuw koopsignaal op ${nextAlertDateStr}`;
                } else if (nextReportDate) {
                    windowEndDate = nextReportDate;
                    windowEndDateStr = nextReportDateStr;
                    expireType = 'NEW_QUARTER';
                    expireReason = `Nieuwe kwartaalcijfers gepubliceerd op ${nextReportDateStr}`;
                }

                // 4. Koppel de EERSTE ongebruikte aankoop binnen dit venster (max 1 aankoop per signaal!)
                let matchedTx = null;
                for (const tx of stockTxs) {
                    if (usedTxIds.has(tx.id)) continue;
                    const txDate = toUtcMidnight(tx.purchase_time);
                    if (txDate && alertDate && txDate >= alertDate) {
                        if (!windowEndDate || txDate < windowEndDate) {
                            matchedTx = tx;
                            usedTxIds.add(tx.id);
                            break; // Slechts 1 aankoop per signaal
                        }
                    }
                }

                const alertPriceConverted = toDisplayCurrency(alert.prijs_op_moment || 0, alert.ticker_symbol, stockDetails?.asset_type);

                // Controleer of aandeel overgewaardeerd is of een dalende waardeverdeling heeft, of score < 5
                const intrinsicValRaw = stockDetails?.intrinsieke_waarde;
                const intrinsicValConverted = intrinsicValRaw ? toDisplayCurrency(intrinsicValRaw, alert.ticker_symbol, stockDetails?.asset_type) : null;
                const priceToIntrinsic = (intrinsicValConverted && intrinsicValConverted > 0 && alertPriceConverted > 0)
                    ? (alertPriceConverted / intrinsicValConverted)
                    : null;
                const isOvervalued = priceToIntrinsic !== null && priceToIntrinsic > maxPriceToIntrinsic;
                const isAboveOneAndMacdAboveZero = priceToIntrinsic !== null && priceToIntrinsic > 1.0 && priceToIntrinsic <= maxPriceToIntrinsic && Number(alert.signal_line_value || 0) >= 0;
                const isWvDown = stockDetails && stockDetails.prev_waarde_verdeling !== null && stockDetails.waarde_verdeling < stockDetails.prev_waarde_verdeling;
                const stockScore = stockDetails?.selectiecriteria;
                const isScoreLow = stockScore === null || stockScore === undefined || stockScore < 5;
                const isCautionStock = isOvervalued || isAboveOneAndMacdAboveZero || isWvDown || isScoreLow;
                const cautionReason = isScoreLow 
                    ? `Aandeel heeft selectiecriteria Score ${stockScore ?? 'onbekend'}/5 (< 5/5). Conform de backtest-strategie wordt dit aandeel NIET gekocht.`
                    : isOvervalued 
                    ? `Koers noteert ${priceToIntrinsic?.toFixed(2)}x intrinsieke waarde (> ${maxPriceToIntrinsic}x). Conform de backtest-strategie wordt dit aandeel NIET gekocht.`
                    : isAboveOneAndMacdAboveZero
                    ? `Koers noteert ${priceToIntrinsic?.toFixed(2)}x (> 1.00x intrinsieke waarde) terwijl MACD boven de 0-lijn kruiste (Signaal: ${Number(alert.signal_line_value || 0).toFixed(2)} ≥ 0). Tussen 1.00x en ${maxPriceToIntrinsic}x koopt de strategie enkel bij een MACD-kruising ONDER de 0-lijn.`
                    : `Waardeverdeling is recent gedaald van ${stockDetails?.prev_waarde_verdeling?.toFixed(1)}% naar ${(stockDetails?.waarde_verdeling || 0).toFixed(1)}%. Conform de backtest-strategie wordt dit aandeel NIET gekocht.`;

                if (matchedTx) {
                    totalMatched++;
                    const txPriceConverted = toDisplayCurrency(matchedTx.price || 0, alert.ticker_symbol, stockDetails?.asset_type);
                    const priceDiff = txPriceConverted - alertPriceConverted;
                    const priceDiffPct = alertPriceConverted > 0 ? (priceDiff / alertPriceConverted) * 100 : 0;
                    const isCheaper = txPriceConverted <= alertPriceConverted;
                    if (isCheaper) cheaperCount++; else higherCount++;
                    totalDiffPctSum += priceDiffPct;

                    const txDateStr = toIsoDateOnly(matchedTx.purchase_time);
                    const txDate = toUtcMidnight(txDateStr);
                    const daysBetween = Math.round((txDate.getTime() - alertDate.getTime()) / (1000 * 60 * 60 * 24));

                    let comparisonBadge = '';
                    let comparisonDetail = '';
                    if (Math.abs(priceDiff) < 0.01) {
                        comparisonBadge = '🎯 Exact op Signaal';
                        comparisonDetail = 'Aangekocht exact aan de signaalprijs';
                    } else if (isCheaper) {
                        comparisonBadge = `🟢 €${Math.abs(priceDiff).toFixed(2)} (${Math.abs(priceDiffPct).toFixed(1)}%) Voordeliger`;
                        comparisonDetail = `€${Math.abs(priceDiff).toFixed(2)} per aandeel onder de signaalprijs gekocht`;
                    } else {
                        comparisonBadge = `🟠 €${priceDiff.toFixed(2)} (+${priceDiffPct.toFixed(1)}%) Boven Signaal`;
                        comparisonDetail = `€${priceDiff.toFixed(2)} per aandeel boven de signaalprijs gekocht`;
                    }

                    alertTimelineStatusMap.set(alert.alert_id, {
                        status: 'EXECUTED',
                        matchedTx,
                        alertDateStr,
                        windowEndDateStr,
                        expireReason
                    });

                    stockTimeline.push({
                        id: `matched_${alert.alert_id}_${matchedTx.id}`,
                        date: alertDateStr,
                        executionDate: txDateStr,
                        timestamp: alertDate.getTime(),
                        executionTimestamp: txDate.getTime(),
                        source: 'ALGO_AND_ACTUAL',
                        type: 'BUY_SIGNAL_EXECUTED',
                        status: 'EXECUTED',
                        statusBadge: '🟢 Uitgevoerd (Aankoop Gekoppeld)',
                        comparisonBadge,
                        comparisonDetail,
                        ticker: alert.ticker_symbol,
                        name: alert.name,
                        stockId: alert.aandeel_id,
                        signalPrice: parseFloat(alertPriceConverted.toFixed(2)),
                        actualPrice: parseFloat(txPriceConverted.toFixed(2)),
                        priceDiff: parseFloat(priceDiff.toFixed(2)),
                        priceDiffPct: parseFloat(priceDiffPct.toFixed(2)),
                        isCheaper,
                        shares: matchedTx.quantity,
                        totalAmount: parseFloat((matchedTx.quantity * txPriceConverted).toFixed(2)),
                        daysBetweenSignalAndBuy: daysBetween,
                        windowEndDate: windowEndDateStr,
                        expireReason: expireReason || 'Geldig tot kwartaaleinde',
                        txId: matchedTx.id,
                        alertId: alert.alert_id,
                        score: stockDetails?.selectiecriteria ?? 5,
                        waardeVerdeling: stockDetails?.waarde_verdeling || 0,
                        isCautionStock,
                        cautionNotice: isOvervalued 
                            ? `Aangekocht (let op: noteerde ${priceToIntrinsic?.toFixed(2)}x intrinsiek)` 
                            : (isWvDown ? 'Aangekocht (let op: waardeverdeling was recent gedaald)' : null)
                    });
                } else {
                    const isExpired = windowEndDate && windowEndDate <= todayDate;
                    if (isExpired) {
                        totalExpired++;
                        alertTimelineStatusMap.set(alert.alert_id, {
                            status: 'EXPIRED',
                            alertDateStr,
                            windowEndDateStr,
                            expireReason,
                            expireType
                        });

                        stockTimeline.push({
                            id: `expired_${alert.alert_id}`,
                            date: alertDateStr,
                            timestamp: alertDate.getTime(),
                            source: 'ALGORITHM',
                            type: 'BUY_SIGNAL_EXPIRED',
                            status: 'EXPIRED',
                            statusBadge: '⚪ Verlopen (Niet Aangekocht)',
                            ticker: alert.ticker_symbol,
                            name: alert.name,
                            stockId: alert.aandeel_id,
                            signalPrice: parseFloat(alertPriceConverted.toFixed(2)),
                            windowEndDate: windowEndDateStr,
                            expireReason: expireReason || 'Verlopen',
                            expireType,
                            alertId: alert.alert_id,
                            score: stockDetails?.selectiecriteria ?? 5,
                            waardeVerdeling: stockDetails?.waarde_verdeling || 0,
                            isCautionStock
                        });
                    } else if (isCautionStock) {
                        // ONDER TOEZICHT: Overgewaardeerd of dalende waardeverdeling of Score < 5 -> GEEN KOOPKANS CONFORM BACKTEST!
                        totalUnderSupervision++;
                        alertTimelineStatusMap.set(alert.alert_id, {
                            status: 'UNDER_SUPERVISION',
                            alertDateStr,
                            windowEndDateStr,
                            expireReason,
                            isOvervalued,
                            isWvDown,
                            isScoreLow,
                            cautionReason
                        });

                        stockTimeline.push({
                            id: `caution_${alert.alert_id}`,
                            date: alertDateStr,
                            timestamp: alertDate.getTime(),
                            source: 'ALGORITHM',
                            type: 'BUY_SIGNAL_SUPERVISION',
                            status: 'UNDER_SUPERVISION',
                            statusBadge: isScoreLow 
                                ? `⚠️ Onder Toezicht (Score ${stockScore ?? 'onbekend'}/5)`
                                : (isOvervalued ? '⚠️ Onder Toezicht (Overgewaardeerd)' : '⚠️ Onder Toezicht (Dalende WV)'),
                            ticker: alert.ticker_symbol,
                            name: alert.name,
                            stockId: alert.aandeel_id,
                            signalPrice: parseFloat(alertPriceConverted.toFixed(2)),
                            windowEndDate: windowEndDateStr,
                            expireReason: expireReason || 'Onder toezicht / Geen aankoop in strategie',
                            alertId: alert.alert_id,
                            score: stockDetails?.selectiecriteria ?? 5,
                            waardeVerdeling: stockDetails?.waarde_verdeling || 0,
                            isCautionStock: true,
                            isActionableBuy: false,
                            cautionReason
                        });
                    } else {
                        // ÉCHTE, VALIDE KOOPKANS CONFORM DE STRATEGIE
                        totalOpen++;
                        alertTimelineStatusMap.set(alert.alert_id, {
                            status: 'OPEN_OPPORTUNITY',
                            alertDateStr,
                            windowEndDateStr,
                            expireReason
                        });

                        const idealItem = idealPortfolio.find(i => i.ticker === alert.ticker_symbol);
                        let actionAmountEur = 0;
                        let actionShares = 0;
                        let isTargetReached = false;
                        let fundingSource = null;
                        let sharesOwned = 0;
                        let currentOwnedEur = 0;

                        if (idealItem) {
                            const targetEur = idealItem.targetValueEur;
                            for (const tx of allUserTx) {
                                if (tx.aandeel_id === alert.aandeel_id) {
                                    if (tx.transaction_type === 'BUY') sharesOwned += Number(tx.quantity) || 0;
                                    else if (tx.transaction_type === 'SELL') sharesOwned -= Number(tx.quantity) || 0;
                                }
                            }
                            if (sharesOwned < 0.0001) sharesOwned = 0;
                            currentOwnedEur = sharesOwned * alertPriceConverted;

                            const baseNeededEur = Math.max(0, targetEur - currentOwnedEur);
                            // 100% IDENTIEK AAN BACKTEST: Aanvullen tot het ideale doelbedrag (op Aandelen + Vrije Cash)
                            actionAmountEur = baseNeededEur;

                            if (actionAmountEur < minOrderSkipThreshold) {
                                actionAmountEur = 0;
                                actionShares = 0;
                                isTargetReached = true;
                                fundingSource = {
                                    status: 'TARGET_REACHED',
                                    badge: '🎯 Streefdoel Reeds Bereikt (Geen Extra Aankoop Nodig)',
                                    message: `Je bezit momenteel al €${currentOwnedEur.toFixed(2)} (${sharesOwned.toFixed(2)} stuks) aan ${alert.ticker_symbol}. Het gewenste streefdoel is €${targetEur.toFixed(2)}. Het berekende aankoopbedrag is kleiner dan de minimum orderdrempel van €${minOrderSkipThreshold.toFixed(0)}.`
                                };
                            } else {
                                if (actionAmountEur < minOrderAmount) {
                                    actionAmountEur = minOrderAmount;
                                }
                                if (allowFractionalShares) {
                                    actionShares = alertPriceConverted > 0 ? (Math.round((actionAmountEur / alertPriceConverted) * 10) / 10) : 0;
                                } else {
                                    actionShares = alertPriceConverted > 0 ? Math.floor(actionAmountEur / alertPriceConverted) : 0;
                                }
                                actionAmountEur = actionShares * alertPriceConverted;

                                if (actionShares <= 0 || actionAmountEur < minOrderSkipThreshold) {
                                    actionAmountEur = 0;
                                    actionShares = 0;
                                    isTargetReached = true;
                                    fundingSource = {
                                        status: 'TARGET_REACHED',
                                        badge: '🎯 Streefdoel Reeds Bereikt (Geen Extra Aankoop Nodig)',
                                        message: `Je bezit momenteel al €${currentOwnedEur.toFixed(2)} (${sharesOwned.toFixed(2)} stuks) aan ${alert.ticker_symbol}. Het gewenste streefdoel is €${targetEur.toFixed(2)}.`
                                    };
                                } else if (stocksAvailableCash >= actionAmountEur) {
                                    fundingSource = {
                                        status: 'DIRECT_CASH',
                                        badge: '🟢 Vrije Cash Beschikbaar',
                                        message: `Voldoende vrije cash (€${stocksAvailableCash.toFixed(2)} beschikbaar na ETF reservering) om direct uit te voeren.`
                                    };
                                } else {
                                    fundingSource = {
                                        status: 'ROTATION_REQUIRED',
                                        badge: '🔄 Rotatie / Verkoop Vereist',
                                        message: `Onvoldoende vrije cash (€${stocksAvailableCash.toFixed(2)} beschikbaar voor order van €${actionAmountEur.toFixed(2)}).`
                                    };
                                }
                            }
                        }

                        stockTimeline.push({
                            id: `open_${alert.alert_id}`,
                            date: alertDateStr,
                            timestamp: alertDate.getTime(),
                            source: 'ALGORITHM',
                            type: 'BUY_SIGNAL_OPEN',
                            status: 'OPEN_OPPORTUNITY',
                            statusBadge: isTargetReached ? '🎯 Koopkans (Streefdoel Reeds Bereikt)' : '🟢 Openstaande Koopkans',
                            ticker: alert.ticker_symbol,
                            name: alert.name,
                            stockId: alert.aandeel_id,
                            signalPrice: parseFloat(alertPriceConverted.toFixed(2)),
                            windowEndDate: windowEndDateStr,
                            expireReason: expireReason || 'Actief / Nog geen nieuwe cijfers of signaal',
                            alertId: alert.alert_id,
                            score: stockDetails?.selectiecriteria ?? 5,
                            waardeVerdeling: stockDetails?.waarde_verdeling || 0,
                            isCautionStock: false,
                            isActionableBuy: !isTargetReached && actionShares > 0,
                            shares: parseFloat(actionShares.toFixed(2)),
                            actionShares: parseFloat(actionShares.toFixed(2)),
                            totalAmount: parseFloat(actionAmountEur.toFixed(2)),
                            amountEur: parseFloat(actionAmountEur.toFixed(2)),
                            targetShares: idealItem ? idealItem.targetShares : null,
                            targetValueEur: idealItem ? idealItem.targetValueEur : null,
                            targetWeightPct: idealItem ? idealItem.targetWeightPct : null,
                            currentOwnedShares: parseFloat(sharesOwned.toFixed(2)),
                            currentOwnedEur: parseFloat(currentOwnedEur.toFixed(2)),
                            isTargetReached: isTargetReached,
                            fundingSource: fundingSource
                        });
                    }
                }
            }
        }

        // 5. Verplichte Verkooporders koppelen aan eventuele werkelijke verkooptransacties
        mandatorySellHoldings.forEach(h => {
            const isFullSell = h.actionType === 'MANDATORY_SELL_SCORE';
            const rawSellRatio = isFullSell ? 1.0 : Math.max(0.01, Math.min(1.0, h.wvDropFraction || 0.1));
            const rawSellAmountEur = h.holdingValue * rawSellRatio;
            const rawSellShares = h.quantity * rawSellRatio;
            const effectiveSellDateStr = toIsoDateOnly(h.reportDate || h.periodEndDate || todayStr);
            const effectiveSellDate = toUtcMidnight(effectiveSellDateStr);

            let sellAmountEur = rawSellAmountEur;
            let sellShares = rawSellShares;
            let isRoundedToThreshold = false;
            if (!isFullSell) {
                if (rawSellAmountEur < minOrderSkipThreshold) {
                    return;
                } else if (rawSellAmountEur < minOrderAmount) {
                    sellAmountEur = Math.min(h.holdingValue, minOrderAmount);
                    isRoundedToThreshold = true;
                }
            }

            if (isFullSell) {
                sellShares = h.quantity;
            } else if (allowFractionalShares) {
                sellShares = Math.min(h.quantity, Math.round((sellAmountEur / h.currentPrice) * 10) / 10);
            } else {
                sellShares = Math.min(h.quantity, Math.ceil(sellAmountEur / h.currentPrice));
            }
            sellAmountEur = sellShares * h.currentPrice;

            if (sellShares <= 0) return;

            // Zoek een werkelijke SELL transactie voor dit aandeel op of na de rapportagedatum
            const stockTxs = txsByStock.get(h.stockId) || [];
            let matchedSellTx = null;
            for (const tx of stockTxs) {
                if (tx.transaction_type === 'SELL' && !usedTxIds.has(tx.id)) {
                    const txDate = toUtcMidnight(tx.purchase_time);
                    if (txDate && effectiveSellDate && txDate >= effectiveSellDate) {
                        matchedSellTx = tx;
                        usedTxIds.add(tx.id);
                        break;
                    }
                }
            }

            if (matchedSellTx) {
                const sellTxPrice = toDisplayCurrency(matchedSellTx.price, h.ticker, h.assetType);
                stockTimeline.push({
                    id: `matched_sell_${h.stockId}_${matchedSellTx.id}`,
                    date: effectiveSellDateStr,
                    executionDate: toIsoDateOnly(matchedSellTx.purchase_time),
                    timestamp: effectiveSellDate.getTime(),
                    source: 'ALGO_AND_ACTUAL',
                    type: 'MANDATORY_SELL_EXECUTED',
                    status: 'EXECUTED_SELL',
                    statusBadge: '🔴 Verkoop Order Uitgevoerd',
                    ticker: h.ticker,
                    name: h.name,
                    stockId: h.stockId,
                    shares: matchedSellTx.quantity,
                    actualPrice: parseFloat(sellTxPrice.toFixed(2)),
                    totalAmount: parseFloat((matchedSellTx.quantity * sellTxPrice).toFixed(2)),
                    note: isFullSell ? 'Positie gesloten conform Score < 5' : `Deelverkoop uitgevoerd (-${h.wvDropPct.toFixed(1)}%)`,
                    reportDate: h.reportDate,
                    txId: matchedSellTx.id
                });
            } else {
                stockTimeline.push({
                    id: `open_sell_${h.stockId}`,
                    date: effectiveSellDateStr,
                    timestamp: effectiveSellDate.getTime(),
                    source: 'ALGORITHM',
                    type: 'MANDATORY_SELL_SIGNAL',
                    status: 'OPEN_SELL_ORDER',
                    statusBadge: isFullSell 
                        ? '🔴 Verplicht Verkoopsignaal (Score < 5)' 
                        : (isRoundedToThreshold ? `🔴 Deel-Verkoopsignaal (Afgerond naar €${minOrderAmount.toFixed(0)})` : `🔴 Deel-Verkoopsignaal (-${h.wvDropPct.toFixed(1)}%)`),
                    ticker: h.ticker,
                    name: h.name,
                    stockId: h.stockId,
                    shares: parseFloat(sellShares.toFixed(2)),
                    currentPrice: parseFloat(h.currentPrice.toFixed(2)),
                    totalAmount: parseFloat(sellAmountEur.toFixed(2)),
                    rawAmount: parseFloat(rawSellAmountEur.toFixed(2)),
                    isRoundedToThreshold,
                    note: isFullSell 
                        ? `Score gezakt naar ${h.score}/5. Verkooporder openstaand vanaf rapportagedatum ${effectiveSellDateStr}` 
                        : (isRoundedToThreshold
                            ? `Waardeverdeling gedaald van ${h.prevWaardeVerdeling?.toFixed(2)}% naar ${h.waardeVerdeling?.toFixed(2)}% (${(h.waardeVerdeling - h.prevWaardeVerdeling)?.toFixed(2)}% verschil, -${h.wvDropPct.toFixed(1)}%). Oorspronkelijk voorstel € ${rawSellAmountEur.toFixed(2)}, afgerond naar € ${minOrderAmount.toFixed(0)}.`
                            : `Waardeverdeling gedaald van ${h.prevWaardeVerdeling?.toFixed(2)}% naar ${h.waardeVerdeling?.toFixed(2)}% (${(h.waardeVerdeling - h.prevWaardeVerdeling)?.toFixed(2)}% verschil, -${h.wvDropPct.toFixed(1)}%).`),
                    reportDate: h.reportDate
                });
            }
        });

        // 5b. Overgeslagen deelverkopen (< minOrderSkipThreshold) toevoegen aan de tijdlijn met duidelijke uitleg
        const smallSellHoldings = evaluatedHoldings.filter(h => h.actionType === 'MANDATORY_PARTIAL_SELL_WV_TOO_SMALL');
        smallSellHoldings.forEach(h => {
            const rawSellRatio = Math.max(0.01, Math.min(1.0, h.wvDropFraction || 0.1));
            const rawSellAmountEur = h.holdingValue * rawSellRatio;
            const rawSellShares = allowFractionalShares ? Math.round(h.quantity * rawSellRatio * 10) / 10 : Math.floor(h.quantity * rawSellRatio);
            const effectiveSellDateStr = toIsoDateOnly(h.reportDate || h.periodEndDate || todayStr);
            const effectiveSellDate = toUtcMidnight(effectiveSellDateStr);

            stockTimeline.push({
                id: `small_sell_${h.stockId}`,
                date: effectiveSellDateStr,
                timestamp: effectiveSellDate.getTime(),
                source: 'ALGORITHM',
                type: 'MANDATORY_SELL_SIGNAL_SKIPPED',
                status: 'SKIPPED_SMALL_SELL',
                statusBadge: `🟡 Deelverkoop Te Klein (< €${minOrderSkipThreshold.toFixed(0)}: Niet Verkopen)`,
                ticker: h.ticker,
                name: h.name,
                stockId: h.stockId,
                shares: parseFloat(rawSellShares.toFixed(2)),
                currentPrice: parseFloat(h.currentPrice.toFixed(2)),
                totalAmount: parseFloat(rawSellAmountEur.toFixed(2)),
                rawAmount: parseFloat(rawSellAmountEur.toFixed(2)),
                isSkippedSmallSell: true,
                skipReason: `Voorstel van ${parseFloat(rawSellShares.toFixed(2))} stuks (€ ${rawSellAmountEur.toFixed(2)}) is lager dan de minimum drempel van € ${minOrderSkipThreshold.toFixed(0)}. Niet verkopen wegens transactiekosten.`,
                note: `Waardeverdeling gedaald van ${h.prevWaardeVerdeling?.toFixed(2)}% naar ${h.waardeVerdeling?.toFixed(2)}% (${(h.waardeVerdeling - h.prevWaardeVerdeling)?.toFixed(2)}% verschil, -${h.wvDropPct.toFixed(1)}%), maar bedrag is slechts € ${rawSellAmountEur.toFixed(2)} (< € ${minOrderSkipThreshold.toFixed(0)}). Geen verkooporder ingelegd.`,
                reportDate: h.reportDate
            });
        });

        // 6. Sorteer de samengestelde tijdlijn chronologisch nieuwste eerst
        // (Handmatige niet-gekoppelde transacties worden niet getoond op de tijdlijn conform wens: focus puur op acties en gekoppelde transacties)
        stockTimeline.sort((a, b) => b.timestamp - a.timestamp);

        const totalActionRequired = stockTimeline.filter(item => 
            item.status === 'OPEN_SELL_ORDER' || 
            (item.status === 'OPEN_OPPORTUNITY' && !item.isCautionStock && !item.isTargetReached && (Number(item.shares) > 0 || Number(item.actionShares) > 0))
        ).length;

        const timelineSummary = {
            totalEvents: stockTimeline.length,
            totalActionRequired,
            totalMatchedBuys: totalMatched,
            cheaperCount,
            higherCount,
            avgPriceDiffPct: totalMatched > 0 ? parseFloat((totalDiffPctSum / totalMatched).toFixed(2)) : 0,
            totalOpenSignals: totalOpen,
            totalUnderSupervision: totalUnderSupervision,
            totalExpiredSignals: totalExpired,
            totalSellOrders: stockTimeline.filter(s => s.status === 'OPEN_SELL_ORDER' || s.status === 'EXECUTED_SELL').length
        };

        // =========================================================================
        // DATA-GEDREVEN MELDINGEN FEED (BESLISSINGEN OP DATUM)
        // Gesynchroniseerd met de tijdlijn:
        // - Kolom 1 (Valide Koop): Uitsluitend de actieve openstaande koopkansen (status === 'OPEN_OPPORTUNITY')
        // - Kolom 2 (Onder Toezicht): Uitsluitend de aandelen onder toezicht (status === 'UNDER_SUPERVISION')
        // - Kolom 3 (Verplichte Verkoop): Verplichte verkooporders
        // =========================================================================
        const dataDrivenAlerts = [];
        const seenBuyTickers = new Set();
        
        // 1. KOOPSIGNALEN: MACD Koopsignalen voor Super-Kwaliteit aandelen (Score 5/5)
        rawAlerts
            .filter(a => a.type_melding === 'Koopsignaal')
            .forEach(rawAlert => {
                const ticker = rawAlert.ticker_symbol;
                const alertDateStr = toIsoDateOnly(rawAlert.date);
                const stockDetails = allStocks.find(s => s.ticker === ticker);
                const alertPriceRaw = rawAlert.prijs_op_moment || 0;
                const alertPrice = toDisplayCurrency(alertPriceRaw, ticker, stockDetails?.asset_type);
                
                const idealItem = idealPortfolio.find(i => i.ticker === ticker);
                if (!idealItem || idealItem.score !== 5) return;

                const timelineInfo = alertTimelineStatusMap.get(rawAlert.alert_id);
                const timelineStatus = timelineInfo ? timelineInfo.status : 'OPEN_OPPORTUNITY';

                // Alleen actieve signalen (Valide Koop en Onder Toezicht) horen thuis in de actieve dataDrivenAlerts feed!
                // Reeds uitgevoerde aankopen en verlopen alerts horen uitsluitend in de Tijdlijn & Historie.
                if (timelineStatus === 'EXPIRED' || timelineStatus === 'EXECUTED') {
                    return;
                }

                const isLatestAlertForStock = !seenBuyTickers.has(ticker);
                seenBuyTickers.add(ticker);

                const currentStockPrice = stockDetails?.current_price 
                    ? toDisplayCurrency(stockDetails.current_price, ticker, stockDetails?.asset_type) 
                    : alertPrice;
                const currentStockPriceDate = stockDetails?.last_price_date 
                    ? toIsoDateOnly(stockDetails.last_price_date)
                    : null;

                const priceDiffSinceAlertEur = currentStockPrice - alertPrice;
                const priceDiffSinceAlertPct = alertPrice > 0 ? ((currentStockPrice - alertPrice) / alertPrice) * 100 : 0;
                const isCheaperNow = currentStockPrice < alertPrice;

                const alertDateEndUtc = toUtcMidnight(rawAlert.date);
                if (alertDateEndUtc) alertDateEndUtc.setUTCHours(23, 59, 59, 999);

                let sharesOwnedAtAlertDate = 0;
                for (const tx of allUserTx) {
                    if (tx.aandeel_id === rawAlert.aandeel_id) {
                        const txDate = toUtcMidnight(tx.purchase_time);
                        if (txDate && alertDateEndUtc && txDate <= alertDateEndUtc) {
                            if (tx.transaction_type === 'BUY') {
                                sharesOwnedAtAlertDate += Number(tx.quantity) || 0;
                            } else if (tx.transaction_type === 'SELL') {
                                sharesOwnedAtAlertDate -= Number(tx.quantity) || 0;
                            }
                        }
                    }
                }
                if (sharesOwnedAtAlertDate < 0.0001) sharesOwnedAtAlertDate = 0;
                const currentOwnedEurAtAlertDate = sharesOwnedAtAlertDate * alertPrice;

                const intrinsicVal = idealItem.intrinsicValue;
                const priceToIntrinsic = (intrinsicVal && intrinsicVal > 0 && alertPrice > 0)
                    ? (alertPrice / intrinsicVal)
                    : idealItem.priceToIntrinsicRatio;

                const isOvervalued = priceToIntrinsic !== null && priceToIntrinsic > maxPriceToIntrinsic;
                const isAboveOneAndMacdAboveZero = priceToIntrinsic !== null && priceToIntrinsic > 1.0 && priceToIntrinsic <= maxPriceToIntrinsic && Number(rawAlert.signal_line_value || 0) >= 0;
                const isWvDown = stockDetails && stockDetails.prev_waarde_verdeling !== null && stockDetails.waarde_verdeling < stockDetails.prev_waarde_verdeling;
                const wvDiff = stockDetails?.prev_waarde_verdeling !== null ? parseFloat(((stockDetails?.waarde_verdeling || 0) - stockDetails.prev_waarde_verdeling).toFixed(2)) : 0;
                const wvDiffPct = (stockDetails?.prev_waarde_verdeling !== null && stockDetails.prev_waarde_verdeling > 0) ? parseFloat(((((stockDetails?.waarde_verdeling || 0) - stockDetails.prev_waarde_verdeling) / stockDetails.prev_waarde_verdeling) * 100).toFixed(1)) : 0;

                const isUnderSupervision = timelineStatus === 'UNDER_SUPERVISION' || isOvervalued || isAboveOneAndMacdAboveZero || isWvDown;
                const isActionableBuy = timelineStatus === 'OPEN_OPPORTUNITY' && !isUnderSupervision;
                const isCautionBuy = isUnderSupervision;

                const sma200Raw = calculateSma200(rawAlert.aandeel_id);
                const sma200 = sma200Raw !== null ? toDisplayCurrency(sma200Raw, ticker, stockDetails?.asset_type) : null;
                const isBelowSma = sma200 !== null && alertPrice < sma200;

                let alertBadge = '🟢 Koopsignaal (Actieve Koopkans)';
                let alertSeverity = 'success';
                let alertWarning = null;
                let actionAmountEur = 0;
                let actionShares = 0;
                let fundingSource = null;
                let linkedSales = [];

                if (isOvervalued) {
                    alertBadge = `⚠️ Onder Toezicht (Overgewaardeerd ${priceToIntrinsic.toFixed(1)}x: Geen Aankoop)`;
                    alertSeverity = 'warning';
                    alertWarning = `Aandeel noteert boven intrinsieke waarde (${priceToIntrinsic.toFixed(2)}x > ${maxPriceToIntrinsic}x). Conform de backtest-strategie wordt dit aandeel NIET gekocht.`;
                    fundingSource = {
                        status: 'NO_BUY_CRITERIA',
                        badge: '🛑 Geen Koopkans (Conform Backtest)',
                        message: `Koers noteert ${priceToIntrinsic.toFixed(2)}x intrinsieke waarde (boven max ${maxPriceToIntrinsic}x). Conform de backtest-strategie wordt hier géén positie geopend.`
                    };
                } else if (isAboveOneAndMacdAboveZero) {
                    alertBadge = `⚠️ Onder Toezicht (Premie ${priceToIntrinsic.toFixed(2)}x & MACD ≥ 0: Geen Aankoop)`;
                    alertSeverity = 'warning';
                    alertWarning = `Aandeel noteert ${priceToIntrinsic.toFixed(2)}x (> 1.00x intrinsieke waarde) terwijl de MACD-kruising boven de 0-lijn plaatsvond (Signaal: ${Number(rawAlert.signal_line_value || 0).toFixed(2)}). Tussen 1.00x en ${maxPriceToIntrinsic}x koopt de strategie enkel bij een MACD-kruising ONDER de 0-lijn.`;
                    fundingSource = {
                        status: 'NO_BUY_CRITERIA',
                        badge: '🛑 Geen Koopkans (Wacht op MACD < 0 bij > 1.0x)',
                        message: `Koers noteert ${priceToIntrinsic.toFixed(2)}x (> 1.00x intrinsiek) en MACD kruiste boven de 0-lijn. Conform de hybride 1.0x/${maxPriceToIntrinsic}x strategie wordt hier géén positie geopend.`
                    };
                } else if (isWvDown) {
                    alertBadge = '⚠️ Onder Toezicht (Dalende Waardeverdeling: Geen Aankoop)';
                    alertSeverity = 'warning';
                    alertWarning = `Waardeverdeling is recent gedaald van ${stockDetails.prev_waarde_verdeling.toFixed(1)}% naar ${(stockDetails.waarde_verdeling || 0).toFixed(1)}% (${wvDiffPct.toFixed(1)}%). Conform de backtest-strategie wordt dit aandeel NIET gekocht.`;
                    fundingSource = {
                        status: 'NO_BUY_CRITERIA',
                        badge: '🛑 Geen Koopkans (Conform Backtest)',
                        message: `Waardeverdeling is recent gedaald van ${stockDetails.prev_waarde_verdeling.toFixed(1)}% naar ${(stockDetails.waarde_verdeling || 0).toFixed(1)}%. Conform de backtest-strategie wordt hier géén positie geopend.`
                    };
                } else {
                    if (isBelowSma) {
                        alertBadge = '🟢 Koopsignaal (Dip-Herstel onder 200 SMA)';
                    }
                    alertSeverity = 'success';

                    const targetEur = idealItem.targetValueEur;
                    const baseNeededEur = Math.max(0, targetEur - currentOwnedEurAtAlertDate);
                    // 100% IDENTIEK AAN BACKTEST: Aanvullen tot het ideale doelbedrag (op Aandelen + Vrije Cash)
                    actionAmountEur = baseNeededEur;

                    if (actionAmountEur < minOrderSkipThreshold) {
                        actionAmountEur = 0;
                        actionShares = 0;
                        fundingSource = {
                            status: 'TARGET_REACHED',
                            badge: '🎯 Streefdoel Reeds Bereikt (Geen Extra Aankoop Nodig)',
                            message: `Je bezit momenteel al €${currentOwnedEurAtAlertDate.toFixed(2)} (${sharesOwnedAtAlertDate.toFixed(2)} stuks) aan ${ticker}. Het gewenste streefdoel is €${targetEur.toFixed(2)}. Het berekende aankoopbedrag is kleiner dan de minimum orderdrempel van €${minOrderSkipThreshold.toFixed(0)}.`
                        };
                    } else {
                        if (actionAmountEur < minOrderAmount) {
                            actionAmountEur = minOrderAmount;
                        }
                        if (allowFractionalShares) {
                            actionShares = alertPrice > 0 ? (Math.round((actionAmountEur / alertPrice) * 10) / 10) : 0;
                        } else {
                            actionShares = alertPrice > 0 ? Math.floor(actionAmountEur / alertPrice) : 0;
                        }
                        actionAmountEur = actionShares * alertPrice;

                        if (actionShares <= 0 || actionAmountEur < minOrderSkipThreshold) {
                            actionAmountEur = 0;
                            actionShares = 0;
                            fundingSource = {
                                status: 'TARGET_REACHED',
                                badge: '🎯 Streefdoel Reeds Bereikt (Geen Extra Aankoop Nodig)',
                                message: `Je bezit momenteel al €${currentOwnedEurAtAlertDate.toFixed(2)} (${sharesOwnedAtAlertDate.toFixed(2)} stuks) aan ${ticker}. Het gewenste streefdoel is €${targetEur.toFixed(2)}.`
                            };
                        } else if (stocksAvailableCash >= actionAmountEur) {
                            // Financieringscheck gekoppeld aan stocksAvailableCash (na aftrek ETF reservering!)
                            fundingSource = {
                                status: 'DIRECT_CASH',
                                badge: '🟢 Vrije Cash Beschikbaar (Na ETF-Reservering)',
                                message: `Voldoende vrije cash (€${stocksAvailableCash.toFixed(2)} beschikbaar na €${etfReservedCash.toFixed(2)} ETF reservering) om direct uit te voeren.`
                            };
                        } else {
                            const shortfallEur = actionAmountEur - stocksAvailableCash;
                            let coveredEur = 0;
                            const buyCandidateWv = idealItem.waardeVerdeling || 0;

                            // 100% IDENTIEK AAN BACKTEST SNOEI-LOGICA:
                            // Snoei UITSLUITEND in de SLECHTSTE aandelen (Score < 5, dalende WV, of lagere WV dan de nieuwe koopkans).
                            // Goede aandelen met Score 5, stabiele/stijgende WV én hogere/gelijke WV worden NOOIT gesnoeid!
                            const potentialSellCandidates = evaluatedHoldings
                                .filter(h =>
                                    h.ticker !== ticker &&
                                    h.assetType !== 'ETF' &&
                                    (h.score < 5 || h.isWvDropping || (h.waardeVerdeling || 0) < buyCandidateWv)
                                )
                                .sort((a, b) => {
                                    if (a.score !== b.score) return a.score - b.score;
                                    if (Boolean(a.isWvDropping) !== Boolean(b.isWvDropping)) return a.isWvDropping ? -1 : 1;
                                    if (Math.abs((a.waardeVerdeling || 0) - (b.waardeVerdeling || 0)) > 0.01) {
                                        return (a.waardeVerdeling || 0) - (b.waardeVerdeling || 0);
                                    }
                                    return (b.priceToIntrinsicRatio || 0) - (a.priceToIntrinsicRatio || 0);
                                });

                            for (const cand of potentialSellCandidates) {
                                if (coveredEur >= shortfallEur) break;
                                const maxAllowedFromCand = cand.score < 5
                                    ? cand.holdingValue
                                    : cand.isWvDropping
                                    ? cand.holdingValue * Math.max(0.15, cand.wvDropFraction || 0.25)
                                    : cand.holdingValue * 0.35;
                                const neededFromCand = Math.min(maxAllowedFromCand, shortfallEur - coveredEur);
                                if (neededFromCand < minOrderSkipThreshold) continue;
                                const candShares = cand.currentPrice > 0 ? (allowFractionalShares ? Math.round((neededFromCand / cand.currentPrice) * 10) / 10 : Math.floor(neededFromCand / cand.currentPrice)) : 0;
                                if (candShares <= 0) continue;

                                const pruneReason = cand.score < 5
                                    ? `Slechtste Kwaliteit (Score ${cand.score}/5 < 5/5 -> 100% verkoop)`
                                    : cand.isWvDropping
                                    ? `Dalende Waardeverdeling (${cand.prevWaardeVerdeling?.toFixed(1)}% ➔ ${cand.waardeVerdeling?.toFixed(1)}%)`
                                    : `Lagere Waardeverdeling (WV ${(cand.waardeVerdeling || 0).toFixed(1)}% vs ${ticker} WV ${buyCandidateWv.toFixed(1)}%)`;

                                linkedSales.push({
                                    ticker: cand.ticker,
                                    name: cand.name,
                                    reason: pruneReason,
                                    sharesToSell: parseFloat(candShares.toFixed(2)),
                                    amountToSellEur: parseFloat((candShares * cand.currentPrice).toFixed(2)),
                                    currentPrice: cand.currentPrice
                                });
                                coveredEur += candShares * cand.currentPrice;
                            }

                            fundingSource = {
                                status: 'ROTATION_REQUIRED',
                                badge: '⚠️ Cash Vrijmaken via Snoei Slechtste Posities',
                                shortfallEur: parseFloat(shortfallEur.toFixed(2)),
                                message: `Onvoldoende vrije cash (€${stocksAvailableCash.toFixed(0)} beschikbaar na ETF-reservering). Snoei uitsluitend in zwakkere posities (Score < 5, dalende WV of lagere WV) om €${actionAmountEur.toFixed(0)} vrij te maken:`
                            };
                        }
                    }
                }

                const latestQuarterDate = stockDetails?.period_end_date ? toIsoDateOnly(stockDetails.period_end_date) : null;
                const latestReportDate = stockDetails?.report_date ? toIsoDateOnly(stockDetails.report_date) : null;
                const hasNewQuarterSinceAlert = latestReportDate ? (new Date(latestReportDate) > new Date(alertDateStr)) : false;
                const isLateBuyOpportunity = isCheaperNow && !hasNewQuarterSinceAlert && !isOvervalued && !isWvDown;

                dataDrivenAlerts.push({
                    alertId: rawAlert.alert_id,
                    date: alertDateStr,
                    ticker: ticker,
                    name: rawAlert.name,
                    signalType: isCautionBuy ? 'Onder Toezicht (Geen Aankoop)' : 'Koopsignaal',
                    timelineStatus: timelineStatus,
                    badge: alertBadge,
                    severity: alertSeverity,
                    warning: alertWarning,
                    isOvervalued: isOvervalued,
                    isWvDown: isWvDown,
                    isActionableBuy: isActionableBuy,
                    isCautionBuy: isCautionBuy,
                    waardeVerdeling: stockDetails?.waarde_verdeling || 0,
                    prevWaardeVerdeling: stockDetails?.prev_waarde_verdeling ?? null,
                    wvDiff,
                    wvDiffPct,
                    wvHistory: getRecentChronologicalWvHistory(rawAlert.aandeel_id, 8),
                    priceToIntrinsicRatio: priceToIntrinsic ? parseFloat(priceToIntrinsic.toFixed(2)) : null,
                    signalLineValue: rawAlert.signal_line_value,
                    priceAtAlert: alertPrice,
                    currentPrice: parseFloat(currentStockPrice.toFixed(2)),
                    currentPriceDate: currentStockPriceDate,
                    priceDiffSinceAlertEur: parseFloat(priceDiffSinceAlertEur.toFixed(2)),
                    priceDiffSinceAlertPct: parseFloat(priceDiffSinceAlertPct.toFixed(1)),
                    isCheaperNow: isCheaperNow,
                    isLatestAlertForStock: isLatestAlertForStock,
                    hasNewQuarterSinceAlert: hasNewQuarterSinceAlert,
                    isLateBuyOpportunity: isLateBuyOpportunity,
                    amountEur: parseFloat(actionAmountEur.toFixed(2)),
                    shares: parseFloat(actionShares.toFixed(2)),
                    targetWeightPct: idealItem ? parseFloat(idealItem.targetWeightPct.toFixed(1)) : null,
                    targetValueEur: idealItem ? parseFloat(idealItem.targetValueEur.toFixed(2)) : null,
                    targetShares: idealItem ? idealItem.targetShares : null,
                    sharesAtAlertDate: parseFloat(sharesOwnedAtAlertDate.toFixed(2)),
                    currentOwnedEurAtAlertDate: parseFloat(currentOwnedEurAtAlertDate.toFixed(2)),
                    currentOwnedEur: parseFloat(currentOwnedEurAtAlertDate.toFixed(2)),
                    currentShares: parseFloat(sharesOwnedAtAlertDate.toFixed(2)),
                    latestQuarterDate: latestQuarterDate,
                    latestReportDate: latestReportDate,
                    fundingSource: fundingSource,
                    linkedSales: linkedSales
                });
            });

        // 2. ECHTE STRATEGIE VERKOOPSIGNALEN (Verplicht bij Score < 5 of Daling Waardeverdeling)
        evaluatedHoldings.forEach(h => {
            if (h.actionType === 'MANDATORY_SELL_SCORE' || h.actionType === 'MANDATORY_PARTIAL_SELL_WV' || h.actionType === 'MANDATORY_PARTIAL_SELL_WV_TOO_SMALL') {
                const isFullSell = h.actionType === 'MANDATORY_SELL_SCORE';
                const isTooSmall = h.actionType === 'MANDATORY_PARTIAL_SELL_WV_TOO_SMALL';
                const effectiveSellDate = toIsoDateOnly(h.reportDate || h.periodEndDate || todayStr);
                const rawSellRatio = isFullSell ? 1.0 : Math.max(0.01, Math.min(1.0, h.wvDropFraction || 0.1));
                const rawSellAmountEur = h.holdingValue * rawSellRatio;
                const rawSellShares = h.quantity * rawSellRatio;

                let sellAmountEur = rawSellAmountEur;
                let sellShares = rawSellShares;
                let isRoundedToThreshold = false;

                if (!isFullSell) {
                    if (isTooSmall || rawSellAmountEur < minOrderSkipThreshold) {
                        sellAmountEur = 0;
                        sellShares = 0;
                    } else if (rawSellAmountEur < minOrderAmount) {
                        sellAmountEur = Math.min(h.holdingValue, minOrderAmount);
                        isRoundedToThreshold = true;
                    }
                }

                if (sellAmountEur > 0) {
                    if (isFullSell) {
                        sellShares = h.quantity;
                    } else if (allowFractionalShares) {
                        sellShares = Math.min(h.quantity, Math.round((sellAmountEur / h.currentPrice) * 10) / 10);
                    } else {
                        sellShares = Math.min(h.quantity, Math.ceil(sellAmountEur / h.currentPrice));
                    }
                    sellAmountEur = sellShares * h.currentPrice;
                }

                dataDrivenAlerts.push({
                    alertId: 91000 + h.stockId,
                    date: effectiveSellDate,
                    reportDate: h.reportDate,
                    periodEndDate: h.periodEndDate,
                    ticker: h.ticker,
                    name: h.name,
                    signalType: (isTooSmall || sellShares <= 0) ? 'Deelverkoop Overgeslagen' : 'Verkoopsignaal',
                    isMandatorySell: !isTooSmall && sellShares > 0,
                    badge: isFullSell 
                        ? '🔴 Verkoopsignaal (Score < 5)' 
                        : ((isTooSmall || sellShares <= 0)
                            ? `🟡 Deelverkoop Te Klein (< €${minOrderSkipThreshold.toFixed(0)}: Niet Verkopen)` 
                            : (isRoundedToThreshold ? `🔴 Deel-Verkoopsignaal (Afgerond naar €${minOrderAmount.toFixed(0)})` : `🔴 Deel-Verkoopsignaal (-${h.wvDropPct.toFixed(1)}%)`)),
                    severity: (isTooSmall || sellShares <= 0) ? 'neutral' : 'danger',
                    priceAtAlert: h.currentPrice,
                    currentPrice: h.currentPrice,
                    amountEur: parseFloat(sellAmountEur.toFixed(2)),
                    shares: parseFloat(sellShares.toFixed(2)),
                    rawAmountEur: parseFloat(rawSellAmountEur.toFixed(2)),
                    rawShares: parseFloat(rawSellShares.toFixed(2)),
                    totalOwnedShares: parseFloat(h.quantity.toFixed(2)),
                    totalHoldingValueEur: parseFloat(h.holdingValue.toFixed(2)),
                    targetWeightPct: isFullSell ? 0 : parseFloat(((h.weightPct || 0) * (1 - ((isTooSmall || sellShares <= 0) ? 0 : (sellAmountEur / (h.holdingValue || 1))))).toFixed(1)),
                    fundamentalScore: h.score,
                    waardeVerdeling: h.waardeVerdeling,
                    prevWaardeVerdeling: h.prevWaardeVerdeling,
                    wvDiff: h.wvDiff,
                    wvDiffPct: h.wvDiffPct,
                    wvHistory: h.wvHistory,
                    latestQuarterDate: h.periodEndDate,
                    latestReportDate: h.reportDate,
                    fundingSource: {
                        status: (isTooSmall || sellShares <= 0) ? 'KEEP_POSITION' : 'PROTECT_CAPITAL',
                        badge: isFullSell 
                            ? '🛑 100% Verkoop' 
                            : ((isTooSmall || sellShares <= 0)
                                ? `🟡 Niet Verkopen (< €${minOrderSkipThreshold.toFixed(0)})` 
                                : (isRoundedToThreshold ? `🛑 Deelverkoop (€ ${minOrderAmount.toFixed(0)})` : `🛑 Deelverkoop (-${h.wvDropPct.toFixed(1)}%)`)),
                        message: isFullSell 
                            ? `Bedrijf voldoet niet meer aan de Super-Kwaliteit criteria (Score ${h.score}/5 bekendgemaakt op rapportagedatum ${effectiveSellDate}). Sluit positie (100%) ten vroegste op deze datum om kapitaal te beschermen.`
                            : ((isTooSmall || sellShares <= 0)
                                ? `Waardeverdeling is gedaald van ${h.prevWaardeVerdeling?.toFixed(1)}% naar ${h.waardeVerdeling?.toFixed(1)}% (-${h.wvDropPct.toFixed(1)}%), maar berekend bedrag is slechts € ${rawSellAmountEur.toFixed(2)} (< minimum drempel van € ${minOrderSkipThreshold.toFixed(0)}). Niet verkopen wegens onevenredige transactiekosten.`
                                : (isRoundedToThreshold
                                    ? `Waardeverdeling is gedaald van ${h.prevWaardeVerdeling?.toFixed(1)}% naar ${h.waardeVerdeling?.toFixed(1)}% (-${h.wvDropPct.toFixed(1)}%). Oorspronkelijk voorstel was € ${rawSellAmountEur.toFixed(2)}, afgerond naar € ${minOrderAmount.toFixed(0)} verplicht conform strategie.`
                                    : `Waardeverdeling is gedaald van ${h.prevWaardeVerdeling?.toFixed(1)}% naar ${h.waardeVerdeling?.toFixed(1)}% (-${h.wvDropPct.toFixed(1)}%) conform rapportagedatum ${effectiveSellDate}. Verkoop ${parseFloat(sellShares.toFixed(2))} stuks (${formatEur(sellAmountEur)}) verplicht conform strategie.`))
                    },
                    linkedSales: []
                });
            }
        });

        // Sorteer alle meldingen op datum nieuwste eerst
        dataDrivenAlerts.sort((a, b) => new Date(b.date) - new Date(a.date));

        // Alignment Score
        const alignedValue = evaluatedHoldings
            .filter(h => h.isAligned)
            .reduce((acc, h) => acc + h.holdingValue, 0);

        const alignmentPercentage = totalPortfolioValue > 0 
            ? (alignedValue / totalPortfolioValue) * 100 
            : 100;

        const actionSummary = {
            mandatorySellCount: mandatorySellHoldings.length,
            buyMoreCount: evaluatedHoldings.filter(h => h.actionType === 'BUY_MORE').length,
            holdCount: evaluatedHoldings.filter(h => h.actionType === 'HOLD' || h.actionType === 'ETF_INDEX').length,
            takeProfitCount: evaluatedHoldings.filter(h => h.actionType === 'TAKE_PROFIT').length,
            trimCount: evaluatedHoldings.filter(h => h.actionType === 'TRIM_DOWNTREND').length,
            topBuyCandidatesCount: topBuyCandidates.length
        };

        const actionItems = [];
        if (mandatorySellHoldings.length > 0) {
            actionItems.push({
                step: 1,
                type: 'MANDATORY_SELL',
                badge: '🔴 Verplichte Verkoop',
                title: `Voer ${mandatorySellHoldings.length} verplichte verkooporder(s) uit`,
                description: `Posities zoals ${mandatorySellHoldings.map(h => `${h.ticker} (${h.actionLabel})`).join(', ')} vereisen verkoop conform de strategie regels vanaf hun respectievelijke rapportagedatum.`,
                tickers: mandatorySellHoldings.map(h => h.ticker)
            });
        }

        if (takeProfitHoldings.length > 0) {
            actionItems.push({
                step: actionItems.length + 1,
                type: 'TAKE_PROFIT',
                badge: '💰 Winstnemen',
                title: `Room winst af op ${takeProfitHoldings.length} overgewaardeerde positie(s)`,
                description: `Aandelen zoals ${takeProfitHoldings.map(h => h.ticker).join(', ')} noteren fors boven hun intrinsieke waarde (> ${takeProfitRatio}x). Door hier winst te nemen stel je rendement veilig.`,
                tickers: takeProfitHoldings.map(h => h.ticker)
            });
        }

        if (topBuyCandidates.length > 0) {
            const top3 = topBuyCandidates.slice(0, 3);
            actionItems.push({
                step: actionItems.length + 1,
                type: 'BUY',
                badge: '🟢 Doel-Investering',
                title: `Allokeer vrije cash (€${stocksAvailableCash.toFixed(0)}) naar de Top Koopkansen`,
                description: `De hoogste verwachte alpha ligt momenteel bij: ${top3.map(c => `${c.ticker} (${c.score}/5, ${c.discountPct > 0 ? c.discountPct.toFixed(0) + '% korting' : c.priceToIntrinsicRatio.toFixed(2) + 'x'})`).join(' • ')}.`,
                tickers: top3.map(c => c.ticker)
            });
        }

        const lastUpdatedDate = allStocks.reduce((max, s) => {
            if (!s.last_price_date) return max;
            const d = toIsoDateOnly(s.last_price_date);
            return d > max ? d : max;
        }, '1970-01-01');

        let stratPerf = null;
        let stratParams = null;
        try {
            stratPerf = activeStrategyRecord?.performance_summary_json ? JSON.parse(activeStrategyRecord.performance_summary_json) : null;
        } catch (e) {}
        try {
            stratParams = activeStrategyRecord?.parameters_json ? JSON.parse(activeStrategyRecord.parameters_json) : null;
        } catch (e) {}

        const effectiveSellOnScoreDrop = stocksAllowSelling === 'buy_only'
            ? false
            : (stratParams?.sellOnScoreDrop !== undefined ? stratParams.sellOnScoreDrop : true);
        const effectiveUseWaardeverdelingSell = (stocksAllowSelling === 'buy_only' || stocksAllowSelling === 'score_drop_only')
            ? false
            : (stratParams?.useWaardeverdelingSell !== undefined ? stratParams.useWaardeverdelingSell : true);

        const activeStrategyConfig = {
            id: activeStrategyRecord?.strategy_id || 1,
            name: activeStrategyRecord?.name || 'Huidige Live Strategie Arne (5/5 Kwaliteit & Waardeverdeling)',
            strategyType: 'STOCKS',
            backtestAlpha: stratPerf?.totalReturn !== undefined ? `${stratPerf.totalReturn > 0 ? '+' : ''}${stratPerf.totalReturn}%` : '+212%',
            universe: 'Score 5/5 Universum',
            sellOnScoreDrop: effectiveSellOnScoreDrop,
            useWaardeverdelingSell: effectiveUseWaardeverdelingSell,
            usePortfolioRelativeWeight: stratParams?.usePortfolioRelativeWeight !== undefined ? stratParams.usePortfolioRelativeWeight : true,
            enableActiveRebalance: stratParams?.enableActiveRebalance !== undefined ? stratParams.enableActiveRebalance : true,
            maxPriceToIntrinsicRatio: stratParams?.maxPriceToIntrinsicRatio !== undefined ? stratParams.maxPriceToIntrinsicRatio : maxPriceToIntrinsic,
            useTrendFilter200Sma: stratParams?.useTrendFilter200Sma !== undefined ? stratParams.useTrendFilter200Sma : false,
            fundingMode: stocksFundingMode,
            monthlyBudget: stocksMonthlyBudget,
            allowSelling: stocksAllowSelling,
            activatedAt: userSettings.stocks_strategy_activated_at || '2026-01-01T09:00:00.000Z',
            allowFractionalShares,
            minOrderAmount,
            minOrderSkipThreshold,
            fractionalDecimals: 0.1,
            description: activeStrategyRecord?.description || 'Kwartalen met Score 5/5, 100% verkoop bij Score < 5, deelverkoop bij daling waardeverdeling, actieve herbalancering en relatieve kwaliteitsweging.'
        };

        // Indien gebruiker 'buy_only' of 'score_drop_only' heeft gekozen, pas verkoopmeldingen hierop aan
        if (stocksAllowSelling === 'buy_only') {
            for (let i = dataDrivenAlerts.length - 1; i >= 0; i--) {
                if (dataDrivenAlerts[i].signalType === 'Verkoopsignaal') {
                    dataDrivenAlerts.splice(i, 1);
                }
            }
        } else if (stocksAllowSelling === 'score_drop_only') {
            for (let i = dataDrivenAlerts.length - 1; i >= 0; i--) {
                if (dataDrivenAlerts[i].signalType === 'Verkoopsignaal' && dataDrivenAlerts[i].fundamentalScore >= 5) {
                    dataDrivenAlerts.splice(i, 1);
                }
            }
        }

        // Tag alle actuele meldingen & tijdlijn-items met de actieve strategie
        dataDrivenAlerts.forEach(a => {
            a.strategyId = activeStrategyConfig.id;
            a.strategyName = activeStrategyConfig.name;
            a.strategyType = 'STOCKS';
            a.isFromOldStrategy = false;
        });

        stockTimeline.forEach(item => {
            item.strategyId = activeStrategyConfig.id;
            item.strategyName = activeStrategyConfig.name;
            item.strategyType = 'STOCKS';
            item.isFromOldStrategy = false;
        });

        // Voeg bewaarde meldingen van een OUDE strategie (vóór strategiewissel) toe zodat deze nooit verloren gaan
        const preservedOldAlerts = (oldStrategyNotifications || [])
            .filter(n => n.action_type !== 'STRATEGY_SWITCH' && n.ticker && n.strategy_id && n.strategy_id !== activeStrategyConfig.id)
            .map(n => {
                const isSellNotif = n.action_type && n.action_type.includes('SELL');
                const dateStr = n.created_at ? toIsoDateOnly(n.created_at) : todayStr;
                return {
                    alertId: `old_strat_notif_${n.id}`,
                    stockId: n.stock_id,
                    ticker: n.ticker,
                    name: n.ticker,
                    date: dateStr,
                    signalType: isSellNotif ? 'Verkoopsignaal' : 'Koopsignaal',
                    isActionableBuy: !isSellNotif,
                    isCautionBuy: false,
                    isFromOldStrategy: true,
                    strategyId: n.strategy_id,
                    strategyName: n.strategy_name || 'Vorige Strategie',
                    strategyType: n.strategy_type || 'STOCKS',
                    actionBadge: `🕰️ Oude Strategie (${n.strategy_name || 'Vorige'}): ${n.action_title || (isSellNotif ? 'Verkoop' : 'Koopkans')}`,
                    severity: 'neutral',
                    priceAtAlert: 0,
                    currentPrice: 0,
                    amountEur: 0,
                    shares: Number(n.action_shares || 0),
                    fundamentalScore: 5,
                    warning: `Historische melding uit vorige strategie "${n.strategy_name || 'Vorige Strategie'}" (bewaard na strategiewissel).`,
                    fundingSource: {
                        status: 'DIRECT_CASH',
                        badge: `🕰️ Bewaard uit: ${n.strategy_name || 'Vorige Strategie'}`,
                        message: n.message
                    },
                    linkedSales: []
                };
            });

        const combinedAlerts = [...dataDrivenAlerts, ...preservedOldAlerts].sort((a, b) => new Date(b.date) - new Date(a.date));

        const responseData = {
            currency,
            totalPortfolioValue,
            totalDeployableStocksCapital: parseFloat(totalDeployableStocksCapital.toFixed(2)),
            totalPortfolioCost,
            totalProfit: totalPortfolioValue - totalPortfolioCost,
            totalProfitPct: totalPortfolioCost > 0 ? ((totalPortfolioValue - totalPortfolioCost) / totalPortfolioCost) * 100 : 0,
            alignmentPercentage,
            cashAllocation,
            actionSummary,
            actionItems,
            exactActions,
            idealPortfolio,
            dataDrivenAlerts: combinedAlerts,
            holdings: evaluatedHoldings,
            topBuyCandidates,
            timeline: stockTimeline,
            timelineSummary,
            activeStrategyConfig,
            strategyHistory: strategyHistoryList,
            oldStrategyNotifications,
            dataFreshness: {
                lastUpdatedDate,
                isUpdatedToday: lastUpdatedDate >= todayStr,
                fxRate: latestFxRate
            }
        };

        advisorDataCache.set(cacheKey, { timestamp: Date.now(), data: responseData });
        setDiskCache(cacheKey, responseData);
        return responseData;

    } catch (err) {
        console.error('Fout bij ophalen Strategy Advisor data:', err);
        throw err;
    }
};

// Filter gevoelige DCF- en waardeverdelingsformules weg voor gebruikers die geen formule-toegang hebben (Black-Box IP bescherming)
const sanitizeAdvisorDataForUser = (data, canViewFormulas = false) => {
    if (canViewFormulas || !data) return data;

    const scrubFormulaText = (str) => {
        if (!str || typeof str !== 'string') return str;
        return str
            // Vervang exacte "Waardeverdeling (is )?(recent )?gedaald van X% naar Y% (Z% verschil, -W%)" door Black-Box beschrijving
            .replace(/Waardeverdeling (?:is )?(?:recent )?gedaald van [\d.,]+% naar [\d.,]+%(?: \([^)]*\))?/gi, 'Strategie-kwaliteitsweging is in het nieuwste kwartaal gedaald')
            // Vervang "(Overgewaardeerd 1.4x: Geen Aankoop)" door "(Overgewaardeerd: Geen Aankoop)"
            .replace(/Overgewaardeerd\s+[\d.,]+x/gi, 'Overgewaardeerd')
            // Vervang "Koers (1.45x intrinsiek)" of "noteert 1.45x intrinsieke waarde (> 1.3x)"
            .replace(/\([\d.,]+x\s*intrinsiek(?:e waarde)?\)/gi, '(boven waarderingsgrens)')
            .replace(/noteer(?:t|de)\s+[\d.,]+x\s*(?:de\s+)?intrinsieke?(?:\s+waarde)?(?:\s*\([^)]*\))?/gi, 'noteert boven de waarderingsgrens van de strategie')
            .replace(/boven\s+(?:hun\s+)?intrinsieke\s+waarde\s*\([^)]*\)/gi, 'boven de waarderingsgrens van de strategie')
            // Vervang "met 18% intrinsieke korting" of "18% korting" of "1.12x"
            .replace(/met\s+-?[\d.,]+%\s+intrinsieke\s+korting/gi, 'met gunstige waardering binnen de strategie')
            .replace(/,\s*-?[\d.,]+%\s+korting/gi, ', gunstig gewaardeerd')
            .replace(/,\s*[\d.,]+x\)/gi, ', gunstig gewaardeerd)');
    };

    const stripFormulaFields = (obj) => {
        if (!obj || typeof obj !== 'object') return obj;
        const copy = { ...obj };
        copy.isUndervalued = copy.discountPct !== undefined
            ? copy.discountPct >= 0
            : (copy.priceToIntrinsicRatio !== undefined && copy.priceToIntrinsicRatio !== null ? copy.priceToIntrinsicRatio <= 1.3 : true);
        delete copy.intrinsicValue;
        delete copy.waardeVerdeling;
        delete copy.prevWaardeVerdeling;
        delete copy.wvHistory;
        delete copy.wvDiff;
        delete copy.wvDiffPct;
        delete copy.priceToIntrinsicRatio;
        delete copy.discountPct;
        delete copy.debtRatio;

        if (copy.actionReason) copy.actionReason = scrubFormulaText(copy.actionReason);
        if (copy.warning) copy.warning = scrubFormulaText(copy.warning);
        if (copy.cautionReason) copy.cautionReason = scrubFormulaText(copy.cautionReason);
        if (copy.cautionNotice) copy.cautionNotice = scrubFormulaText(copy.cautionNotice);
        if (copy.note) copy.note = scrubFormulaText(copy.note);
        if (copy.timingTrigger) copy.timingTrigger = scrubFormulaText(copy.timingTrigger);
        if (copy.rationale) copy.rationale = scrubFormulaText(copy.rationale);
        if (copy.description) copy.description = scrubFormulaText(copy.description);
        if (copy.badge) copy.badge = scrubFormulaText(copy.badge);
        if (copy.fundingSource && typeof copy.fundingSource === 'object') {
            copy.fundingSource = {
                ...copy.fundingSource,
                badge: scrubFormulaText(copy.fundingSource.badge),
                message: scrubFormulaText(copy.fundingSource.message)
            };
        }
        return copy;
    };

    return {
        ...data,
        isBlackBoxMode: true,
        holdings: Array.isArray(data.holdings) ? data.holdings.map(stripFormulaFields) : [],
        idealPortfolio: Array.isArray(data.idealPortfolio) ? data.idealPortfolio.map(stripFormulaFields) : [],
        topBuyCandidates: Array.isArray(data.topBuyCandidates) ? data.topBuyCandidates.map(stripFormulaFields) : [],
        dataDrivenAlerts: Array.isArray(data.dataDrivenAlerts) ? data.dataDrivenAlerts.map(stripFormulaFields) : [],
        timeline: Array.isArray(data.timeline) ? data.timeline.map(stripFormulaFields) : [],
        exactActions: Array.isArray(data.exactActions) ? data.exactActions.map(stripFormulaFields) : [],
        actionItems: Array.isArray(data.actionItems) ? data.actionItems.map(stripFormulaFields) : [],
    };
};

const getStrategyAdvisorData = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const data = await calculateStrategyAdvisorInternal(userId, {
            currency: req.query.currency,
            maxPriceToIntrinsic: req.query.maxPriceToIntrinsic,
            takeProfitRatio: req.query.takeProfitRatio,
            maxDebtRatio: req.query.maxDebtRatio,
            forceRefresh: req.query.forceRefresh === 'true'
        });

        let canViewFormulas = isAdminUser(req);
        if (!canViewFormulas && req.user) {
            const pool = await sql.connect(config);
            const uRes = await pool.request()
                .input('id', sql.Int, req.user.actualUserId || userId)
                .query('SELECT role, strategy_mode, permissions FROM PF_Users WHERE id = @id');
            if (uRes.recordset.length > 0) {
                const u = uRes.recordset[0];
                const perms = buildUserPermissions(u.role, u.strategy_mode, u.permissions, req.user.actualUserId || userId);
                canViewFormulas = !!perms.canViewFormulas;
            }
        }

        res.json(sanitizeAdvisorDataForUser(data, canViewFormulas));
    } catch (err) {
        res.status(500).json({ message: 'Fout bij genereren Strategy Advisor data', error: err.message });
    }
};

// === ETF STRATEGIE ASSISTENT (Arne buy & sell 4.0 ETF - Pro) ===
// Geen verkoop / winstname: 100% buy & hold DCA accumulatie
// Startdatum standaard 2026-01-01 (overeenkomstig actieve DCA aankopen in 2026) of configureerbaar.
// === PENSIOEN 1-ETF STRATEGIE (WEBN.DE) ===
// Berekent maandelijks benodigde inleg op basis van einddoel, jaren tot pensioen,
// historisch rendement van WEBN en huidige strategiewaarde. Minimumorder €200.
const calculatePensionEtfStrategyInternal = async (
    pool,
    userId,
    activeEtfStrategyRecord,
    etfParams,
    userEtfSettings,
    etfStrategyHistory,
    options = {}
) => {
    // 1. Haal ALLE actieve Pensioen / WEBN doelen op uit PF_UserActiveStrategies
    let activeWebnEntries = [];
    try {
        const uaRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                SELECT ua.id AS active_entry_id, ua.strategy_id, ua.priority_order, ua.custom_config_json, ua.monthly_budget, ua.activated_at, s.name AS strategy_name
                FROM PF_UserActiveStrategies ua
                INNER JOIN PF_Strategies s ON ua.strategy_id = s.strategy_id
                WHERE ua.user_id = @userId AND ISNULL(s.strategy_type, 'STOCKS') = 'ETF'
                ORDER BY ua.priority_order ASC, ua.id ASC
            `);
        activeWebnEntries = uaRes.recordset || [];
    } catch (e) {}

    if (activeWebnEntries.length === 0) {
        activeWebnEntries = [{
            active_entry_id: null,
            strategy_id: activeEtfStrategyRecord.strategy_id,
            priority_order: 1,
            custom_config_json: null,
            monthly_budget: 250,
            strategy_name: activeEtfStrategyRecord.name || 'Pensioen'
        }];
    }

    let customCfg = {};
    try {
        if (activeWebnEntries[0]?.custom_config_json) {
            customCfg = JSON.parse(activeWebnEntries[0].custom_config_json);
        }
    } catch (e) {}

    const targetAmount = Math.max(1000, parseFloat(options.targetAmount ?? customCfg.targetAmount ?? etfParams.defaultTargetAmount ?? 500000));
    const yearsToPension = Math.max(1, Math.min(70, parseFloat(options.yearsToPension ?? customCfg.yearsToPension ?? etfParams.defaultYearsToPension ?? 35)));
    const minOrderAmount = Math.max(200, parseFloat(customCfg.minOrderAmount || etfParams.minOrderAmount || 200));
    const initialCapital = Math.max(0, parseFloat(customCfg.initialCapital || 0));
    const includedStockIds = Array.isArray(customCfg.includedStockIds) ? customCfg.includedStockIds.map(Number) : [];
    const startDateStr = customCfg.startDate || etfParams.startDate || new Date().toISOString().split('T')[0];

    // 2. Haal WEBN.DE op uit Stocks + DailyClosingPrices + eventuele virtuele doel-verdelingen
    const webnRes = await pool.request().query(`
        SELECT TOP 1 aandeel_id, ticker_symbol, name, isin
        FROM Stocks
        WHERE ticker_symbol IN ('WEBN.DE', 'WEBN') OR isin = 'IE0003XJA0J9'
        ORDER BY aandeel_id ASC
    `);
    const webnStock = webnRes.recordset?.[0] || { aandeel_id: 91, ticker_symbol: 'WEBN.DE', name: 'Amundi Prime All Country World UCITS ETF Acc', isin: 'IE0003XJA0J9' };

    const [pricesRes, webnTxRes, allUserHoldingsRes, balanceResult, allocRes] = await Promise.all([
        pool.request()
            .input('sid', sql.Int, webnStock.aandeel_id)
            .query('SELECT closing_price, date FROM DailyClosingPrices WHERE aandeel_id = @sid ORDER BY date ASC'),
        pool.request()
            .input('userId', sql.Int, userId)
            .input('sid', sql.Int, webnStock.aandeel_id)
            .query(`
                SELECT t.id, t.aandeel_id, s.ticker_symbol, s.name, t.transaction_type,
                       t.quantity, t.price, (t.quantity * t.price) AS total_amount, t.purchase_time
                FROM PF_transactions t
                JOIN Stocks s ON t.aandeel_id = s.aandeel_id
                WHERE t.user_id = @userId AND t.aandeel_id = @sid
                ORDER BY t.purchase_time DESC
            `),
        pool.request()
            .input('userId', sql.Int, userId)
            .input('webnId', sql.Int, webnStock.aandeel_id)
            .query(`
                SELECT
                    s.aandeel_id, s.ticker_symbol, s.name, s.asset_type_id,
                    SUM(CASE WHEN t.transaction_type = 'BUY' THEN t.quantity WHEN t.transaction_type = 'SELL' THEN -t.quantity ELSE 0 END) AS qty,
                    (SELECT TOP 1 closing_price FROM DailyClosingPrices p WHERE p.aandeel_id = s.aandeel_id ORDER BY p.date DESC) AS last_price
                FROM PF_transactions t
                JOIN Stocks s ON t.aandeel_id = s.aandeel_id
                WHERE t.user_id = @userId AND s.aandeel_id != @webnId
                GROUP BY s.aandeel_id, s.ticker_symbol, s.name, s.asset_type_id
                HAVING SUM(CASE WHEN t.transaction_type = 'BUY' THEN t.quantity WHEN t.transaction_type = 'SELL' THEN -t.quantity ELSE 0 END) > 0.0001
                ORDER BY s.asset_type_id DESC, s.ticker_symbol ASC
            `),
        pool.request().input('userId', sql.Int, userId).query(`
            SELECT SUM(amount) as total
            FROM AvailableBalances ab
            WHERE ab.user_id = @userId
              AND ab.update_date = (
                SELECT MAX(update_date) FROM AvailableBalances ab2 WHERE ab2.user_id = @userId AND ab2.balance_type_id = ab.balance_type_id
              )
        `),
        pool.request().input('userId', sql.Int, userId).input('sid', sql.Int, webnStock.aandeel_id).query(`
            SELECT a.transaction_id, a.active_entry_id, a.allocated_shares, a.allocated_amount_eur, t.transaction_type, t.purchase_time
            FROM PF_TransactionStrategyAllocations a
            INNER JOIN PF_transactions t ON a.transaction_id = t.id
            WHERE a.user_id = @userId AND t.aandeel_id = @sid
        `).catch(() => ({ recordset: [] }))
    ]);

    const priceRows = pricesRes.recordset || [];
    const firstPrice = priceRows.length > 0 ? Number(priceRows[0].closing_price) : 10;
    const currentPrice = priceRows.length > 0 ? Number(priceRows[priceRows.length - 1].closing_price) : 13.16;
    const prevPrice = priceRows.length > 1 ? Number(priceRows[priceRows.length - 2].closing_price) : currentPrice;
    const changePercent = prevPrice > 0 ? +(((currentPrice - prevPrice) / prevPrice) * 100).toFixed(2) : 0;
    const firstDateObj = priceRows.length > 0 ? new Date(priceRows[0].date) : new Date('2024-07-15');
    const lastDateObj = priceRows.length > 0 ? new Date(priceRows[priceRows.length - 1].date) : new Date();
    const lastDateStr = lastDateObj.toISOString().split('T')[0];

    const yearsHistory = Math.max(0.25, (lastDateObj.getTime() - firstDateObj.getTime()) / (365.25 * 86400000));
    const historicalAnnualReturnPct = (firstPrice > 0 && currentPrice > 0)
        ? +(((Math.pow(currentPrice / firstPrice, 1 / yearsHistory)) - 1) * 100).toFixed(2)
        : 10.0;

    // Gebruik eigen opgegeven rendement (indien ingevuld) of anders het historische rendement van WEBN
    const customReturnOpt = options.expectedReturnPct !== undefined ? options.expectedReturnPct : customCfg.expectedReturnPct;
    const isCustomReturn = customReturnOpt !== undefined && customReturnOpt !== null && customReturnOpt !== '' && !isNaN(parseFloat(customReturnOpt));
    const usedAnnualReturnPct = Math.max(0, isCustomReturn ? parseFloat(customReturnOpt) : historicalAnnualReturnPct);

    // 3. Huidige waarde van de Pensioen-strategie (WEBN bezit)
    const webnTxs = webnTxRes.recordset || [];
    let actualQty = 0;
    let actualNetInvested = 0;
    let actualSpentSinceStart = 0;
    const startDt = new Date(startDateStr);

    const actualTrades = webnTxs.map(tx => {
        const q = Number(tx.quantity || 0);
        const amt = Number(tx.total_amount || 0);
        if (tx.transaction_type === 'BUY') {
            actualQty += q;
            actualNetInvested += amt;
            if (new Date(tx.purchase_time) >= startDt) actualSpentSinceStart += amt;
        } else if (tx.transaction_type === 'SELL') {
            actualQty = Math.max(0, actualQty - q);
            actualNetInvested = Math.max(0, actualNetInvested - amt);
        }
        return {
            id: `pension-act-${tx.id}`,
            txId: tx.id,
            source: 'ACTUAL_PORTFOLIO',
            badge: tx.transaction_type === 'BUY' ? '🛡️ Pensioen Aankoop' : 'Verkoop',
            stockId: tx.aandeel_id,
            ticker: 'WEBN',
            fullTicker: tx.ticker_symbol,
            name: webnStock.name,
            type: tx.transaction_type === 'BUY' ? 'ACTUAL_BUY' : 'SELL',
            quantity: q,
            price: Number(tx.price || 0),
            totalAmount: amt,
            date: new Date(tx.purchase_time).toISOString().split('T')[0],
            purchaseTime: tx.purchase_time
        };
    });

    const actualWebnValue = +(Math.max(0, actualQty) * currentPrice).toFixed(2);

    // Alle overige posities van gebruiker (ETF's en losse aandelen) zodat de gebruiker kan aanduiden welke meetellen
    const allUserHoldings = (allUserHoldingsRes.recordset || []).map(r => {
        const qty = Number(r.qty || 0);
        const lp = Number(r.last_price || 0);
        const valEur = +(qty * lp).toFixed(2);
        const isEtf = Number(r.asset_type_id) === 2;
        const isIncluded = includedStockIds.includes(Number(r.aandeel_id));
        return {
            stockId: r.aandeel_id,
            ticker: r.ticker_symbol,
            name: r.name,
            isEtf,
            isIncluded,
            quantity: +qty.toFixed(4),
            currentPrice: +lp.toFixed(2),
            currentValueEur: valEur
        };
    });

    const otherEtfsToConvert = allUserHoldings.filter(h => h.isEtf);
    const otherEtfsTotalValueEur = +otherEtfsToConvert.reduce((s, e) => s + e.currentValueEur, 0).toFixed(2);
    const includedHoldingsValueEur = +allUserHoldings
        .filter(h => h.isIncluded)
        .reduce((s, h) => s + h.currentValueEur, 0)
        .toFixed(2);

    const currentStrategyValue = +(actualWebnValue + initialCapital + includedHoldingsValueEur).toFixed(2);

    // 4. Pensioen Annuiteitsformule (PMT)
    const monthsRemaining = Math.max(1, Math.round(yearsToPension * 12));
    const monthlyRate = Math.pow(1 + (usedAnnualReturnPct / 100), 1 / 12) - 1;
    const futureValueOfCurrent = +(currentStrategyValue * Math.pow(1 + monthlyRate, monthsRemaining)).toFixed(2);
    const remainingTargetNeeded = Math.max(0, targetAmount - futureValueOfCurrent);

    let requiredMonthlyInvestment = 0;
    if (remainingTargetNeeded > 0) {
        if (monthlyRate > 0) {
            requiredMonthlyInvestment = (remainingTargetNeeded * monthlyRate) / (Math.pow(1 + monthlyRate, monthsRemaining) - 1);
        } else {
            requiredMonthlyInvestment = remainingTargetNeeded / monthsRemaining;
        }
    }
    requiredMonthlyInvestment = +requiredMonthlyInvestment.toFixed(2);

    // 5. Minimum €200 Transactie-regel & Kooppot (exact gerekend vanaf de dag van startDate)
    const now = new Date();
    let monthsElapsedInclusive = 0;
    if (now >= startDt) {
        let fullMonths = (now.getFullYear() - startDt.getFullYear()) * 12 + (now.getMonth() - startDt.getMonth());
        if (now.getDate() < startDt.getDate()) {
            fullMonths -= 1;
        }
        monthsElapsedInclusive = Math.max(1, fullMonths + 1);
    }
    const theoreticalAccruedPot = +(monthsElapsedInclusive * requiredMonthlyInvestment).toFixed(2);
    const availablePot = Math.max(0, +(theoreticalAccruedPot - actualSpentSinceStart).toFixed(2));

    const totalBrokerCash = Number(balanceResult.recordset?.[0]?.total || 0);

    // Bereken per WEBN-doel (bv. Pensioen, Kind 1, Kind 2) zijn eigen virtuele potje & aandeel
    const allocRows = allocRes.recordset || [];
    const allocByEntryId = new Map();
    allocRows.forEach(ar => {
        const eid = Number(ar.active_entry_id);
        if (!allocByEntryId.has(eid)) allocByEntryId.set(eid, { qty: 0, spent: 0, txs: [] });
        const entry = allocByEntryId.get(eid);
        const s = Number(ar.allocated_shares || 0);
        const amt = Number(ar.allocated_amount_eur || 0);
        if (ar.transaction_type === 'BUY') {
            entry.qty += s;
            entry.spent += amt;
        } else if (ar.transaction_type === 'SELL') {
            entry.qty = Math.max(0, entry.qty - s);
        }
        entry.txs.push(ar);
    });

    const goalsSummary = activeWebnEntries.map((ent, gIdx) => {
        let gCfg = {};
        try {
            if (ent.custom_config_json) gCfg = JSON.parse(ent.custom_config_json);
        } catch (e) {}

        const gName = gCfg.goalName || ent.strategy_name || (gIdx === 0 ? 'Pensioen' : `WEBN Doel #${gIdx + 1}`);
        const gIsPaused = Boolean(gCfg.isPaused);
        const gGoalMode = gCfg.goalMode || 'target_amount';
        const gHasTarget = gGoalMode === 'target_amount' && Number(gCfg.targetAmount) > 0;
        const gTarget = gHasTarget ? Math.max(1000, parseFloat(gCfg.targetAmount)) : 0;
        const gYears = Math.max(1, Math.min(70, parseFloat(gCfg.yearsToGoal ?? gCfg.yearsToPension ?? 35)));
        const gInitialCap = Math.max(0, parseFloat(gCfg.initialCapital || 0));
        const gStartStr = gCfg.startDate || startDateStr;
        const gStartDt = new Date(gStartStr);
        const gCustomRet = gCfg.expectedReturnPct !== undefined && gCfg.expectedReturnPct !== null && gCfg.expectedReturnPct !== ''
            ? parseFloat(gCfg.expectedReturnPct)
            : historicalAnnualReturnPct;
        const gReturnPct = Math.max(0, gCustomRet);
        const gMonthlyRate = Math.pow(1 + (gReturnPct / 100), 1 / 12) - 1;
        const gMonthsRem = Math.max(1, Math.round(gYears * 12));

        // Virtueel bezit voor dit doel (als er nog geen allocaties in DB staan, wijs onverdeelde WEBN toe aan doel #1)
        const allocData = ent.active_entry_id ? allocByEntryId.get(Number(ent.active_entry_id)) : null;
        const gWebnQty = allocData ? Math.max(0, allocData.qty) : (gIdx === 0 && allocRows.length === 0 ? Math.max(0, actualQty) : 0);
        const gWebnVal = +(gWebnQty * currentPrice).toFixed(2);
        const gIncludedIds = Array.isArray(gCfg.includedStockIds) ? gCfg.includedStockIds.map(Number) : [];
        const gIncludedVal = +allUserHoldings.filter(h => gIncludedIds.includes(Number(h.stockId))).reduce((s, h) => s + h.currentValueEur, 0).toFixed(2);
        const gCurrentVal = +(gWebnVal + gInitialCap + gIncludedVal).toFixed(2);

        const gFvCurrent = +(gCurrentVal * Math.pow(1 + gMonthlyRate, gMonthsRem)).toFixed(2);
        let gMonthlyReq = 0;
        if (gIsPaused) {
            gMonthlyReq = 0;
        } else if (gGoalMode === 'fixed_monthly' || !gHasTarget) {
            gMonthlyReq = +Math.max(0, Number(ent.monthly_budget || 0)).toFixed(2);
        } else {
            const gRemTarget = Math.max(0, gTarget - gFvCurrent);
            if (gRemTarget > 0) {
                gMonthlyReq = gMonthlyRate > 0
                    ? (gRemTarget * gMonthlyRate) / (Math.pow(1 + gMonthlyRate, gMonthsRem) - 1)
                    : gRemTarget / gMonthsRem;
            }
            gMonthlyReq = +gMonthlyReq.toFixed(2);
        }

        let gMonthsElapsed = 0;
        if (!gIsPaused && now >= gStartDt) {
            let fm = (now.getFullYear() - gStartDt.getFullYear()) * 12 + (now.getMonth() - gStartDt.getMonth());
            if (now.getDate() < gStartDt.getDate()) fm -= 1;
            gMonthsElapsed = Math.max(1, fm + 1);
        }
        const gAccruedPot = +(gMonthsElapsed * gMonthlyReq).toFixed(2);
        let gSpent = 0;
        if (allocData) {
            gSpent = allocData.txs
                .filter(tx => tx.transaction_type === 'BUY' && new Date(tx.purchase_time) >= gStartDt)
                .reduce((s, tx) => s + Number(tx.allocated_amount_eur || 0), 0);
        } else if (gIdx === 0 && allocRows.length === 0) {
            gSpent = actualSpentSinceStart;
        }
        const gAvailablePot = gIsPaused ? 0 : Math.max(0, +(gAccruedPot - gSpent).toFixed(2));

        return {
            activeEntryId: ent.active_entry_id,
            priorityOrder: ent.priority_order,
            goalName: gName,
            goalMode: gGoalMode,
            isPaused: gIsPaused,
            targetAmount: gTarget,
            yearsToPension: gYears,
            expectedReturnPct: gReturnPct,
            initialCapital: gInitialCap,
            startDate: gStartStr,
            allocatedWebnQty: +gWebnQty.toFixed(4),
            actualWebnValue: gWebnVal,
            includedHoldingsValueEur: gIncludedVal,
            currentStrategyValue: gCurrentVal,
            futureValueOfCurrent: gFvCurrent,
            requiredMonthlyInvestment: gMonthlyReq,
            availablePot: gAvailablePot
        };
    });

    // Gecombineerde WEBN kooppot over ALLE actieve (niet-gepauzeerde) WEBN-doelen (voorkomt dubbele transactiekosten!)
    const activeGoalsForBuy = goalsSummary.filter(g => !g.isPaused);
    const combinedAvailablePot = +activeGoalsForBuy.reduce((s, g) => s + g.availablePot, 0).toFixed(2);
    const combinedMonthlyInvestment = +activeGoalsForBuy.reduce((s, g) => s + g.requiredMonthlyInvestment, 0).toFixed(2);
    const effectivePotForBuy = activeGoalsForBuy.length > 1 ? combinedAvailablePot : availablePot;
    const canBuyNow = effectivePotForBuy >= minOrderAmount && currentPrice > 0;

    let sharesToBuyNow = 0;
    let actualInvestNow = 0;
    let splitBreakdown = [];
    if (canBuyNow) {
        sharesToBuyNow = Math.floor(effectivePotForBuy / currentPrice);
        if (sharesToBuyNow * currentPrice < minOrderAmount) {
            sharesToBuyNow = Math.ceil(minOrderAmount / currentPrice);
        }
        actualInvestNow = +(sharesToBuyNow * currentPrice).toFixed(2);

        if (combinedAvailablePot > 0) {
            splitBreakdown = goalsSummary
                .filter(g => g.availablePot > 0)
                .map(g => {
                    const shareRatio = g.availablePot / combinedAvailablePot;
                    const gShares = +(sharesToBuyNow * shareRatio).toFixed(4);
                    const gEur = +(gShares * currentPrice).toFixed(2);
                    return {
                        activeEntryId: g.activeEntryId,
                        goalName: g.goalName,
                        shares: gShares,
                        amountEur: gEur,
                        pct: +(shareRatio * 100).toFixed(1)
                    };
                });
        }
    }

    const effectiveMonthlyForFreq = activeGoalsForBuy.length > 1 ? combinedMonthlyInvestment : requiredMonthlyInvestment;
    const monthsPerOrder = effectiveMonthlyForFreq > 0
        ? Math.max(1, Math.ceil(minOrderAmount / effectiveMonthlyForFreq))
        : 1;
    const monthsUntilNextOrder = canBuyNow
        ? 0
        : (effectiveMonthlyForFreq > 0 ? Math.ceil((minOrderAmount - effectivePotForBuy) / effectiveMonthlyForFreq) : 0);

    const etfReservedCash = effectivePotForBuy;
    const stocksAvailableCash = Math.max(0, +(totalBrokerCash - Math.min(totalBrokerCash, etfReservedCash)).toFixed(2));

    const cashAllocation = {
        totalBrokerCash: +totalBrokerCash.toFixed(2),
        etfReservedCash: +etfReservedCash.toFixed(2),
        stocksAvailableCash: +stocksAvailableCash.toFixed(2),
        monthlyEtfBudget: requiredMonthlyInvestment,
        dailyEtfRate: +(requiredMonthlyInvestment / 30).toFixed(2),
        etfStartDate: startDateStr,
        daysSinceEtfStart: Math.max(0, Math.floor((now.getTime() - startDt.getTime()) / 86400000)),
        theoreticalEtfPotAccrued: theoreticalAccruedPot,
        actualEtfSpentSinceStart: +actualSpentSinceStart.toFixed(2),
        explanation: canBuyNow
            ? `Pensioen-pot (€${etfReservedCash.toFixed(2)}) heeft de minimumgrens van €${minOrderAmount} bereikt! Koop ${sharesToBuyNow}× WEBN.DE (± €${actualInvestNow.toFixed(2)}).`
            : `Pensioen-pot staat op €${etfReservedCash.toFixed(2)} van het minimum €${minOrderAmount} per order. Nog €${Math.max(0, minOrderAmount - etfReservedCash).toFixed(2)} sparen om transactiekosten te vermijden.`
    };

    const timeline = [];
    if (canBuyNow) {
        const todayStr = now.toISOString().split('T')[0];
        const isMultiGoal = splitBreakdown.length > 1;
        const splitText = isMultiGoal
            ? `Gecombineerde 1× order (voorkomt dubbele kosten): ${splitBreakdown.map(s => `${s.goalName}: ${s.shares}× (€${s.amountEur.toFixed(0)})`).join(' + ')}.`
            : `Maandelijkse pensioen-inleg voor einddoel €${targetAmount.toLocaleString('nl-BE')} over ${yearsToPension}j.`;
        timeline.push({
            id: `pension-buy-WEBN-${todayStr}`,
            source: 'STRATEGY_SIGNAL',
            type: 'BUY_SIGNAL',
            status: 'OPEN_OPPORTUNITY',
            statusBadge: isMultiGoal
                ? `🛡️ Gecombineerde WEBN Aankoop (${splitBreakdown.length} doelen)`
                : `🛡️ Pensioen Aankoop (≥ €${minOrderAmount})`,
            ticker: 'WEBN',
            dbTicker: 'WEBN.DE',
            name: webnStock.name,
            stockId: webnStock.aandeel_id,
            date: todayStr,
            timestamp: now.getTime(),
            signalPrice: currentPrice,
            currentPrice,
            shares: sharesToBuyNow,
            totalAmount: actualInvestNow,
            splitBreakdown,
            note: splitText
        });
    }

    actualTrades.forEach(t => {
        if (t.type === 'ACTUAL_BUY') {
            timeline.push({
                id: t.id,
                source: 'ACTUAL_PORTFOLIO',
                type: 'EXECUTED_BUY',
                status: 'EXECUTED',
                statusBadge: '✅ Gekocht (Pensioen)',
                ticker: 'WEBN',
                dbTicker: 'WEBN.DE',
                name: webnStock.name,
                stockId: webnStock.aandeel_id,
                date: t.date,
                timestamp: new Date(t.purchaseTime).getTime(),
                signalPrice: t.price,
                actualPrice: t.price,
                currentPrice,
                shares: t.quantity,
                totalAmount: t.totalAmount,
                executionDate: t.date,
                isCheaper: t.price <= currentPrice
            });
        }
    });

    const sparklineData = priceRows.slice(-60).map(r => ({
        date: new Date(r.date).toISOString().split('T')[0],
        close: Number(r.closing_price),
        macd: 0,
        signal: 0,
        hist: 0
    }));

    const pensionSummary = {
        ticker: 'WEBN.DE',
        displayTicker: 'WEBN',
        isin: webnStock.isin || 'IE0003XJA0J9',
        name: webnStock.name,
        stockId: webnStock.aandeel_id,
        targetAmount,
        yearsToPension,
        monthsRemaining,
        minOrderAmount,
        currentPrice,
        changePercent,
        lastDate: lastDateStr,
        firstHistoryDate: firstDateObj.toISOString().split('T')[0],
        historicalAnnualReturnPct,
        usedAnnualReturnPct,
        isCustomReturn,
        initialCapital,
        includedStockIds,
        includedHoldingsValueEur,
        actualWebnValue,
        currentStrategyValue,
        actualQty: +actualQty.toFixed(4),
        actualNetInvested: +actualNetInvested.toFixed(2),
        futureValueOfCurrent,
        remainingTargetNeeded: +remainingTargetNeeded.toFixed(2),
        requiredMonthlyInvestment,
        availablePot,
        canBuyNow,
        sharesToBuyNow,
        actualInvestNow,
        monthsPerOrder,
        monthsUntilNextOrder,
        goals: goalsSummary,
        combinedAvailablePot,
        combinedMonthlyInvestment,
        splitBreakdown,
        allUserHoldings,
        otherEtfsToConvert,
        otherEtfsTotalValueEur
    };

    const weBnCard = {
        ticker: 'WEBN',
        dbTicker: webnStock.ticker_symbol,
        name: webnStock.name,
        isin: webnStock.isin || 'IE0003XJA0J9',
        stockId: webnStock.aandeel_id,
        targetWeightPct: 100,
        dailyRate: +(requiredMonthlyInvestment / 30).toFixed(2),
        monthlyBudget: requiredMonthlyInvestment,
        currentPrice,
        changePercent,
        lastDate: lastDateStr,
        availablePot,
        sharesToBuyNow,
        actualInvestNow,
        status: canBuyNow ? 'BUY' : 'ACCUMULATING',
        statusBadge: canBuyNow
            ? `🟢 KOOPKANS WEBN (${sharesToBuyNow}x = €${actualInvestNow.toFixed(2)})`
            : `⏳ Spaarpot €${availablePot.toFixed(2)} / €${minOrderAmount} min.`,
        statusColor: canBuyNow ? 'emerald' : 'amber',
        sparkline: sparklineData,
        actualPortfolio: {
            quantity: actualQty,
            currentValue: currentStrategyValue,
            netInvested: actualNetInvested,
            txCount: actualTrades.length
        }
    };

    return {
        etfMode: 'PENSION_SINGLE_ETF',
        pensionSummary,
        settings: {
            monthlyBudget: requiredMonthlyInvestment,
            dailyTotal: +(requiredMonthlyInvestment / 30).toFixed(2),
            initialPot: 0,
            startDate: startDateStr,
            calculatedAt: new Date().toISOString()
        },
        activeStrategyConfig: {
            strategyId: activeEtfStrategyRecord.strategy_id,
            name: activeEtfStrategyRecord.name || 'Pensioen',
            description: activeEtfStrategyRecord.description,
            etfMode: 'PENSION_SINGLE_ETF',
            fundingMode: userEtfSettings.etf_funding_mode || 'monthly_amount',
            monthlyBudget: requiredMonthlyInvestment,
            allowSelling: 'buy_only',
            activatedAt: userEtfSettings.etf_strategy_activated_at || null
        },
        strategyHistory: etfStrategyHistory,
        cashAllocation,
        summary: {
            totalSignals: timeline.length,
            totalMatched: actualTrades.length,
            cheaperCount: actualTrades.length,
            higherCount: 0,
            totalOpen: canBuyNow ? 1 : 0,
            totalExpired: 0,
            totalPot: availablePot,
            totalMonthlyBudget: requiredMonthlyInvestment,
            totalDailyRate: +(requiredMonthlyInvestment / 30).toFixed(2),
            totalSimulatedValue: currentStrategyValue,
            totalActualPortfolioValue: currentStrategyValue,
            activeBuySignalsCount: canBuyNow ? 1 : 0,
            hasActiveBuySignal: canBuyNow
        },
        etfs: [weBnCard],
        timeline,
        dataFreshness: {
            lastPriceDate: lastDateStr,
            isUpdatedToday: lastDateStr >= now.toISOString().split('T')[0]
        }
    };
};

const calculateEtfStrategyInternal = async (userId = 1, options = {}) => {
    try {
        const pool = await sql.connect(config);

        // Haal persoonlijke ETF strategie-instellingen op van de gebruiker
        let activeEtfStrategyRecord = null;
        let userEtfSettings = {};
        let etfStrategyHistory = [];
        try {
            const uRes = await pool.request()
                .input('userId', sql.Int, userId)
                .query(`
                    SELECT active_etf_strategy_id, ISNULL(etf_funding_mode, 'monthly_amount') AS etf_funding_mode,
                           ISNULL(etf_monthly_budget, 450) AS etf_monthly_budget,
                           ISNULL(etf_allow_selling, 'buy_only') AS etf_allow_selling,
                           etf_strategy_activated_at
                    FROM PF_Users WHERE id = @userId
                `);
            userEtfSettings = uRes.recordset?.[0] || {};
            if (userEtfSettings.active_etf_strategy_id) {
                const sRes = await pool.request()
                    .input('stratId', sql.Int, userEtfSettings.active_etf_strategy_id)
                    .query(`SELECT strategy_id, name, description, parameters_json, performance_summary_json FROM PF_Strategies WHERE strategy_id = @stratId`);
                activeEtfStrategyRecord = sRes.recordset?.[0] || null;
            }
            if (!activeEtfStrategyRecord) {
                const defRes = await pool.request()
                    .query(`SELECT TOP 1 strategy_id, name, description, parameters_json, performance_summary_json FROM PF_Strategies WHERE strategy_type = 'ETF' ORDER BY is_system_default DESC, strategy_id ASC`);
                activeEtfStrategyRecord = defRes.recordset?.[0] || null;
            }
            const hRes = await pool.request()
                .input('userId', sql.Int, userId)
                .query(`SELECT TOP 20 * FROM PF_UserStrategyHistory WHERE user_id = @userId AND strategy_type = 'ETF' ORDER BY changed_at DESC`);
            etfStrategyHistory = hRes.recordset || [];
        } catch (e) {}

        let etfParams = {};
        try {
            if (activeEtfStrategyRecord?.parameters_json) etfParams = JSON.parse(activeEtfStrategyRecord.parameters_json);
        } catch (e) {}

        // Indien de actieve ETF strategie de nieuwe Pensioen-strategie (WEBN) is:
        if (etfParams.etfMode === 'PENSION_SINGLE_ETF' || (activeEtfStrategyRecord?.name || '').toLowerCase() === 'pensioen') {
            return await calculatePensionEtfStrategyInternal(
                pool,
                userId,
                activeEtfStrategyRecord,
                etfParams,
                userEtfSettings,
                etfStrategyHistory,
                options
            );
        }

        const monthlyBudget = parseFloat(options.monthlyBudget || userEtfSettings.etf_monthly_budget || etfParams.monthlyBudget || 450.0);
        const initialPot = parseFloat(options.initialPot || 0.0);
        const startDateStr = options.startDate || etfParams.startDate || '2026-01-01';
        const fastLength = parseInt(options.fastLength || etfParams.macdFast || 30);
        const slowLength = parseInt(options.slowLength || etfParams.macdSlow || 90);
        const signalLength = parseInt(options.signalLength || etfParams.macdSignal || 9);
        const forceRefresh = options.forceRefresh === true;

        const cacheKey = `etf_${userId}_${activeEtfStrategyRecord?.strategy_id || 2}_${monthlyBudget}_${initialPot}_${startDateStr}_${fastLength}_${slowLength}_${signalLength}`;
        if (!forceRefresh) {
            const cached = etfDataCache.get(cacheKey);
            if (cached && (Date.now() - cached.timestamp < ADVISOR_CACHE_TTL_MS)) {
                return cached.data;
            }
            const diskCached = getDiskCache(cacheKey);
            if (diskCached) {
                etfDataCache.set(cacheKey, { timestamp: Date.now(), data: diskCached });
                return diskCached;
            }
        }

        // De 4 ETF's conform specificatie van de gebruiker
        const etfConfigs = [
            { ticker: 'VGWL', dbTicker: 'VGWL.DE', name: 'Vanguard FTSE All-World UCITS ETF', weight: 0.70, stockId: 48, isin: 'IE00B3RBWM25' },
            { ticker: 'VUSA', dbTicker: 'VUSA.DE', name: 'Vanguard S&P 500 UCITS ETF', weight: 0.12, stockId: 49, isin: 'IE00B3XXRP09' },
            { ticker: 'VGWD', dbTicker: 'VGWD.DE', name: 'Vanguard All-World High Dividend', weight: 0.10, stockId: 50, isin: 'IE00B8GKDB10' },
            { ticker: 'SPYM', dbTicker: 'SPYM', name: 'SPDR MSCI Emerging Markets UCITS ETF', weight: 0.08, stockId: 39, isin: 'IE00B469F816' },
        ];

        const dailyTotal = monthlyBudget / 30.0;
        etfConfigs.forEach(etf => {
            etf.dailyRate = +(dailyTotal * etf.weight).toFixed(2);
            etf.monthlyBudget = +(monthlyBudget * etf.weight).toFixed(2);
        });

        // Haal parallel op: holdings, alle werkelijke ETF transacties, actuele cash, en slotkoersen
        const [userHoldingsResult, allEtfTxResult, balanceResult, ...etfPricesResults] = await Promise.all([
            pool.request().input('user_id', sql.Int, userId).query(`
                SELECT 
                    s.aandeel_id,
                    s.ticker_symbol,
                    SUM(CASE WHEN t.transaction_type = 'BUY' THEN t.quantity WHEN t.transaction_type = 'SELL' THEN -t.quantity ELSE 0 END) AS total_quantity,
                    SUM(CASE WHEN t.transaction_type = 'BUY' THEN (t.quantity * t.price) WHEN t.transaction_type = 'SELL' THEN -(t.quantity * t.price) ELSE 0 END) AS net_invested,
                    COUNT(t.id) as tx_count
                FROM PF_transactions t
                JOIN Stocks s ON t.aandeel_id = s.aandeel_id
                WHERE t.user_id = @user_id AND s.aandeel_id IN (48, 49, 50, 39, 56)
                GROUP BY s.aandeel_id, s.ticker_symbol
            `),
            pool.request().input('user_id', sql.Int, userId).query(`
                SELECT 
                    t.id, t.aandeel_id, s.ticker_symbol, s.name, t.transaction_type, 
                    t.quantity, t.price, (t.quantity * t.price) AS total_amount, t.purchase_time
                FROM PF_transactions t
                JOIN Stocks s ON t.aandeel_id = s.aandeel_id
                WHERE t.user_id = @user_id AND s.aandeel_id IN (48, 49, 50, 39, 56)
                ORDER BY t.purchase_time DESC
            `),
            pool.request().input('user_id', sql.Int, userId).query(`
                SELECT SUM(amount) as total
                FROM AvailableBalances ab
                WHERE ab.user_id = @user_id
                  AND ab.update_date = (
                    SELECT MAX(update_date) FROM AvailableBalances ab2 WHERE ab2.user_id = @user_id AND ab2.balance_type_id = ab.balance_type_id
                )
            `),
            ...etfConfigs.map(etf => pool.request().input('stock_id', sql.Int, etf.stockId).query(`
                SELECT closing_price, date 
                FROM DailyClosingPrices 
                WHERE aandeel_id = @stock_id 
                ORDER BY date ASC
            `))
        ]);

        const userHoldingsMap = {};
        userHoldingsResult.recordset.forEach(h => {
            const currentQ = Math.max(0, parseFloat(h.total_quantity) || 0);
            const currentInv = Math.max(0, parseFloat(h.net_invested) || 0);
            const currentTx = parseInt(h.tx_count) || 0;
            const targetId = h.aandeel_id === 56 ? 49 : h.aandeel_id;
            if (!userHoldingsMap[targetId]) {
                userHoldingsMap[targetId] = { quantity: currentQ, netInvested: currentInv, txCount: currentTx };
            } else {
                userHoldingsMap[targetId].quantity += currentQ;
                userHoldingsMap[targetId].netInvested += currentInv;
                userHoldingsMap[targetId].txCount += currentTx;
            }
        });

        // Verwerk werkelijke transacties
        const rawActualTx = allEtfTxResult.recordset || [];
        const actualTrades = rawActualTx.map(tx => {
            const normalizedTicker = tx.ticker_symbol.replace('.DE', '').replace('.AS', '');
            const configEtf = etfConfigs.find(e => e.ticker === normalizedTicker) || { name: tx.name, weight: 0 };
            return {
                id: `act-${tx.id}`,
                txId: tx.id,
                source: 'ACTUAL_PORTFOLIO',
                badge: tx.transaction_type === 'BUY' ? '👤 Werkelijk Gekocht' : '💵 Dividend Ontvangen',
                stockId: tx.aandeel_id,
                ticker: normalizedTicker,
                fullTicker: tx.ticker_symbol,
                name: configEtf.name || tx.name,
                type: tx.transaction_type === 'BUY' ? 'ACTUAL_BUY' : 'DIVIDEND',
                quantity: parseFloat(tx.quantity) || 0,
                price: parseFloat(tx.price) || 0,
                totalAmount: parseFloat(tx.total_amount || (tx.quantity * tx.price)) || 0,
                date: new Date(tx.purchase_time).toISOString().split('T')[0],
                purchaseTime: tx.purchase_time
            };
        });

        // Bereken Cash Reservering & Allocatie
        const totalBrokerCash = balanceResult.recordset[0]?.total || 0;
        const startDate = new Date(startDateStr);
        const now = new Date();
        const daysSinceEtfStart = Math.max(0, (now.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
        const theoreticalEtfPotAccrued = +(daysSinceEtfStart * dailyTotal).toFixed(2);

        let actualEtfSpentSinceStart = 0;
        actualTrades.forEach(tx => {
            if (new Date(tx.purchaseTime) >= startDate && tx.type === 'ACTUAL_BUY') {
                actualEtfSpentSinceStart += tx.totalAmount;
            }
        });
        actualEtfSpentSinceStart = +actualEtfSpentSinceStart.toFixed(2);

        const etfReservedCash = Math.max(0, +(theoreticalEtfPotAccrued - actualEtfSpentSinceStart).toFixed(2));
        const stocksAvailableCash = Math.max(0, +(totalBrokerCash - Math.min(totalBrokerCash, etfReservedCash)).toFixed(2));

        const cashAllocation = {
            totalBrokerCash: +totalBrokerCash.toFixed(2),
            etfReservedCash: +etfReservedCash.toFixed(2),
            stocksAvailableCash: +stocksAvailableCash.toFixed(2),
            monthlyEtfBudget: monthlyBudget,
            dailyEtfRate: +dailyTotal.toFixed(2),
            etfStartDate: startDateStr,
            daysSinceEtfStart: Math.floor(daysSinceEtfStart),
            theoreticalEtfPotAccrued,
            actualEtfSpentSinceStart,
            explanation: `Van de totale cash (€${totalBrokerCash.toFixed(2)}) is €${etfReservedCash.toFixed(2)} gereserveerd voor ETF's (€${dailyTotal.toFixed(2)}/dag sinds ${startDateStr}). Het restant (€${stocksAvailableCash.toFixed(2)}) is direct beschikbaar voor losse aandelen.`
        };

        // Helper EMA
        const calcEMA = (vals, period) => {
            if (!vals || vals.length === 0) return [];
            const k = 2 / (period + 1);
            const ema = [vals[0]];
            for (let i = 1; i < vals.length; i++) {
                ema.push(vals[i] * k + ema[i - 1] * (1 - k));
            }
            return ema;
        };

        const fiveYearsMs = 1826 * 86400000;
        const results = [];
        let totalPotAll = 0;
        let totalSimulatedPortfolioValue = 0;
        let totalActualPortfolioValue = 0;
        const allSimulatedTrades = [];
        let latestPriceDateStr = new Date().toISOString().split('T')[0];

        for (let idx = 0; idx < etfConfigs.length; idx++) {
            const etf = etfConfigs[idx];
            const rows = etfPricesResults[idx]?.recordset || [];

            if (rows.length < slowLength + signalLength) {
                continue;
            }

            const closes = rows.map(r => parseFloat(r.closing_price));
            const dates = rows.map(r => new Date(r.date));
            if (dates.length > 0) {
                const lastRowDate = dates[dates.length - 1].toISOString().split('T')[0];
                if (lastRowDate > latestPriceDateStr || latestPriceDateStr === new Date().toISOString().split('T')[0]) {
                    latestPriceDateStr = lastRowDate;
                }
            }

            const fastEMA = calcEMA(closes, fastLength);
            const slowEMA = calcEMA(closes, slowLength);
            const macd = fastEMA.map((f, i) => f - slowEMA[i]);
            const signal = calcEMA(macd, signalLength);
            const hist = macd.map((m, i) => m - signal[i]);

            // Startpot per ETF (standaard 0 conform specificatie van gebruiker)
            let availablePot = initialPot * etf.weight;
            let totalInvested = 0;
            let sharesOwned = 0;
            let lastTradeSignal = null;
            let lastTradePrice = null;

            const factorArr = [];
            const timeArr = [];
            const tradeLog = [];
            let lastBuyDate = null;

            for (let i = 1; i < rows.length; i++) {
                const t = dates[i];
                const prevT = dates[i - 1];
                const close = closes[i];
                const inWindow = t >= startDate;

                // Dagelijkse pot aangroei
                if (inWindow && prevT) {
                    const elapsedDays = (t.getTime() - prevT.getTime()) / 86400000.0;
                    availablePot += elapsedDays * etf.dailyRate;
                }

                // Crossover detectie
                const buySignal = macd[i] > signal[i] && macd[i - 1] <= signal[i - 1];

                const currentSignalVal = signal[i - 1];
                const currentCloseVal = closes[i - 1];
                const noHistory = lastTradeSignal === null;

                const calc1Buy = 1 + (-currentSignalVal / currentCloseVal) * 4;
                const calc2Buy = noHistory ? 0.0 : (lastTradeSignal - currentSignalVal) / currentCloseVal;
                const rawBuyFactor = calc1Buy + calc2Buy;

                // 5-jaar rolling window update
                factorArr.push(rawBuyFactor);
                timeArr.push(t.getTime());
                while (timeArr.length > 0 && (t.getTime() - timeArr[0]) > fiveYearsMs) {
                    timeArr.shift();
                    factorArr.shift();
                }

                const highestSeenFactor = Math.max(1.0, ...factorArr);
                const normalizedBuyFactor = Math.max(0, rawBuyFactor / highestSeenFactor);
                const potentialInvestment = availablePot * normalizedBuyFactor;
                const sharesToBuy = Math.floor(potentialInvestment / close);
                const actualInvestment = sharesToBuy * close;

                // STRIKT KOPEN: Geen verkoop / geen winstname in deze ETF-strategie!
                if (buySignal && inWindow) {
                    if (sharesToBuy > 0) {
                        totalInvested += actualInvestment;
                        sharesOwned += sharesToBuy;
                        availablePot -= actualInvestment;
                        lastTradeSignal = signal[i - 1];
                        lastTradePrice = closes[i - 1];
                        lastBuyDate = t.toISOString().split('T')[0];

                        const tradeItem = {
                            id: `sim-${etf.ticker}-${lastBuyDate}-${i}`,
                            source: 'ALGORITHM',
                            badge: '🤖 Algoritmisch Signaal',
                            type: 'ALGO_BUY',
                            ticker: etf.ticker,
                            name: etf.name,
                            stockId: etf.stockId,
                            date: lastBuyDate,
                            price: close,
                            shares: sharesToBuy,
                            amount: actualInvestment,
                            pct: +(normalizedBuyFactor * 100).toFixed(1),
                            remainingPot: +availablePot.toFixed(2),
                            sharesOwned
                        };

                        tradeLog.push(tradeItem);
                        allSimulatedTrades.push(tradeItem);
                    }
                }
            }

            // Actuele status (laatste slotkoers bar)
            const lastIdx = rows.length - 1;
            const currentClose = closes[lastIdx];
            const prevClose = closes[lastIdx - 1] || currentClose;
            const changePercent = ((currentClose - prevClose) / prevClose) * 100;

            const curMacd = macd[lastIdx];
            const curSignal = signal[lastIdx];
            const curHist = hist[lastIdx];
            const prevMacd = macd[lastIdx - 1];
            const prevSignal = signal[lastIdx - 1];
            const prevHist = hist[lastIdx - 1] ?? curHist;
            const prev2Hist = hist[lastIdx - 2] ?? prevHist;

            const isBuyCrossoverNow = curMacd > curSignal && prevMacd <= prevSignal;
            const isMacdBullish = curMacd > curSignal;
            const isTurningUpInRed = !isMacdBullish && curHist > prevHist;

            // Tel dagen in rood en bereken exact herstelpercentage richting crossover (geen vaste 35% meer!)
            let daysInRed = 0;
            for (let k = lastIdx; k >= Math.max(0, lastIdx - 90); k--) {
                if (hist[k] < 0) daysInRed++;
                else if (k < lastIdx) break;
            }
            let minHistRecent = curHist;
            for (let k = Math.max(0, lastIdx - 35); k <= lastIdx; k++) {
                if (!isNaN(hist[k]) && hist[k] < minHistRecent) minHistRecent = hist[k];
            }
            const recoveryPct = (curHist < 0 && minHistRecent < 0)
                ? Math.max(2, Math.min(99, Math.round(((curHist - minHistRecent) / Math.abs(minHistRecent)) * 100)))
                : (curHist >= 0 ? 100 : 0);
            const wasRedAndTurningGreen = !isMacdBullish && curHist > prevHist && (prevHist >= prev2Hist || recoveryPct >= 25);

            const curSigVal = signal[lastIdx - 1];
            const curCloseVal = closes[lastIdx - 1];
            const noHistNow = lastTradeSignal === null;
            const c1Buy = 1 + (-curSigVal / curCloseVal) * 4;
            const c2Buy = noHistNow ? 0.0 : (lastTradeSignal - curSigVal) / curCloseVal;
            const rawFactorNow = c1Buy + c2Buy;
            const highestSeenNow = Math.max(1.0, ...factorArr);
            const normFactorNow = Math.max(0, rawFactorNow / highestSeenNow);
            const potInvestNow = availablePot * normFactorNow;
            const sharesToBuyNow = Math.floor(potInvestNow / currentClose);
            const actualInvestNow = sharesToBuyNow * currentClose;

            // Bepaal statusbadge en advies (GEEN winstname/verkoop!)
            let status = 'ACCUMULATING';
            let statusBadge = '⏳ Pot groeit aan (Wachten op dip/crossover)';
            let statusColor = 'blue';

            if (isBuyCrossoverNow) {
                status = 'BUY';
                statusBadge = '🟢 KOOPSIGNAAL (MACD Crossover Vandaag!)';
                statusColor = 'emerald';
            } else if (isMacdBullish) {
                status = 'BULLISH';
                statusBadge = '🟢 Bullish Trend (MACD boven Signal)';
                statusColor = 'indigo';
            } else {
                status = 'ACCUMULATING';
                statusBadge = '⏳ Pot groeit aan (Wachten op crossover)';
                statusColor = 'amber';
            }

            const actualUserHolding = userHoldingsMap[etf.stockId] || { quantity: 0, netInvested: 0, txCount: 0 };
            const actualValue = actualUserHolding.quantity * currentClose;

            totalPotAll += availablePot;
            totalSimulatedPortfolioValue += (sharesOwned * currentClose);
            totalActualPortfolioValue += actualValue;

            // Sparkline & Geschiedenis van MACD (laatste 60 handelsdagen)
            const sparklineData = [];
            const sparkStart = Math.max(0, rows.length - 60);
            for (let s = sparkStart; s < rows.length; s++) {
                sparklineData.push({
                    date: dates[s].toISOString().split('T')[0],
                    close: closes[s],
                    macd: +macd[s].toFixed(3),
                    signal: +signal[s].toFixed(3),
                    hist: +hist[s].toFixed(3)
                });
            }

            results.push({
                ticker: etf.ticker,
                dbTicker: etf.dbTicker,
                name: etf.name,
                isin: etf.isin,
                stockId: etf.stockId,
                targetWeightPct: +(etf.weight * 100).toFixed(0),
                dailyRate: etf.dailyRate,
                monthlyBudget: etf.monthlyBudget,
                
                // Live koers & indicatoren
                currentPrice: currentClose,
                changePercent: +changePercent.toFixed(2),
                lastDate: dates[lastIdx].toISOString().split('T')[0],
                macd: +curMacd.toFixed(4),
                signal: +curSignal.toFixed(4),
                hist: +curHist.toFixed(4),
                macdLine: +curMacd.toFixed(4),
                signalLine: +curSignal.toFixed(4),
                histogram: +curHist.toFixed(4),
                isMacdBullish,
                isBuyCrossoverNow,
                isTurningUpInRed,
                wasRedAndTurningGreen,
                daysInRed,
                recoveryPct,
                
                // Pot & Order Advies
                availablePot: +availablePot.toFixed(2),
                sharesToBuyNow,
                actualInvestNow: +actualInvestNow.toFixed(2),
                potentialInvestment: +potInvestNow.toFixed(2),
                investmentPct: +(normFactorNow * 100).toFixed(1),
                remainingPotAfterBuy: +(availablePot - actualInvestNow).toFixed(2),
                
                // Status
                status,
                statusBadge,
                statusColor,
                lastBuyDate,
                
                // Simulatie historie
                simulatedSharesOwned: sharesOwned,
                simulatedPortfolioValue: +(sharesOwned * currentClose).toFixed(2),
                totalInvestedInSim: +totalInvested.toFixed(2),
                tradeCount: tradeLog.length,
                recentTrades: tradeLog.slice(-8).reverse(),
                sparkline: sparklineData,
                
                // Werkelijke portefeuille van de gebruiker
                actualPortfolio: {
                    quantity: actualUserHolding.quantity,
                    currentValue: +actualValue.toFixed(2),
                    netInvested: actualUserHolding.netInvested,
                    txCount: actualUserHolding.txCount
                }
            });
        }

        // Koppel strategie-signalen aan werkelijke portefeuille transacties (net zoals bij Losse Aandelen)
        const actualBuys = rawActualTx.filter(tx => tx.transaction_type === 'BUY');
        const usedActualTxIds = new Set();
        const matchedTimeline = [];
        let totalMatched = 0;
        let cheaperCount = 0;
        let higherCount = 0;
        let totalOpen = 0;
        let totalExpired = 0;

        // Sorteer alle gegenereerde signalen chronologisch voor correcte toewijzing
        allSimulatedTrades.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        for (const sig of allSimulatedTrades) {
            const sigDate = new Date(sig.date);
            const sigDateStr = sig.date;

            // Zoek de eerste ongebruikte werkelijke kooptransactie van deze ETF op of na de signaaldatum (binnen 45 dagen)
            let matchedTx = null;
            for (const tx of actualBuys) {
                if (usedActualTxIds.has(tx.id)) continue;
                const isMatchingStock = (tx.aandeel_id === sig.stockId) || (sig.stockId === 49 && tx.aandeel_id === 56);
                if (!isMatchingStock) continue;
                const txDate = new Date(tx.purchase_time);
                const daysDiff = (txDate.getTime() - sigDate.getTime()) / (1000 * 3600 * 24);
                if (daysDiff >= -1 && daysDiff <= 45) {
                    matchedTx = tx;
                    usedActualTxIds.add(tx.id);
                    break;
                }
            }

            if (matchedTx) {
                totalMatched++;
                const txPrice = parseFloat(matchedTx.price);
                const priceDiff = txPrice - sig.price;
                const priceDiffPct = sig.price > 0 ? (priceDiff / sig.price) * 100 : 0;
                const isCheaper = txPrice <= sig.price;
                if (isCheaper) cheaperCount++; else higherCount++;

                const txDateStr = new Date(matchedTx.purchase_time).toISOString().split('T')[0];
                const daysBetween = Math.round((new Date(matchedTx.purchase_time).getTime() - sigDate.getTime()) / (1000 * 3600 * 24));

                let comparisonBadge = '';
                let comparisonDetail = '';
                if (Math.abs(priceDiff) < 0.01) {
                    comparisonBadge = '🎯 Exact op Signaal';
                    comparisonDetail = 'Aangekocht exact aan de signaalprijs';
                } else if (isCheaper) {
                    comparisonBadge = `🟢 €${Math.abs(priceDiff).toFixed(2)} (${Math.abs(priceDiffPct).toFixed(1)}%) Voordeliger`;
                    comparisonDetail = `€${Math.abs(priceDiff).toFixed(2)} per aandeel onder de signaalprijs gekocht`;
                } else {
                    comparisonBadge = `🟠 €${priceDiff.toFixed(2)} (+${priceDiffPct.toFixed(1)}%) Boven Signaal`;
                    comparisonDetail = `€${priceDiff.toFixed(2)} per aandeel boven de signaalprijs gekocht`;
                }

                matchedTimeline.push({
                    id: `matched_${sig.id}_${matchedTx.id}`,
                    source: 'ALGO_AND_ACTUAL',
                    type: 'BUY_SIGNAL_EXECUTED',
                    status: 'EXECUTED',
                    statusBadge: '🟢 Uitgevoerd (Aankoop Gekoppeld)',
                    ticker: sig.ticker,
                    name: sig.name,
                    stockId: sig.stockId,
                    date: sigDateStr,
                    executionDate: txDateStr,
                    timestamp: sigDate.getTime(),
                    signalPrice: sig.price,
                    actualPrice: txPrice,
                    priceDiff: +priceDiff.toFixed(2),
                    priceDiffPct: +priceDiffPct.toFixed(1),
                    isCheaper,
                    comparisonBadge,
                    comparisonDetail,
                    shares: matchedTx.quantity,
                    sharesAdvised: sig.shares,
                    totalAmount: +(matchedTx.quantity * txPrice).toFixed(2),
                    amountAdvised: sig.amount,
                    daysBetweenSignalAndBuy: daysBetween,
                    pctOfPot: sig.pct,
                    remainingPot: sig.remainingPot
                });
            } else {
                const now = Date.now();
                const daysOld = (now - sigDate.getTime()) / (1000 * 3600 * 24);
                if (daysOld <= 30) {
                    totalOpen++;
                    matchedTimeline.push({
                        id: `open_${sig.id}`,
                        source: 'ALGORITHM',
                        type: 'BUY_SIGNAL_OPEN',
                        status: 'OPEN_OPPORTUNITY',
                        statusBadge: '🟢 Openstaande Koopkans',
                        ticker: sig.ticker,
                        name: sig.name,
                        stockId: sig.stockId,
                        date: sigDateStr,
                        timestamp: sigDate.getTime(),
                        signalPrice: sig.price,
                        shares: sig.shares,
                        actionShares: sig.shares,
                        totalAmount: sig.amount,
                        amount: sig.amount,
                        isActionRequired: true,
                        pctOfPot: sig.pct,
                        remainingPot: sig.remainingPot
                    });
                } else {
                    totalExpired++;
                    matchedTimeline.push({
                        id: `expired_${sig.id}`,
                        source: 'ALGORITHM',
                        type: 'BUY_SIGNAL_EXPIRED',
                        status: 'EXPIRED',
                        statusBadge: '⚪ Verlopen (Niet Aangekocht)',
                        ticker: sig.ticker,
                        name: sig.name,
                        stockId: sig.stockId,
                        date: sigDateStr,
                        timestamp: sigDate.getTime(),
                        signalPrice: sig.price,
                        shares: sig.shares,
                        totalAmount: sig.amount,
                        amount: sig.amount,
                        isActionRequired: false,
                        expireReason: 'Niet aangekocht binnen koopvenster'
                    });
                }
            }
        }

        // Ook controleren of er VANDAAG een actief koopsignaal is dat nog niet in matchedTimeline zat
        for (const r of results) {
            if (r.isBuyCrossoverNow && r.sharesToBuyNow >= 1) {
                const todayDateStr = r.lastDate || new Date().toISOString().split('T')[0];
                const alreadyExists = matchedTimeline.some(t => t.ticker === r.ticker && t.date === todayDateStr);
                if (!alreadyExists) {
                    totalOpen++;
                    matchedTimeline.push({
                        id: `live_${r.ticker}_${todayDateStr}`,
                        source: 'ALGORITHM',
                        type: 'BUY_SIGNAL_OPEN',
                        status: 'OPEN_OPPORTUNITY',
                        statusBadge: '🟢 Direct Koopsignaal (Vandaag!)',
                        ticker: r.ticker,
                        name: r.name,
                        stockId: r.stockId,
                        date: todayDateStr,
                        timestamp: new Date().getTime(),
                        signalPrice: r.currentPrice,
                        shares: r.sharesToBuyNow,
                        actionShares: r.sharesToBuyNow,
                        totalAmount: r.actualInvestNow,
                        amount: r.actualInvestNow,
                        isActionRequired: true,
                        pctOfPot: r.investmentPct,
                        remainingPot: r.remainingPotAfterBuy
                    });
                }
            }
        }

        // Sorteer finale tijdlijn aflopend op datum (nieuwste eerst)
        matchedTimeline.sort((a, b) => b.timestamp - a.timestamp);

        const activeEtfStrategyConfig = {
            id: activeEtfStrategyRecord?.strategy_id || 2,
            name: activeEtfStrategyRecord?.name || "Arne ETF DCA & MACD Dip-Buy (€450/mnd • 4 Kern-ETF's)",
            strategyType: 'ETF',
            fundingMode: userEtfSettings.etf_funding_mode || 'monthly_amount',
            monthlyBudget,
            allowSelling: userEtfSettings.etf_allow_selling || 'buy_only',
            activatedAt: userEtfSettings.etf_strategy_activated_at || '2026-10-01T09:00:00.000Z',
            description: activeEtfStrategyRecord?.description || "Maandelijkse opbouwpot (€450/mnd = €15/dag) verdeeld over 4 kern-ETF's met MACD Golden Cross onder de 0-lijn en 100% Buy & Hold."
        };

        matchedTimeline.forEach(item => {
            item.strategyId = activeEtfStrategyConfig.id;
            item.strategyName = activeEtfStrategyConfig.name;
            item.strategyType = 'ETF';
            item.isFromOldStrategy = false;
        });

        const responseData = {
            meta: {
                userId,
                monthlyBudget,
                dailyTotal: +dailyTotal.toFixed(2),
                initialPot,
                startDate: startDateStr,
                fastLength,
                slowLength,
                signalLength,
                calculatedAt: new Date().toISOString()
            },
            activeStrategyConfig: activeEtfStrategyConfig,
            strategyHistory: etfStrategyHistory,
            cashAllocation,
            summary: {
                totalSignals: matchedTimeline.length,
                totalMatched,
                cheaperCount,
                higherCount,
                totalOpen,
                totalExpired,
                totalPot: +totalPotAll.toFixed(2),
                totalMonthlyBudget: monthlyBudget,
                totalDailyRate: +dailyTotal.toFixed(2),
                totalSimulatedValue: +totalSimulatedPortfolioValue.toFixed(2),
                totalActualPortfolioValue: +totalActualPortfolioValue.toFixed(2),
                activeBuySignalsCount: totalOpen,
                hasActiveBuySignal: totalOpen > 0
            },
            etfs: results,
            timeline: matchedTimeline,
            dataFreshness: {
                lastPriceDate: latestPriceDateStr,
                isUpdatedToday: latestPriceDateStr >= new Date().toISOString().split('T')[0]
            }
        };

        etfDataCache.set(cacheKey, { timestamp: Date.now(), data: responseData });
        setDiskCache(cacheKey, responseData);
        return responseData;

    } catch (err) {
        console.error('Fout bij berekenen ETF strategie:', err);
        throw err;
    }
};

const getEtfStrategyData = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const data = await calculateEtfStrategyInternal(userId, {
            monthlyBudget: req.query.monthlyBudget,
            initialPot: req.query.initialPot,
            startDate: req.query.startDate,
            fastLength: req.query.fastLength,
            slowLength: req.query.slowLength,
            signalLength: req.query.signalLength,
            targetAmount: req.query.targetAmount,
            yearsToPension: req.query.yearsToPension,
            expectedReturnPct: req.query.expectedReturnPct,
            forceRefresh: req.query.forceRefresh === 'true'
        });
        res.json(data);
    } catch (err) {
        res.status(500).json({ message: 'Fout bij berekenen ETF strategie', error: err.message });
    }
};

// === CRYPTO STRATEGIE ASSISTENT (Arne Crypto MACD 2.0 • BTC, ETH & SOL • Min. €50) ===
// Gebruikt de exacte Pine Script v6 formules voor calc1_buy + calc2_buy en percentage_to_sell = |calc1_sell + calc2_sell| * 100
// met een gesloten Crypto/Coinbase cashpot (standaard €450), 30% basis-tranche, minimumorder €50,
// waarbij ALLEEN Bitcoin (BTC-EUR) actief gekocht wordt en ETH-EUR & SOL-EUR zowel koop- als verkoopsignalen tonen.
const calculateCryptoStrategyInternal = async (userId = 1, options = {}) => {
    try {
        const pool = await sql.connect(config);

        // 1. Haal gekoppelde Crypto strategie op uit PF_Strategies & PF_UserActiveStrategies
        let activeCryptoRecord = null;
        try {
            const sRes = await pool.request()
                .input('userId', sql.Int, userId)
                .query(`
                    SELECT TOP 1 s.strategy_id, s.name, s.description, s.parameters_json, ua.priority_order, ua.monthly_budget
                    FROM PF_Strategies s
                    LEFT JOIN PF_UserActiveStrategies ua ON ua.strategy_id = s.strategy_id AND ua.user_id = @userId
                    WHERE s.strategy_type = 'CRYPTO'
                    ORDER BY CASE WHEN ua.id IS NOT NULL THEN 0 ELSE 1 END, s.strategy_id ASC
                `);
            activeCryptoRecord = sRes.recordset?.[0] || null;
        } catch (e) {}

        let cryptoParams = {};
        try {
            if (activeCryptoRecord?.parameters_json) cryptoParams = JSON.parse(activeCryptoRecord.parameters_json);
        } catch (e) {}

        const fastLength = parseInt(options.fastLength || cryptoParams.macdFast || 30);
        const slowLength = parseInt(options.slowLength || cryptoParams.macdSlow || 90);
        const signalLength = parseInt(options.signalLength || cryptoParams.macdSignal || 9);
        const baseTranchePct = parseFloat(options.baseTranchePct || cryptoParams.baseTranchePct || 30); // 30% van vrije crypto-cash
        const minOrderAmount = parseFloat(options.minOrderAmount || cryptoParams.minOrderAmount || 50); // Min. €50 per order

        // 2. Haal Crypto munten (asset_type_id = 3), hun koersen, gebruikerstransacties en beschikbare Crypto cash (balance_type_id = 6) op
        const [coinsRes, cryptoTxRes, cryptoBalRes] = await Promise.all([
            pool.request().query(`
                SELECT aandeel_id, ticker_symbol, name
                FROM Stocks
                WHERE asset_type_id = 3 OR ticker_symbol IN ('BTC-EUR', 'ETH-EUR', 'SOL-EUR')
                ORDER BY CASE WHEN ticker_symbol LIKE 'BTC%' THEN 1 WHEN ticker_symbol LIKE 'ETH%' THEN 2 ELSE 3 END
            `),
            pool.request().input('userId', sql.Int, userId).query(`
                SELECT t.id, t.aandeel_id, s.ticker_symbol, s.name, t.transaction_type,
                       t.quantity, t.price, (t.quantity * t.price) AS total_amount, t.purchase_time
                FROM PF_transactions t
                JOIN Stocks s ON t.aandeel_id = s.aandeel_id
                WHERE t.user_id = @userId AND (s.asset_type_id = 3 OR s.ticker_symbol IN ('BTC-EUR', 'ETH-EUR', 'SOL-EUR'))
                ORDER BY t.purchase_time ASC
            `),
            pool.request().input('userId', sql.Int, userId).query(`
                SELECT TOP 1 amount
                FROM AvailableBalances
                WHERE user_id = @userId AND balance_type_id = 6
                ORDER BY update_date DESC, balance_id DESC
            `)
        ]);

        const coinsList = coinsRes.recordset || [];
        const userCryptoTxs = cryptoTxRes.recordset || [];
        const availableCryptoCash = cryptoBalRes.recordset?.[0]?.amount !== undefined
            ? Number(cryptoBalRes.recordset[0].amount)
            : Number(activeCryptoRecord?.monthly_budget || cryptoParams.initialCapital || 450);

        // Bereken huidig werkelijk bezit per cryptomunt uit PF_transactions
        const holdingsByStockId = {};
        userCryptoTxs.forEach(tx => {
            if (!holdingsByStockId[tx.aandeel_id]) {
                holdingsByStockId[tx.aandeel_id] = { quantity: 0, netInvested: 0, txCount: 0 };
            }
            const qty = Number(tx.quantity || 0);
            const amt = Number(tx.total_amount || 0);
            if (tx.transaction_type === 'BUY') {
                holdingsByStockId[tx.aandeel_id].quantity += qty;
                holdingsByStockId[tx.aandeel_id].netInvested += amt;
                holdingsByStockId[tx.aandeel_id].txCount += 1;
            } else if (tx.transaction_type === 'SELL') {
                holdingsByStockId[tx.aandeel_id].quantity = Math.max(0, holdingsByStockId[tx.aandeel_id].quantity - qty);
                holdingsByStockId[tx.aandeel_id].netInvested = Math.max(0, holdingsByStockId[tx.aandeel_id].netInvested - amt);
                holdingsByStockId[tx.aandeel_id].txCount += 1;
            }
        });

        const calcEMA = (vals, period) => {
            if (!vals || vals.length === 0) return [];
            const k = 2 / (period + 1);
            const ema = [vals[0]];
            for (let i = 1; i < vals.length; i++) {
                ema.push(vals[i] * k + ema[i - 1] * (1 - k));
            }
            return ema;
        };

        // Helper om koopbedrag te berekenen met 30% vrije cash * multiplier en €50 ondergrens
        const calcBuyOrderWithFloor = (cashPot, multiplier) => {
            if (cashPot < minOrderAmount) {
                return { orderEur: 0, remainingCash: cashPot, skippedUnderMin: true };
            }
            const baseAmt = cashPot * (baseTranchePct / 100);
            const rawAmt = baseAmt * Math.max(0.25, multiplier);
            let orderEur = Math.max(minOrderAmount, Math.min(cashPot, rawAmt));
            // Als er minder dan €50 restcash overblijft, voeg het restje toe zodat er geen onbruikbare kruimels achterblijven
            if ((cashPot - orderEur) > 0 && (cashPot - orderEur) < minOrderAmount) {
                orderEur = cashPot;
            }
            orderEur = +orderEur.toFixed(2);
            return {
                orderEur,
                remainingCash: +(cashPot - orderEur).toFixed(2),
                skippedUnderMin: false
            };
        };

        const coinsResults = [];
        const allSignals = [];
        let latestPriceDateStr = '2020-01-01';

        for (const coin of coinsList) {
            const pricesRes = await pool.request()
                .input('sid', sql.Int, coin.aandeel_id)
                .query('SELECT closing_price, date FROM DailyClosingPrices WHERE aandeel_id = @sid ORDER BY date ASC');

            const rows = pricesRes.recordset || [];
            if (rows.length < slowLength + signalLength) continue;

            const closes = rows.map(r => Number(r.closing_price));
            const dates = rows.map(r => new Date(r.date));
            const lastRowDateStr = dates[dates.length - 1].toISOString().split('T')[0];
            if (lastRowDateStr > latestPriceDateStr) latestPriceDateStr = lastRowDateStr;

            const fastEMA = calcEMA(closes, fastLength);
            const slowEMA = calcEMA(closes, slowLength);
            const macd = fastEMA.map((f, i) => f - slowEMA[i]);
            const signal = calcEMA(macd, signalLength);
            const hist = macd.map((m, i) => m - signal[i]);

            const isPrimaryBuy = coin.ticker_symbol.toUpperCase().startsWith('BTC');

            // Simuleer de Pine Script v6 state over de tijd (vanaf 2024-01-01 voor relevante tijdlijnmeldingen)
            let simCash = availableCryptoCash;
            let simShares = holdingsByStockId[coin.aandeel_id]?.quantity || 0;
            let lastTradeSignal = null;
            let lastTradePrice = null;

            for (let i = slowLength; i < rows.length; i++) {
                const dStr = dates[i].toISOString().split('T')[0];
                const close = closes[i];
                const currentSignalVal = signal[i - 1];
                const currentCloseVal = closes[i - 1];
                const noHistory = lastTradeSignal === null;

                // Pine Script v6 Buy & Sell formules
                const calc1Buy = 1 + (-currentSignalVal / currentCloseVal) * 4;
                const calc2Buy = noHistory ? 0.0 : (lastTradeSignal - currentSignalVal) / currentCloseVal;
                const buyMultiplier = Math.max(0.25, calc1Buy + calc2Buy);

                const calc1Sell = 1 * (-currentSignalVal / currentCloseVal);
                const calc2Sell = noHistory ? 0.0 : (lastTradeSignal - currentSignalVal) / currentCloseVal;
                const percentageToSell = Math.max(0, Math.min(100, Math.abs(calc1Sell + calc2Sell) * 100));

                const buyTrigger = currentSignalVal < 0 && hist[i] > 0 && hist[i - 1] <= 0;
                const sellTrigger = currentSignalVal > 0 && hist[i] < 0 && hist[i - 1] >= 0;

                if (buyTrigger) {
                    const { orderEur, remainingCash, skippedUnderMin } = calcBuyOrderWithFloor(availableCryptoCash, buyMultiplier);
                    const sharesAdvised = close > 0 ? +(orderEur / close).toFixed(6) : 0;

                    if (dStr >= '2024-01-01') {
                        allSignals.push({
                            id: `crypto-buy-${coin.ticker_symbol}-${dStr}`,
                            signalType: 'BUY',
                            isPrimaryBuy,
                            stockId: coin.aandeel_id,
                            ticker: coin.ticker_symbol,
                            name: coin.name,
                            date: dStr,
                            timestamp: dates[i].getTime(),
                            price: close,
                            signalVal: +currentSignalVal.toFixed(2),
                            buyMultiplier: +buyMultiplier.toFixed(2),
                            orderEur: isPrimaryBuy ? orderEur : +(Math.max(minOrderAmount, (availableCryptoCash * (baseTranchePct / 100)) * buyMultiplier)).toFixed(2),
                            shares: isPrimaryBuy ? sharesAdvised : +((Math.max(minOrderAmount, (availableCryptoCash * (baseTranchePct / 100)) * buyMultiplier)) / close).toFixed(5),
                            remainingCash,
                            skippedUnderMin
                        });
                    }
                    lastTradeSignal = currentSignalVal;
                    lastTradePrice = currentCloseVal;
                } else if (sellTrigger) {
                    const userOwnedQty = holdingsByStockId[coin.aandeel_id]?.quantity || 0;
                    const refPositionValue = userOwnedQty > 0 ? (userOwnedQty * close) : availableCryptoCash;
                    const rawSellEur = +(refPositionValue * (percentageToSell / 100)).toFixed(2);
                    const isBelowMinSell = rawSellEur < minOrderAmount;
                    const sharesToSell = close > 0 ? +(rawSellEur / close).toFixed(6) : 0;

                    if (dStr >= '2024-01-01') {
                        allSignals.push({
                            id: `crypto-sell-${coin.ticker_symbol}-${dStr}`,
                            signalType: 'SELL',
                            isPrimaryBuy,
                            stockId: coin.aandeel_id,
                            ticker: coin.ticker_symbol,
                            name: coin.name,
                            date: dStr,
                            timestamp: dates[i].getTime(),
                            price: close,
                            signalVal: +currentSignalVal.toFixed(2),
                            percentageToSell: +percentageToSell.toFixed(1),
                            orderEur: rawSellEur,
                            shares: sharesToSell,
                            userOwnedQty,
                            isBelowMinSell
                        });
                    }
                    lastTradeSignal = currentSignalVal;
                    lastTradePrice = currentCloseVal;
                }
            }

            // Live status op de allerlaatste dag
            const lastIdx = rows.length - 1;
            const currentClose = closes[lastIdx];
            const prevClose = closes[lastIdx - 1] || currentClose;
            const changePct = prevClose > 0 ? ((currentClose - prevClose) / prevClose) * 100 : 0;

            const curMacd = macd[lastIdx];
            const curSignal = signal[lastIdx];
            const curHist = hist[lastIdx];
            const prevHist = hist[lastIdx - 1] || 0;

            const curSigVal = signal[lastIdx - 1];
            const curCloseVal = closes[lastIdx - 1];
            const noHistNow = lastTradeSignal === null;
            const c1BuyNow = 1 + (-curSigVal / curCloseVal) * 4;
            const c2BuyNow = noHistNow ? 0.0 : (lastTradeSignal - curSigVal) / curCloseVal;
            const liveBuyMultiplier = Math.max(0.25, c1BuyNow + c2BuyNow);

            const c1SellNow = 1 * (-curSigVal / curCloseVal);
            const c2SellNow = noHistNow ? 0.0 : (lastTradeSignal - curSigVal) / curCloseVal;
            const liveSellPct = Math.max(0, Math.min(100, Math.abs(c1SellNow + c2SellNow) * 100));

            const { orderEur: liveBuyOrderEur, remainingCash: liveRemCash } = calcBuyOrderWithFloor(availableCryptoCash, liveBuyMultiplier);
            const liveBuyShares = currentClose > 0 ? +(liveBuyOrderEur / currentClose).toFixed(6) : 0;

            // Bereken MACD voortgang richting crossover onder de 0-lijn
            const isUnderZero = curSignal < 0;
            const isMacdBullish = curMacd > curSignal;
            const isBuyCrossoverNow = isUnderZero && curHist > 0 && prevHist <= 0;
            const isSellCrossunderNow = curSignal > 0 && curHist < 0 && prevHist >= 0;
            const isTurningUpInRed = !isMacdBullish && curHist > prevHist;

            // Bereken recovery % richting 0-histogram
            let recoveryPct = 0;
            if (isMacdBullish) {
                recoveryPct = 100;
            } else {
                const recentHists = hist.slice(Math.max(0, lastIdx - 60), lastIdx + 1).filter(h => h < 0);
                const deepestHist = recentHists.length > 0 ? Math.min(...recentHists) : curHist;
                if (deepestHist < 0) {
                    recoveryPct = Math.round(Math.max(5, Math.min(99, (1 - (curHist / deepestHist)) * 100)));
                }
            }

            const ownedInfo = holdingsByStockId[coin.aandeel_id] || { quantity: 0, netInvested: 0, txCount: 0 };

            // Laatste 60 dagen MACD verloop voor Crypto Koopkans-Radar grafiek
            const historySeries = [];
            const histStart = Math.max(0, rows.length - 60);
            for (let s = histStart; s < rows.length; s++) {
                historySeries.push({
                    date: dates[s].toISOString().split('T')[0],
                    close: +closes[s].toFixed(2),
                    macd: +macd[s].toFixed(2),
                    signal: +signal[s].toFixed(2),
                    hist: +hist[s].toFixed(2)
                });
            }

            coinsResults.push({
                stockId: coin.aandeel_id,
                ticker: coin.ticker_symbol,
                name: coin.name,
                isPrimaryBuy,
                currentPrice: currentClose,
                changePercent: +changePct.toFixed(2),
                lastDate: lastRowDateStr,
                macdLine: +curMacd.toFixed(2),
                signalLine: +curSignal.toFixed(2),
                histogram: +curHist.toFixed(2),
                isUnderZero,
                isMacdBullish,
                isBuyCrossoverNow,
                isSellCrossunderNow,
                isTurningUpInRed,
                recoveryPct,
                liveBuyMultiplier: +liveBuyMultiplier.toFixed(2),
                liveSellPct: +liveSellPct.toFixed(1),
                liveBuyOrderEur,
                liveBuyShares,
                liveRemainingCash: liveRemCash,
                ownedShares: ownedInfo.quantity,
                ownedValueEur: +(ownedInfo.quantity * currentClose).toFixed(2),
                historySeries
            });
        }

        // 3. Bouw de Tijdlijn / Meldingen voor Strategie Assistent (inclusief 1-op-1 matching met transacties)
        const stratName = activeCryptoRecord?.name || 'Arne Crypto MACD 2.0 (Enkel BTC Kopen • Min. €50)';
        const stratId = activeCryptoRecord?.strategy_id || 3;
        const usedTxIds = new Set();
        const timeline = [];

        allSignals.sort((a, b) => a.timestamp - b.timestamp);

        for (const sig of allSignals) {
            const sigDate = new Date(sig.date);
            const nowMs = Date.now();
            const daysOld = (nowMs - sigDate.getTime()) / (1000 * 3600 * 24);

            // Check of er een werkelijke transactie in PF_transactions aan gekoppeld kan worden
            let matchedTx = null;
            for (const tx of userCryptoTxs) {
                if (usedTxIds.has(tx.id)) continue;
                if (tx.aandeel_id !== sig.stockId) continue;
                if (tx.transaction_type !== sig.signalType) continue;
                const txDate = new Date(tx.purchase_time);
                const diffDays = (txDate.getTime() - sigDate.getTime()) / (1000 * 3600 * 24);
                if (diffDays >= -1 && diffDays <= 45) {
                    matchedTx = tx;
                    usedTxIds.add(tx.id);
                    break;
                }
            }

            if (matchedTx) {
                const txPrice = Number(matchedTx.price);
                const priceDiff = txPrice - sig.price;
                const priceDiffPct = sig.price > 0 ? (priceDiff / sig.price) * 100 : 0;
                const isCheaper = sig.signalType === 'BUY' ? txPrice <= sig.price : txPrice >= sig.price;

                timeline.push({
                    id: `matched_${sig.id}_${matchedTx.id}`,
                    strategyId: stratId,
                    strategyName: stratName,
                    strategyType: 'CRYPTO',
                    signalType: sig.signalType,
                    isPrimaryBuy: sig.isPrimaryBuy,
                    status: sig.signalType === 'SELL' ? 'EXECUTED_SELL' : 'EXECUTED',
                    statusBadge: sig.signalType === 'SELL' ? '✅ Verkocht (Gekoppeld)' : '✅ Gekocht (Gekoppeld)',
                    ticker: sig.ticker,
                    name: sig.name,
                    stockId: sig.stockId,
                    date: sig.date,
                    executionDate: new Date(matchedTx.purchase_time).toISOString().split('T')[0],
                    timestamp: sig.timestamp,
                    signalPrice: sig.price,
                    actualPrice: txPrice,
                    priceDiff: +priceDiff.toFixed(2),
                    priceDiffPct: +priceDiffPct.toFixed(1),
                    isCheaper,
                    shares: Number(matchedTx.quantity),
                    totalAmount: +Number(matchedTx.total_amount).toFixed(2),
                    buyMultiplier: sig.buyMultiplier,
                    percentageToSell: sig.percentageToSell,
                    note: sig.signalType === 'SELL'
                        ? `MACD Verkoop uitgevoerd (${sig.percentageToSell}% advies)`
                        : `MACD Aankoop uitgevoerd (factor ${sig.buyMultiplier}x)`
                });
            } else if (sig.signalType === 'BUY') {
                const isRecent = daysOld <= 30;
                if (!sig.isPrimaryBuy) {
                    // ETH-EUR & SOL-EUR koopsignalen: wel tonen, maar niet actief kopen (focus op Bitcoin)
                    timeline.push({
                        id: sig.id,
                        strategyId: stratId,
                        strategyName: stratName,
                        strategyType: 'CRYPTO',
                        signalType: 'BUY',
                        isPrimaryBuy: false,
                        status: 'UNDER_SUPERVISION',
                        statusBadge: 'ℹ️ Koopsignaal (Enkel BTC kopen)',
                        ticker: sig.ticker,
                        name: sig.name,
                        stockId: sig.stockId,
                        date: sig.date,
                        timestamp: sig.timestamp,
                        signalPrice: sig.price,
                        shares: sig.shares,
                        totalAmount: sig.orderEur,
                        buyMultiplier: sig.buyMultiplier,
                        isActionRequired: false,
                        note: `MACD onder 0 draaide groen (factor ${sig.buyMultiplier}x = €${sig.orderEur}). Informatief signaal: jouw €${availableCryptoCash} pot is gereserveerd voor Bitcoin.`
                    });
                } else if (isRecent) {
                    timeline.push({
                        id: sig.id,
                        strategyId: stratId,
                        strategyName: stratName,
                        strategyType: 'CRYPTO',
                        signalType: 'BUY',
                        isPrimaryBuy: true,
                        status: sig.skippedUnderMin ? 'UNDER_SUPERVISION' : 'OPEN_OPPORTUNITY',
                        statusBadge: sig.skippedUnderMin ? '⚠️ Cash < €50' : '🟢 Koopkans (Bitcoin)',
                        ticker: sig.ticker,
                        name: sig.name,
                        stockId: sig.stockId,
                        date: sig.date,
                        timestamp: sig.timestamp,
                        signalPrice: sig.price,
                        shares: sig.shares,
                        totalAmount: sig.orderEur,
                        buyMultiplier: sig.buyMultiplier,
                        remainingPot: sig.remainingCash,
                        isActionRequired: !sig.skippedUnderMin,
                        note: sig.skippedUnderMin
                            ? `Beschikbare crypto-cash (€${availableCryptoCash}) is lager dan de €50 minimumorder.`
                            : `MACD < 0 Golden Cross (dieptefactor ${sig.buyMultiplier}x op 30% van €${availableCryptoCash} vrije cash, min. €50). Restant cash na aankoop: €${sig.remainingCash}.`
                    });
                } else {
                    timeline.push({
                        id: sig.id,
                        strategyId: stratId,
                        strategyName: stratName,
                        strategyType: 'CRYPTO',
                        signalType: 'BUY',
                        isPrimaryBuy: true,
                        status: 'EXPIRED',
                        statusBadge: '⚪ Verlopen Koopsignaal',
                        ticker: sig.ticker,
                        name: sig.name,
                        stockId: sig.stockId,
                        date: sig.date,
                        timestamp: sig.timestamp,
                        signalPrice: sig.price,
                        shares: sig.shares,
                        totalAmount: sig.orderEur,
                        buyMultiplier: sig.buyMultiplier,
                        isActionRequired: false,
                        note: `Historisch Bitcoin MACD koopsignaal (factor ${sig.buyMultiplier}x • advies was €${sig.orderEur}).`
                    });
                }
            } else if (sig.signalType === 'SELL') {
                const isRecent = daysOld <= 30;
                const hasPosition = sig.userOwnedQty > 0;
                const isActionableSell = isRecent && hasPosition && !sig.isBelowMinSell;

                timeline.push({
                    id: sig.id,
                    strategyId: stratId,
                    strategyName: stratName,
                    strategyType: 'CRYPTO',
                    signalType: 'SELL',
                    isPrimaryBuy: sig.isPrimaryBuy,
                    status: isActionableSell ? 'OPEN_SELL_ORDER' : sig.isBelowMinSell ? 'SKIPPED_SMALL_SELL' : 'EXPIRED',
                    statusBadge: isActionableSell
                        ? `🔴 Verkoop ${sig.percentageToSell}%`
                        : !hasPosition
                        ? `📉 Verkoopsignaal (${sig.percentageToSell}%)`
                        : `🟡 Verkoop < €50 (${sig.percentageToSell}%)`,
                    ticker: sig.ticker,
                    name: sig.name,
                    stockId: sig.stockId,
                    date: sig.date,
                    timestamp: sig.timestamp,
                    signalPrice: sig.price,
                    shares: sig.shares,
                    totalAmount: sig.orderEur,
                    percentageToSell: sig.percentageToSell,
                    isActionRequired: isActionableSell,
                    note: isActionableSell
                        ? `MACD > 0 Crossunder: Verkoop ${sig.percentageToSell}% van je ${sig.ticker} positie (€${sig.orderEur} vloeit terug naar je Coinbase cashpot).`
                        : !hasPosition
                        ? `MACD > 0 Crossunder: Strategie berekende ${sig.percentageToSell}% winstname op ${sig.ticker} (voeg je bezit toe onder Coinbase om exacte verkoop-euro's te berekenen).`
                        : `Berekende deelverkoop (${sig.percentageToSell}% = €${sig.orderEur}) is kleiner dan de €50 minimumgrens.`
                });
            }
        }

        timeline.sort((a, b) => b.timestamp - a.timestamp);

        return {
            activeStrategyConfig: {
                id: stratId,
                name: stratName,
                strategyType: 'CRYPTO',
                availableCryptoCash,
                baseTranchePct,
                minOrderAmount,
                fastLength,
                slowLength,
                signalLength
            },
            coins: coinsResults,
            timeline,
            dataFreshness: {
                lastPriceDate: latestPriceDateStr,
                isUpdatedToday: latestPriceDateStr >= new Date().toISOString().split('T')[0]
            }
        };
    } catch (err) {
        console.error('Fout bij berekenen Crypto strategie:', err);
        throw err;
    }
};

const getCryptoStrategyData = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const data = await calculateCryptoStrategyInternal(userId, {
            baseTranchePct: req.query.baseTranchePct,
            minOrderAmount: req.query.minOrderAmount,
            fastLength: req.query.fastLength,
            slowLength: req.query.slowLength,
            signalLength: req.query.signalLength,
            forceRefresh: req.query.forceRefresh === 'true'
        });
        res.json(data);
    } catch (err) {
        res.status(500).json({ message: 'Fout bij berekenen Crypto strategie', error: err.message });
    }
};

const getDataStatus = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const pool = await sql.connect(config);
        const result = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                SELECT 
                    (SELECT MAX(last_updated_at) FROM MACDValues) as last_macd_update,
                    (SELECT MAX(date) FROM DailyClosingPrices) as last_price_date,
                    (SELECT MAX(last_updated_at) FROM DailyClosingPrices) as last_price_sync_at,
                    (SELECT MAX(updated_at) FROM stock_calculations) as last_calc_update,
                    (SELECT MAX(date) FROM DailyExchangeRates WHERE currency_pair = 'EURUSD') as last_fx_date,
                    (SELECT MAX(last_updated_at) FROM DailyExchangeRates WHERE currency_pair = 'EURUSD') as last_fx_sync_at,
                    (SELECT TOP 1 rate FROM DailyExchangeRates WHERE currency_pair = 'EURUSD' ORDER BY date DESC) as last_fx_rate,
                    (SELECT MAX(date) FROM DailyPortfolioValue) as last_portfolio_value_date,
                    (SELECT TOP 1 last_sync_date FROM UserBrokerCredentials WHERE user_id = @userId AND LOWER(broker_name) = 'etoro') as last_etoro_sync_at,
                    (SELECT TOP 1 sync_status FROM UserBrokerCredentials WHERE user_id = @userId AND LOWER(broker_name) = 'etoro') as etoro_sync_status,
                    (SELECT TOP 1 cash_balance FROM UserBrokerCredentials WHERE user_id = @userId AND LOWER(broker_name) = 'etoro') as etoro_cash_usd
            `);
        const row = result.recordset[0] || {};
        const todayStr = new Date().toISOString().split('T')[0];
        const lastMacdUpdate = row.last_macd_update ? new Date(row.last_macd_update) : null;
        const lastPriceSyncAt = row.last_price_sync_at ? new Date(row.last_price_sync_at) : null;
        const lastPriceDate = row.last_price_date ? (row.last_price_date instanceof Date ? row.last_price_date.toISOString().split('T')[0] : String(row.last_price_date).split('T')[0]) : null;
        const lastCalcUpdate = row.last_calc_update ? new Date(row.last_calc_update) : null;
        const lastFxDate = row.last_fx_date ? (row.last_fx_date instanceof Date ? row.last_fx_date.toISOString().split('T')[0] : String(row.last_fx_date).split('T')[0]) : null;
        const lastFxSyncAt = row.last_fx_sync_at ? new Date(row.last_fx_sync_at) : null;
        const lastPortfolioValueDate = row.last_portfolio_value_date ? (row.last_portfolio_value_date instanceof Date ? row.last_portfolio_value_date.toISOString().split('T')[0] : String(row.last_portfolio_value_date).split('T')[0]) : null;
        const lastEtoroSyncAt = row.last_etoro_sync_at ? new Date(row.last_etoro_sync_at) : null;

        const latestSyncTimestamp = lastPriceSyncAt && lastMacdUpdate
            ? (lastPriceSyncAt > lastMacdUpdate ? lastPriceSyncAt : lastMacdUpdate)
            : (lastPriceSyncAt || lastMacdUpdate);

        const isUpdatedToday = (latestSyncTimestamp && latestSyncTimestamp.toISOString().split('T')[0] === todayStr) || (lastPriceDate && lastPriceDate >= todayStr);

        let isSyncRunning = false;
        try {
            const watchlistController = require('./watchlistController');
            if (watchlistController.getIsSyncRunning) {
                isSyncRunning = watchlistController.getIsSyncRunning();
            }
        } catch (e) {
            // ignore
        }

        const uptimeSec = Math.floor(process.uptime());
        const nextAutoSyncInSeconds = uptimeSec < 180
            ? (180 - uptimeSec)
            : (1800 - ((uptimeSec - 180) % 1800));

        res.json({
            isUpdatedToday,
            isSyncRunning,
            nextAutoSyncInSeconds,
            uptimeSeconds: uptimeSec,
            lastPriceDate,
            lastPriceSyncAt,
            lastMacdUpdate,
            lastCalcUpdate,
            lastFxDate,
            lastFxSyncAt,
            lastFxRate: row.last_fx_rate ? Number(row.last_fx_rate) : null,
            lastPortfolioValueDate,
            lastEtoroSyncAt,
            etoroSyncStatus: row.etoro_sync_status || null,
            etoroCashUsd: row.etoro_cash_usd !== null && row.etoro_cash_usd !== undefined ? Number(row.etoro_cash_usd) : null,
            formattedLastUpdate: latestSyncTimestamp
                ? latestSyncTimestamp.toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                : (lastPriceDate || 'Onbekend')
        });
    } catch (err) {
        console.error('Fout bij ophalen data status:', err.message);
        res.status(500).json({ message: 'Fout bij ophalen data status.' });
    }
};

const getBaselinePrices2025 = async (req, res) => {
    try {
        const pool = await sql.connect(config);
        const result = await pool.request().query(`
            SELECT s.aandeel_id, s.ticker_symbol, p.closing_price, er.rate as fx_rate
            FROM Stocks s
            OUTER APPLY (
                SELECT TOP 1 closing_price FROM DailyClosingPrices 
                WHERE aandeel_id = s.aandeel_id AND date <= '2025-12-31' 
                ORDER BY date DESC
            ) p
            OUTER APPLY (
                SELECT TOP 1 rate FROM DailyExchangeRates 
                WHERE currency_pair = 'EURUSD' AND date <= '2025-12-31' 
                ORDER BY date DESC
            ) er
            WHERE s.aandeel_id IN (SELECT DISTINCT aandeel_id FROM PF_transactions WHERE aandeel_id IS NOT NULL)
        `);

        const baselineMap = {};
        result.recordset.forEach(r => {
            const entry = {
                price: r.closing_price,
                fx_rate: r.fx_rate || 1.1746
            };
            if (r.aandeel_id) baselineMap[r.aandeel_id] = entry;
            if (r.ticker_symbol) baselineMap[r.ticker_symbol] = entry;
        });

        res.json(baselineMap);
    } catch (err) {
        console.error('Fout bij ophalen 2025 ijkprijzen:', err.message);
        res.status(500).json({ message: 'Fout bij ophalen 2025 ijkprijzen.' });
    }
};

// ============================================================================
// VIRTUELE STRATEGIE SUB-PORTFOLIO'S & TRANSACTIE-VERDELING (WEBN Multi-Doel)
// ============================================================================
const getStrategyPortfolios = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const pool = await sql.connect(config);

        const [activeRes, txRes, allocRes, fxRes] = await Promise.all([
            pool.request()
                .input('userId', sql.Int, userId)
                .query(`
                    SELECT ua.id AS active_entry_id, ua.strategy_id, ua.priority_order, ua.custom_config_json,
                           ISNULL(s.name, 'Doel zonder strategie') AS strategy_name, ISNULL(s.strategy_type, 'GOAL_ONLY') AS strategy_type
                    FROM PF_UserActiveStrategies ua
                    LEFT JOIN PF_Strategies s ON ua.strategy_id = s.strategy_id
                    WHERE ua.user_id = @userId
                    ORDER BY ua.priority_order ASC, ua.id ASC
                `),
            pool.request()
                .input('userId', sql.Int, userId)
                .query(`
                    SELECT t.id, t.aandeel_id, s.ticker_symbol, s.name, s.isin, s.asset_type_id,
                           t.transaction_type, t.quantity, t.price, t.currency, t.exchange_rate, t.purchase_time,
                           (SELECT TOP 1 closing_price FROM DailyClosingPrices p WHERE p.aandeel_id = t.aandeel_id ORDER BY p.date DESC) AS last_price
                    FROM PF_transactions t
                    INNER JOIN Stocks s ON t.aandeel_id = s.aandeel_id
                    WHERE t.user_id = @userId AND t.transaction_type IN ('BUY', 'SELL')
                    ORDER BY t.purchase_time ASC
                `),
            pool.request()
                .input('userId', sql.Int, userId)
                .query(`SELECT allocation_id, transaction_id, active_entry_id, allocated_shares, allocated_amount_eur FROM PF_TransactionStrategyAllocations WHERE user_id = @userId`)
                .catch(() => ({ recordset: [] })),
            pool.request().query(`SELECT TOP 1 rate FROM DailyExchangeRates WHERE currency_pair = 'EURUSD' ORDER BY date DESC`)
        ]);

        const fxRate = Number(fxRes.recordset?.[0]?.rate || 1.08) || 1.08;
        const activeRows = activeRes.recordset || [];
        const transactions = txRes.recordset || [];
        const allocations = allocRes.recordset || [];

        const allocsByTxId = new Map();
        allocations.forEach(a => {
            if (!allocsByTxId.has(a.transaction_id)) allocsByTxId.set(a.transaction_id, []);
            allocsByTxId.get(a.transaction_id).push(a);
        });

        const subPortfolioMap = new Map();
        activeRows.forEach(r => {
            let cfg = {};
            try { if (r.custom_config_json) cfg = JSON.parse(r.custom_config_json); } catch (e) {}
            subPortfolioMap.set(r.active_entry_id, {
                activeEntryId: r.active_entry_id,
                strategyId: r.strategy_id,
                name: cfg.goalName || r.strategy_name,
                strategyType: (r.strategy_type || 'STOCKS').toUpperCase(),
                priorityOrder: r.priority_order,
                holdingsMap: new Map(),
                currentValueEur: 0,
                investedEur: 0
            });
        });

        const primaryEtfEntry = activeRows.find(r => (r.strategy_type || '').toUpperCase() === 'ETF');
        const primaryStockEntry = activeRows.find(r => (r.strategy_type || '').toUpperCase() === 'STOCKS');
        const primaryCryptoEntry = activeRows.find(r => (r.strategy_type || '').toUpperCase() === 'CRYPTO');

        const otherEtfsMap = new Map();

        const addToHoldingsMap = (mapObj, tx, sharesDelta, amountEurDelta) => {
            if (!mapObj.has(tx.aandeel_id)) {
                const rawPrice = Number(tx.last_price || tx.price || 0);
                const priceEur = String(tx.currency || 'EUR').toUpperCase() === 'USD' ? (rawPrice / fxRate) : rawPrice;
                mapObj.set(tx.aandeel_id, {
                    stockId: tx.aandeel_id,
                    ticker: tx.ticker_symbol,
                    name: tx.name,
                    isin: tx.isin,
                    assetTypeId: tx.asset_type_id,
                    quantity: 0,
                    investedEur: 0,
                    currentPriceEur: +priceEur.toFixed(4)
                });
            }
            const h = mapObj.get(tx.aandeel_id);
            h.quantity += sharesDelta;
            h.investedEur += amountEurDelta;
        };

        for (const tx of transactions) {
            const sign = tx.transaction_type === 'SELL' ? -1 : 1;
            const rawAmt = Number(tx.quantity || 0) * Number(tx.price || 0);
            const amtEur = String(tx.currency || 'EUR').toUpperCase() === 'USD' ? (rawAmt / fxRate) : rawAmt;
            const txAllocs = allocsByTxId.get(tx.id);

            if (txAllocs && txAllocs.length > 0) {
                for (const al of txAllocs) {
                    const targetSub = subPortfolioMap.get(al.active_entry_id);
                    if (targetSub) {
                        addToHoldingsMap(
                            targetSub.holdingsMap,
                            tx,
                            sign * Number(al.allocated_shares || 0),
                            sign * Number(al.allocated_amount_eur || amtEur)
                        );
                    }
                }
            } else {
                const isWebn = String(tx.ticker_symbol || '').toUpperCase().startsWith('WEBN') || tx.isin === 'IE0003XJA0J9';
                const isCrypto = Number(tx.asset_type_id) === 3 || String(tx.ticker_symbol || '').endsWith('-EUR');
                const isEtf = Number(tx.asset_type_id) === 2;

                if (isWebn && primaryEtfEntry) {
                    const targetSub = subPortfolioMap.get(primaryEtfEntry.active_entry_id);
                    addToHoldingsMap(targetSub.holdingsMap, tx, sign * Number(tx.quantity || 0), sign * amtEur);
                } else if (isCrypto && primaryCryptoEntry) {
                    const targetSub = subPortfolioMap.get(primaryCryptoEntry.active_entry_id);
                    addToHoldingsMap(targetSub.holdingsMap, tx, sign * Number(tx.quantity || 0), sign * amtEur);
                } else if (!isEtf && !isCrypto && primaryStockEntry) {
                    const targetSub = subPortfolioMap.get(primaryStockEntry.active_entry_id);
                    addToHoldingsMap(targetSub.holdingsMap, tx, sign * Number(tx.quantity || 0), sign * amtEur);
                } else if (isEtf) {
                    addToHoldingsMap(otherEtfsMap, tx, sign * Number(tx.quantity || 0), sign * amtEur);
                }
            }
        }

        const finalizeHoldings = (mapObj) => {
            const list = [];
            let totalVal = 0;
            let totalInv = 0;
            mapObj.forEach(h => {
                if (h.quantity <= 0.0001) return;
                const valEur = +(h.quantity * h.currentPriceEur).toFixed(2);
                const invEur = +Math.max(0, h.investedEur).toFixed(2);
                const gainEur = +(valEur - invEur).toFixed(2);
                const gainPct = invEur > 0 ? +((gainEur / invEur) * 100).toFixed(2) : 0;
                totalVal += valEur;
                totalInv += invEur;
                list.push({
                    ...h,
                    quantity: +h.quantity.toFixed(4),
                    valueEur: valEur,
                    investedEur: invEur,
                    gainLossEur: gainEur,
                    gainLossPct: gainPct
                });
            });
            return {
                holdings: list.sort((a, b) => b.valueEur - a.valueEur),
                currentValueEur: +totalVal.toFixed(2),
                investedEur: +totalInv.toFixed(2),
                gainLossEur: +(totalVal - totalInv).toFixed(2),
                gainLossPct: totalInv > 0 ? +(((totalVal - totalInv) / totalInv) * 100).toFixed(2) : 0
            };
        };

        const strategyPortfolios = [];
        let grandTotalValueEur = 0;
        subPortfolioMap.forEach(sub => {
            const fin = finalizeHoldings(sub.holdingsMap);
            grandTotalValueEur += fin.currentValueEur;
            strategyPortfolios.push({
                activeEntryId: sub.activeEntryId,
                strategyId: sub.strategyId,
                name: sub.name,
                strategyType: sub.strategyType,
                priorityOrder: sub.priorityOrder,
                ...fin
            });
        });

        const otherEtfsSummary = finalizeHoldings(otherEtfsMap);
        grandTotalValueEur += otherEtfsSummary.currentValueEur;

        res.json({
            strategyPortfolios,
            otherEtfs: otherEtfsSummary,
            totalPortfolioValueEur: +grandTotalValueEur.toFixed(2)
        });
    } catch (err) {
        console.error('Fout bij ophalen strategie sub-portfolios:', err);
        res.status(500).json({ message: 'Kon strategie sub-portfolios niet laden: ' + err.message });
    }
};

const ensureTransactionStrategyAllocationsTable = async (pool) => {
    await pool.request().query(`
        IF OBJECT_ID('PF_TransactionStrategyAllocations', 'U') IS NULL
        CREATE TABLE PF_TransactionStrategyAllocations (
            allocation_id INT IDENTITY(1,1) PRIMARY KEY,
            user_id INT NOT NULL,
            transaction_id INT NOT NULL,
            active_entry_id INT NOT NULL,
            allocated_shares DECIMAL(18,6) NOT NULL,
            allocated_amount_eur DECIMAL(18,2) NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL DEFAULT GETDATE()
        )
    `);
};

// Automatische koppeling van een echte transactie (handmatig, CSV of Broker API) aan 1 of meerdere actieve doelen,
// rekening houdend met recente meldingen van strategieën én gedeelde ETF-doelen (zoals WEBN voor Pensioen + Kinderen).
const autoAllocateTransactionToGoals = async (pool, { userId, transactionId, aandeelId, transactionType, quantity, price, currency, purchaseTime }) => {
    try {
        if (!transactionId || !aandeelId || !['BUY', 'SELL'].includes(String(transactionType || '').toUpperCase())) return;
        const qtyNum = Math.abs(Number(quantity || 0));
        if (qtyNum <= 0) return;

        await ensureTransactionStrategyAllocationsTable(pool);

        // Als er al handmatig een verdeling is opgeslagen, niets overschrijven
        const existingAlloc = await pool.request()
            .input('txId', sql.Int, Number(transactionId))
            .input('userId', sql.Int, Number(userId))
            .query('SELECT TOP 1 allocation_id FROM PF_TransactionStrategyAllocations WHERE transaction_id = @txId AND user_id = @userId');
        if (existingAlloc.recordset.length > 0) return;

        const txDate = purchaseTime ? new Date(purchaseTime) : new Date();
        const winStart = new Date(txDate.getTime() - 14 * 86400000);
        const winEnd = new Date(txDate.getTime() + 14 * 86400000);

        const [stockRes, activeRes, notifRes, fxRes] = await Promise.all([
            pool.request()
                .input('aid', sql.Int, Number(aandeelId))
                .query('SELECT aandeel_id, ticker_symbol, isin, asset_type_id FROM Stocks WHERE aandeel_id = @aid'),
            pool.request()
                .input('userId', sql.Int, Number(userId))
                .query(`
                    SELECT ua.id AS active_entry_id, ua.strategy_id, ua.priority_order, ua.funding_mode, ua.monthly_budget, ua.custom_config_json,
                           ISNULL(s.strategy_type, 'GOAL_ONLY') AS strategy_type
                    FROM PF_UserActiveStrategies ua
                    LEFT JOIN PF_Strategies s ON ua.strategy_id = s.strategy_id
                    WHERE ua.user_id = @userId AND ua.strategy_id IS NOT NULL
                    ORDER BY ua.priority_order ASC, ua.id ASC
                `),
            pool.request()
                .input('userId', sql.Int, Number(userId))
                .input('aid', sql.Int, Number(aandeelId))
                .input('wStart', sql.DateTime, winStart)
                .input('wEnd', sql.DateTime, winEnd)
                .query(`
                    SELECT strategy_id, action_type, action_shares, created_at
                    FROM PF_Notifications
                    WHERE user_id = @userId AND stock_id = @aid
                      AND created_at BETWEEN @wStart AND @wEnd
                      AND action_type IN ('BUY', 'REBALANCE_BUY', 'SELL', 'REBALANCE_SELL', 'TRIM')
                    ORDER BY created_at DESC
                `).catch(() => ({ recordset: [] })),
            pool.request().query(`SELECT TOP 1 rate FROM DailyExchangeRates WHERE currency_pair = 'EURUSD' ORDER BY date DESC`)
        ]);

        const stock = stockRes.recordset?.[0];
        if (!stock) return;

        const activeGoals = (activeRes.recordset || []).filter(g => {
            try {
                if (g.custom_config_json) {
                    const cfg = JSON.parse(g.custom_config_json);
                    if (cfg && cfg.isPaused) return false;
                }
            } catch {}
            return true;
        });
        if (activeGoals.length === 0) return;

        const fxRate = Number(fxRes.recordset?.[0]?.rate || 1.08) || 1.08;
        const rawAmt = qtyNum * Math.abs(Number(price || 0));
        const totalEur = String(currency || 'EUR').toUpperCase() === 'USD' ? (rawAmt / fxRate) : rawAmt;

        const isWebn = String(stock.ticker_symbol || '').toUpperCase().startsWith('WEBN') || stock.isin === 'IE0003XJA0J9';
        const isCrypto = Number(stock.asset_type_id) === 3 || String(stock.ticker_symbol || '').endsWith('-EUR');
        const isEtf = Number(stock.asset_type_id) === 2;

        let targetEntries = []; // [{ activeEntryId, weight }]

        if (isWebn) {
            const etfGoals = activeGoals.filter(g => String(g.strategy_type).toUpperCase() === 'ETF');
            if (etfGoals.length > 0) {
                targetEntries = etfGoals.map(g => {
                    let cfg = {};
                    try { if (g.custom_config_json) cfg = JSON.parse(g.custom_config_json); } catch {}
                    let w = Number(g.monthly_budget || 0);
                    if ((cfg.goalMode || 'target_amount') === 'target_amount' && Number(cfg.targetAmount) > 0 && w <= 0) {
                        w = 100;
                    }
                    return { activeEntryId: g.active_entry_id, weight: Math.max(1, w) };
                });
            }
        }

        if (targetEntries.length === 0 && (notifRes.recordset || []).length > 0) {
            const notifStratIds = new Set(notifRes.recordset.map(n => Number(n.strategy_id)).filter(Boolean));
            const matchedGoals = activeGoals.filter(g => notifStratIds.has(Number(g.strategy_id)));
            if (matchedGoals.length > 0) {
                targetEntries = matchedGoals.map(g => {
                    const nMatch = notifRes.recordset.find(n => Number(n.strategy_id) === Number(g.strategy_id));
                    const w = Number(nMatch?.action_shares || 0) > 0
                        ? Number(nMatch.action_shares)
                        : Math.max(1, Number(g.monthly_budget || 100));
                    return { activeEntryId: g.active_entry_id, weight: w };
                });
            }
        }

        if (targetEntries.length === 0) {
            const desiredType = isCrypto ? 'CRYPTO' : isEtf ? 'ETF' : 'STOCKS';
            const fallbackGoal = activeGoals.find(g => String(g.strategy_type).toUpperCase() === desiredType);
            if (fallbackGoal) {
                targetEntries = [{ activeEntryId: fallbackGoal.active_entry_id, weight: 1 }];
            }
        }

        if (targetEntries.length === 0) return;

        const totalWeight = targetEntries.reduce((s, t) => s + t.weight, 0);
        if (totalWeight <= 0) return;

        let usedShares = 0;
        let usedEur = 0;
        for (let i = 0; i < targetEntries.length; i++) {
            const t = targetEntries[i];
            const isLast = i === targetEntries.length - 1;
            const shares = isLast
                ? Math.max(0, +(qtyNum - usedShares).toFixed(6))
                : +((qtyNum * (t.weight / totalWeight))).toFixed(6);
            const amtEur = isLast
                ? Math.max(0, +(totalEur - usedEur).toFixed(2))
                : +((totalEur * (t.weight / totalWeight))).toFixed(2);
            usedShares += shares;
            usedEur += amtEur;
            if (shares <= 0) continue;

            await pool.request()
                .input('userId', sql.Int, Number(userId))
                .input('txId', sql.Int, Number(transactionId))
                .input('entryId', sql.Int, Number(t.activeEntryId))
                .input('shares', sql.Decimal(18, 6), shares)
                .input('amt', sql.Decimal(18, 2), amtEur)
                .query(`
                    INSERT INTO PF_TransactionStrategyAllocations (user_id, transaction_id, active_entry_id, allocated_shares, allocated_amount_eur)
                    VALUES (@userId, @txId, @entryId, @shares, @amt)
                `);
        }
    } catch (e) {
        console.warn('Auto-koppeling transactie naar doelen overgeslagen:', e.message);
    }
};

const allocateTransactionToStrategies = async (req, res) => {
    try {
        if (req.user?.role === 'demo') {
            return res.status(403).json({ message: 'Demo-account kan transacties niet verdelen.' });
        }
        const userId = getEffectiveUserId(req);
        const { transactionId, allocations } = req.body || {};

        if (!transactionId || !Array.isArray(allocations) || allocations.length === 0) {
            return res.status(400).json({ message: 'Geef een geldige transactie en verdeling op.' });
        }

        const pool = await sql.connect(config);
        await ensureTransactionStrategyAllocationsTable(pool);
        const txCheck = await pool.request()
            .input('txId', sql.Int, Number(transactionId))
            .input('userId', sql.Int, userId)
            .query('SELECT id, quantity, price FROM PF_transactions WHERE id = @txId AND user_id = @userId');

        if (txCheck.recordset.length === 0) {
            return res.status(404).json({ message: 'Transactie niet gevonden.' });
        }

        await pool.request()
            .input('txId', sql.Int, Number(transactionId))
            .input('userId', sql.Int, userId)
            .query('DELETE FROM PF_TransactionStrategyAllocations WHERE transaction_id = @txId AND user_id = @userId');

        for (const al of allocations) {
            const shares = Number(al.shares || 0);
            const amtEur = Number(al.amountEur || 0);
            if (shares <= 0 || !al.activeEntryId) continue;
            await pool.request()
                .input('userId', sql.Int, userId)
                .input('txId', sql.Int, Number(transactionId))
                .input('entryId', sql.Int, Number(al.activeEntryId))
                .input('shares', sql.Decimal(18, 6), shares)
                .input('amt', sql.Decimal(18, 2), amtEur)
                .query(`
                    INSERT INTO PF_TransactionStrategyAllocations (user_id, transaction_id, active_entry_id, allocated_shares, allocated_amount_eur)
                    VALUES (@userId, @txId, @entryId, @shares, @amt)
                `);
        }

        clearAdvisorCache();
        clearPortfolioCache(userId);

        res.json({ message: 'Transactie succesvol verdeeld over de gekozen strategieën!' });
    } catch (err) {
        console.error('Fout bij verdelen transactie over strategieën:', err);
        res.status(500).json({ message: 'Kon transactie niet verdelen: ' + err.message });
    }
};

// Verdeel ALLE transacties (huidige bezittingen) van 1 aandeel/ETF over één of meerdere doelen/strategieën
const allocateStockToStrategies = async (req, res) => {
    try {
        if (req.user?.role === 'demo') {
            return res.status(403).json({ message: 'Demo-account kan bezittingen niet toewijzen.' });
        }
        const userId = getEffectiveUserId(req);
        const { aandeelId, allocations } = req.body || {};

        if (!aandeelId || !Array.isArray(allocations) || allocations.length === 0) {
            return res.status(400).json({ message: 'Geef een geldig aandeel en doelverdeling op.' });
        }

        const totalPct = allocations.reduce((s, a) => s + Number(a.pct || 0), 0);
        if (Math.abs(totalPct - 100) > 0.5) {
            return res.status(400).json({ message: `De som van de percentages moet 100% zijn (nu ${totalPct.toFixed(1)}%).` });
        }

        const pool = await sql.connect(config);
        await ensureTransactionStrategyAllocationsTable(pool);

        const [txRes, fxRes] = await Promise.all([
            pool.request()
                .input('userId', sql.Int, userId)
                .input('aandeelId', sql.Int, Number(aandeelId))
                .query(`
                    SELECT id, quantity, price, currency
                    FROM PF_transactions
                    WHERE user_id = @userId AND aandeel_id = @aandeelId AND transaction_type IN ('BUY', 'SELL')
                `),
            pool.request().query(`SELECT TOP 1 rate FROM DailyExchangeRates WHERE currency_pair = 'EURUSD' ORDER BY date DESC`)
        ]);

        const fxRate = Number(fxRes.recordset?.[0]?.rate || 1.08) || 1.08;
        const txRows = txRes.recordset || [];
        if (txRows.length === 0) {
            return res.status(404).json({ message: 'Geen transacties gevonden voor dit aandeel.' });
        }

        for (const tx of txRows) {
            await pool.request()
                .input('txId', sql.Int, tx.id)
                .input('userId', sql.Int, userId)
                .query('DELETE FROM PF_TransactionStrategyAllocations WHERE transaction_id = @txId AND user_id = @userId');

            const rawAmt = Number(tx.quantity || 0) * Number(tx.price || 0);
            const amtEurTotal = String(tx.currency || 'EUR').toUpperCase() === 'USD' ? (rawAmt / fxRate) : rawAmt;

            for (const al of allocations) {
                const pct = Number(al.pct || 0);
                if (pct <= 0 || !al.activeEntryId) continue;
                const factor = pct / 100;
                const shares = Number((Number(tx.quantity || 0) * factor).toFixed(6));
                const amtEur = Number((amtEurTotal * factor).toFixed(2));
                if (shares <= 0) continue;

                await pool.request()
                    .input('userId', sql.Int, userId)
                    .input('txId', sql.Int, tx.id)
                    .input('entryId', sql.Int, Number(al.activeEntryId))
                    .input('shares', sql.Decimal(18, 6), shares)
                    .input('amt', sql.Decimal(18, 2), amtEur)
                    .query(`
                        INSERT INTO PF_TransactionStrategyAllocations (user_id, transaction_id, active_entry_id, allocated_shares, allocated_amount_eur)
                        VALUES (@userId, @txId, @entryId, @shares, @amt)
                    `);
            }
        }

        clearAdvisorCache();
        clearPortfolioCache(userId);

        res.json({
            message: `Alle ${txRows.length} transacties van dit aandeel zijn gekoppeld aan de gekozen strategieën/doelen!`,
            updatedTransactions: txRows.length
        });
    } catch (err) {
        console.error('Fout bij koppelen aandeel aan strategieën:', err);
        res.status(500).json({ message: 'Kon aandeel niet koppelen: ' + err.message });
    }
};

module.exports = {
  recalculateAndStorePortfolioHistory,
  recalculateUserPortfolioHistoryQuiet,
  recalculateAllUsersPortfolioHistoryQuiet,
  getPortfolioValues,
  checkAndRepairPriceData,
  calculateReturns,
  getPortfolioReturns,
  getCurrentPortfolioHoldings,
  getPortfolioHistoryTimeline,
  getTransactions,
  addTransaction,
  updateTransaction,
  addMultipleTransactions,
  deleteTransaction,
  getPortfolioReturnsDynamics,
  markTobPaid,
  forceUpdateExchangeRates,
  applyStockSplit,
  getBenchmarkHistory,
  getStrategyAdvisorData,
  calculateStrategyAdvisorInternal,
  getEtfStrategyData,
  calculateEtfStrategyInternal,
  getCryptoStrategyData,
  calculateCryptoStrategyInternal,
  getStrategyPortfolios,
  allocateTransactionToStrategies,
  allocateStockToStrategies,
  autoAllocateTransactionToGoals,
  getDataStatus,
  clearAdvisorCache,
  clearPortfolioCache,
  fetchAndStorePricesForStock,
  getBaselinePrices2025
};