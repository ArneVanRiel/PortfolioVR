// c:\Arne\ArneVR\PortfolioVR\backend\controllers\calculationController.js
const sql = require('mssql');
const dbConfig = require('../config/database');
const { getEffectiveUserId, isAdminUser, buildUserPermissions } = require('../middleware/authMiddleware');

async function canRequesterViewFormulas(req, pool) {
    if (!req || !req.user) return true;
    if (isAdminUser(req.user)) return true;
    const uid = getEffectiveUserId(req);
    if (uid === 1) return true;
    try {
        const dbPool = pool || await sql.connect(dbConfig);
        const userRes = await dbPool.request()
            .input('uid', sql.Int, uid)
            .query('SELECT id, role, strategy_mode, permissions FROM PF_Users WHERE id = @uid');
        if (userRes.recordset.length === 0) return false;
        const perms = buildUserPermissions(userRes.recordset[0]);
        return !!perms.canViewFormulas;
    } catch (e) {
        return false;
    }
}

function stripFormulaFieldsFromRow(row) {
    if (!row) return row;
    const hasWv = row.waarde_verdeling !== null && row.waarde_verdeling !== undefined;
    const hasPrevWv = row.previous_waarde_verdeling !== null && row.previous_waarde_verdeling !== undefined;
    const isWvDropping = row.is_wv_dropping !== undefined
        ? row.is_wv_dropping
        : (hasWv && hasPrevWv ? Number(row.waarde_verdeling) < Number(row.previous_waarde_verdeling) : false);
    const hasPrice = row.current_price !== null && row.current_price !== undefined && Number(row.current_price) > 0;
    const hasIntrinsic = row.intrinsieke_waarde !== null && row.intrinsieke_waarde !== undefined && Number(row.intrinsieke_waarde) > 0;
    const isUndervalued = hasPrice && hasIntrinsic
        ? Number(row.current_price) <= Number(row.intrinsieke_waarde) * 1.3
        : null;
    const koopmargefactor = hasPrice && hasIntrinsic
        ? Math.max(0, (1.3 - (Number(row.current_price) / Number(row.intrinsieke_waarde))) / 0.3)
        : 0;

    return {
        ...row,
        is_blackbox: true,
        is_wv_dropping: isWvDropping,
        is_undervalued: isUndervalued,
        koopmargefactor: Number(koopmargefactor.toFixed(4)),
        intrinsieke_waarde: null,
        waarde_verdeling: null,
        previous_waarde_verdeling: null,
        highest_previous_waarde_verdeling: null,
        max_waarde_verdeling: null,
        gem_groeipercentage_FCF: null,
        standaard_deviatie_FCF: null,
        waardefactor_FCF: null,
        gemiddelde_stijging_ROE_10_Y: null,
        standaard_deviatie_ROE: null,
        waardefactor_ROE: null,
        ltd_equity_mean: null,
        waardefactor_LTD_equity: null,
        dcf_sum: null,
        discounted_terminal_value: null,
        total_value: null,
        calculation_details: null,
    };
}

function sanitizeSummaryRowsForBlackBox(rows) {
    if (!Array.isArray(rows)) return [];
    const totalIdealWv = rows
        .filter(r => Number(r.selectiecriteria) === 5 && Number(r.waarde_verdeling) > 0)
        .reduce((sum, r) => sum + Number(r.waarde_verdeling || 0), 0);

    return rows.map(row => {
        const wv = Number(row.waarde_verdeling || 0);
        const isScore5 = Number(row.selectiecriteria) === 5 && wv > 0;
        const idealWeightPct = (isScore5 && totalIdealWv > 0)
            ? Number(((wv / totalIdealWv) * 100).toFixed(2))
            : 0;

        return {
            ...stripFormulaFieldsFromRow(row),
            ideal_weight_pct: idealWeightPct
        };
    });
}

// --- Helper Functions ---
const getShiftedValue = (arr, index, periods) => {
    const targetIndex = index + periods;
    if (targetIndex >= 0 && targetIndex < arr.length) return arr[targetIndex];
    return null;
};

const calculateMean = (arr) => {
    if (!arr || arr.length === 0) return 0;
    const filteredArr = arr.filter(v => typeof v === 'number' && isFinite(v));
    if (filteredArr.length === 0) return 0;
    return filteredArr.reduce((acc, val) => acc + val, 0) / filteredArr.length;
};

const calculateStdDev = (arr) => {
    if (!arr || arr.length < 2) return 0;
    const filteredArr = arr.filter(v => typeof v === 'number' && isFinite(v));
    if (filteredArr.length < 2) return 0;
    const mean = calculateMean(filteredArr);
    const avgSquareDiff = calculateMean(filteredArr.map(v => Math.pow(v - mean, 2)));
    return Math.sqrt(avgSquareDiff);
};

const getRollingWindow = (arr, index, windowSize) => {
    const values = [];
    for (let i = 0; i < windowSize; i++) {
        const targetIndex = index - i;
        if (targetIndex >= 0 && targetIndex < arr.length) {
            values.push(arr[targetIndex]);
        }
    }
    return values;
};

// --- Main Calculation Function ---
async function performCalculations(stockId, periodEndDate = null) {
    console.log(`Performing real calculations for stockId: ${stockId} for period: ${periodEndDate}`);
    const pool = await sql.connect(dbConfig);

    let effectivePeriodEndDate = periodEndDate;
    if (!effectivePeriodEndDate) {
        const latestDateResult = await pool.request().input('stockId', sql.Int, stockId).query('SELECT TOP 1 period_end_date FROM fundamental_data WHERE stock_id = @stockId ORDER BY period_end_date DESC');
        if (latestDateResult.recordset.length === 0) throw new Error('No fundamental data found for this stock.');
        effectivePeriodEndDate = latestDateResult.recordset[0].period_end_date;
    }

    const fundamentalDataResult = await pool.request()
        .input('stockId', sql.Int, stockId)
        .input('endDate', sql.Date, new Date(effectivePeriodEndDate))
        .query(`SELECT period_end_date, data_type, value, fp_id FROM fundamental_data WHERE stock_id = @stockId AND data_type IN ('LiabilitiesCurrent', 'Liabilities', 'StockholdersEquity', 'NetIncomeLoss', 'NetCashProvidedByUsedInOperatingActivities', 'PurchasesOfPropertyAndEquipment', 'WeightedAverageNumberOfDilutedSharesOutstanding') AND period_end_date <= @endDate ORDER BY period_end_date ASC`);

    if (fundamentalDataResult.recordset.length === 0) throw new Error('Not enough fundamental data to perform calculations.');

    const pivotedData = fundamentalDataResult.recordset.reduce((acc, record) => {
        const dateStr = record.period_end_date.toISOString().split('T')[0];
        if (!acc[dateStr]) acc[dateStr] = { period_end_date: dateStr, fp_id: record.fp_id };
        if (record.data_type === 'NetCashProvidedByUsedInOperatingActivities' && record.fp_id) {
            acc[dateStr].fp_id = record.fp_id;
        }
        const keyMap = { 'LiabilitiesCurrent': 'liabilitiesCurrent', 'Liabilities': 'liabilities', 'StockholdersEquity': 'stockholdersEquity', 'NetIncomeLoss': 'netIncomeLoss', 'NetCashProvidedByUsedInOperatingActivities': 'netCashProvidedByUsedInOperatingActivities', 'PurchasesOfPropertyAndEquipment': 'purchasesOfPropertyAndEquipment', 'WeightedAverageNumberOfDilutedSharesOutstanding': 'weightedAverageNumberOfDilutedSharesOutstanding' };
        acc[dateStr][keyMap[record.data_type] || record.data_type] = parseFloat(record.value);
        return acc;
    }, {});

    let quarterlyData = Object.values(pivotedData).sort((a, b) => new Date(a.period_end_date) - new Date(b.period_end_date));

    // --- CALCULATIONS (data sorted oldest to newest) ---
    quarterlyData.forEach((row, i) => {
        const prevRow = getShiftedValue(quarterlyData, i, -1);
        const cumulativeFCF = (row.netCashProvidedByUsedInOperatingActivities || 0) - (row.purchasesOfPropertyAndEquipment || 0);
        row.fcf_quarterly = (prevRow && row.fp_id !== 1 && row.fp_id !== 5) ? cumulativeFCF - ((prevRow.netCashProvidedByUsedInOperatingActivities || 0) - (prevRow.purchasesOfPropertyAndEquipment || 0)) : cumulativeFCF;
        const cumulativeNI = row.netIncomeLoss || 0;
        row.netIncome_quarterly = (prevRow && row.fp_id !== 1 && row.fp_id !== 5) ? cumulativeNI - (prevRow.netIncomeLoss || 0) : cumulativeNI;
    });

    quarterlyData.forEach((row, i) => {
        row.fcf_yearly_ttm = getRollingWindow(quarterlyData, i, 4).map(r => r.fcf_quarterly).reduce((s, v) => s + (v || 0), 0);
        row.netIncome_yearly_ttm = getRollingWindow(quarterlyData, i, 4).map(r => r.netIncome_quarterly).reduce((s, v) => s + (v || 0), 0);
        if (row.stockholdersEquity) row.roe_ttm = row.netIncome_yearly_ttm / row.stockholdersEquity;
        row.non_curr_liabilities = (row.liabilities || 0) - (row.liabilitiesCurrent || 0);
        if (row.stockholdersEquity) row.ltd_s_equity = row.non_curr_liabilities / row.stockholdersEquity;
    });

    const latestData = quarterlyData[quarterlyData.length - 1];
    if (!latestData) throw new Error('Could not determine latest data point for calculation.');

    const fcfGrowthRates = [];
    const fcfGrowthRatesDetails = [];
    const shift_yr = 4; // For quarterly data

    // Loop through the past 10 years (40 quarters) to gather historical growth rates
    for (let i = 0; i < 40 && (quarterlyData.length - 1 - i) >= 0; i++) {
        const currentQuarterIndex = quarterlyData.length - 1 - i;
        
        // For each of these historical quarters, calculate growth rates over 1 to 10 years
        for (let years = 1; years <= 10; years++) {
            const periods = years * shift_yr;
            const prevQuarterIndex = currentQuarterIndex - periods;

            if (prevQuarterIndex >= 0) {
                const currentFcf = quarterlyData[currentQuarterIndex].fcf_yearly_ttm;
                const prevFcf = quarterlyData[prevQuarterIndex].fcf_yearly_ttm;

                // Filter: prevFcf moet groot genoeg zijn (bv. > 100k) om extreme percentages door kleine noemers te voorkomen
                if (currentFcf && prevFcf && Math.abs(prevFcf) > 100000) {
                    const growthRate = Math.pow(currentFcf / prevFcf, 1 / years) - 1;
                    // Cap de groei: negeer waarden > 100% of < -90% om het gemiddelde niet te verpesten
                    if (isFinite(growthRate) && growthRate < 1.0 && growthRate > -0.9) {
                        fcfGrowthRates.push(growthRate);
                        fcfGrowthRatesDetails.push({
                            start_date: quarterlyData[prevQuarterIndex].period_end_date,
                            end_date: quarterlyData[currentQuarterIndex].period_end_date,
                            years: years,
                            start_fcf: prevFcf,
                            end_fcf: currentFcf,
                            growth_rate: growthRate
                        });
                    }
                }
            }
        }
    }

    // --- NIEUWE EMA BEREKENING (Side-by-side test) ---
    let sumWeights = 0;
    let sumWeightedGrowth = 0;
    const emaPeriodes = 40;
    const alpha = 2 / (emaPeriodes + 1);

    fcfGrowthRatesDetails.forEach(item => {
        const index = quarterlyData.findIndex(q => q.period_end_date === item.end_date);
        const leeftijdInKwartalen = (quarterlyData.length - 1) - index;
        const weight = Math.pow(1 - alpha, leeftijdInKwartalen);
        
        sumWeights += weight;
        sumWeightedGrowth += item.growth_rate * weight;
    });

    let gem_groeipercentage_FCF_nieuw = sumWeights > 0 ? sumWeightedGrowth / sumWeights : 0;
    if (gem_groeipercentage_FCF_nieuw > 0.5) gem_groeipercentage_FCF_nieuw = 0.5;

    let gem_groeipercentage_FCF_oud = calculateMean(fcfGrowthRates);
    if (gem_groeipercentage_FCF_oud > 0.5) gem_groeipercentage_FCF_oud = 0.5;
    
    // Behoud voorlopig de oude waarde voor de rest van de applicatie
    let gem_groeipercentage_FCF = gem_groeipercentage_FCF_oud;

    const standaard_deviatie_FCF = calculateStdDev(fcfGrowthRates);
    const waardefactor_FCF = standaard_deviatie_FCF ? gem_groeipercentage_FCF / (standaard_deviatie_FCF * standaard_deviatie_FCF) : 0;

    console.table({
        "Stock ID": stockId,
        "FCF Groei (Oud SMA)": gem_groeipercentage_FCF_oud,
        "FCF Groei (Nieuw EMA)": gem_groeipercentage_FCF_nieuw,
        "Verschil": gem_groeipercentage_FCF_nieuw - gem_groeipercentage_FCF_oud
    });

    const roeWindowData = getRollingWindow(quarterlyData, quarterlyData.length - 1, 40);
    const roe10YWindow = roeWindowData.map(r => r.roe_ttm);
    const roeHistoryDetails = roeWindowData.map(r => ({ date: r.period_end_date, roe: r.roe_ttm }));
    const gemiddelde_stijging_ROE_10_Y = calculateMean(roe10YWindow);
    const standaard_deviatie_ROE = calculateStdDev(roe10YWindow);
    const waardefactor_ROE = gemiddelde_stijging_ROE_10_Y - standaard_deviatie_ROE;

    const ltdEquity4QWindow = getRollingWindow(quarterlyData, quarterlyData.length - 1, 4).map(r => r.ltd_s_equity);
    const ltdEquityMean = calculateMean(ltdEquity4QWindow);
    const waardefactor_LTD_equity = ltdEquityMean;

    const discountRate = 0.15, terminalGrowthRate = 0.02;
    let dcfSum = 0;
    const dcfSteps = [];
    for (let i = 1; i <= 10; i++) {
        const futureFcf = latestData.fcf_yearly_ttm * Math.pow(1 + gem_groeipercentage_FCF, i);
        const discounted = futureFcf / Math.pow(1 + discountRate, i);
        dcfSum += discounted;
        dcfSteps.push({ year: i, futureFcf, discounted });
    }
    const terminalValue = (latestData.fcf_yearly_ttm * Math.pow(1 + gem_groeipercentage_FCF, 10) * (1 + terminalGrowthRate)) / (discountRate - terminalGrowthRate);
    const discountedTerminalValue = terminalValue / Math.pow(1 + discountRate, 10);
    const totalValue = dcfSum + discountedTerminalValue;
    const intrinsieke_waarde = totalValue / latestData.weightedAverageNumberOfDilutedSharesOutstanding;

    const criteria = {
        allFcfPositive: getRollingWindow(quarterlyData, quarterlyData.length - 1, 40).every(r => r.fcf_yearly_ttm > 0),
        fcfGrowthPositive: gem_groeipercentage_FCF > 0,
        avgRoe10Y_gt_15: gemiddelde_stijging_ROE_10_Y >= 0.15,
        roeWaardefactorPositive: waardefactor_ROE > 0,
        ltdWaardefactor_lt_1: waardefactor_LTD_equity < 1
    };
    const selectiecriteria = Object.values(criteria).filter(Boolean).length;

    const waarde_verdeling = waardefactor_FCF * (1 + waardefactor_ROE) * (-2 * waardefactor_LTD_equity + 2);

    return {
        stock_id: stockId,
        calculation_date: new Date(),
        period_end_date: new Date(effectivePeriodEndDate),

        // FCF Growth & Waardefactor
        gem_groeipercentage_FCF,
        standaard_deviatie_FCF,
        waardefactor_FCF,

        // ROE & Waardefactor
        gemiddelde_stijging_ROE_10_Y,
        standaard_deviatie_ROE,
        waardefactor_ROE,

        // LTD Equity & Waardefactor
        ltd_equity_mean: ltdEquityMean,
        waardefactor_LTD_equity,

        // Intrinsic Value Components
        intrinsieke_waarde,
        latest_fcf_yearly_ttm: latestData.fcf_yearly_ttm,
        dcf_sum: dcfSum,
        discounted_terminal_value: discountedTerminalValue,
        total_value: totalValue,
        latest_shares_outstanding: latestData.weightedAverageNumberOfDilutedSharesOutstanding,

        // Final Values
        selectiecriteria,
        criteria, // Voeg het criteria object toe aan de return (voor frontend gebruik direct na berekening)
        waarde_verdeling,
        koopmarge: null,

        // Detailed breakdown for frontend inspection
        calculation_details: {
            fcf_growth_rates: fcfGrowthRates,
            fcf_growth_rates_details: fcfGrowthRatesDetails,
            roe_history: roe10YWindow,
            roe_history_details: roeHistoryDetails,
            ltd_history: ltdEquity4QWindow,
            dcf_steps: dcfSteps,
            terminal_params: {
                terminalGrowthRate, discountRate, terminalValue, discountedTerminalValue
            }
        }
    };
}

exports.getCalculationsForStock = async (req, res) => {
    const { stockId } = req.params;
    try {
        const pool = await sql.connect(dbConfig);
        const canViewFormulas = await canRequesterViewFormulas(req, pool);
        const result = await pool.request().input('stockId', sql.Int, stockId).query('SELECT * FROM stock_calculations WHERE stock_id = @stockId ORDER BY period_end_date DESC');
        if (canViewFormulas) {
            return res.status(200).json(result.recordset);
        }
        // Resultaat staat op period_end_date DESC, dus index + 1 is het chronologisch voorgaande kwartaal
        const rowsWithTrend = result.recordset.map((row, idx, arr) => {
            const olderRow = arr[idx + 1];
            const isWvDropping = (olderRow && row.waarde_verdeling != null && olderRow.waarde_verdeling != null)
                ? Number(row.waarde_verdeling) < Number(olderRow.waarde_verdeling)
                : false;
            return stripFormulaFieldsFromRow({ ...row, is_wv_dropping: isWvDropping });
        });
        res.status(200).json(rowsWithTrend);
    } catch (error) {
        console.error('Error fetching calculations:', error);
        res.status(500).send('Error fetching calculations.');
    }
};

exports.getCalculationDetails = async (req, res) => {
    const { stockId } = req.params;
    const { period_end_date } = req.query;

    if (!period_end_date) {
        return res.status(400).json({ message: 'Period end date is required.' });
    }

    try {
        const canViewFormulas = await canRequesterViewFormulas(req);
        if (!canViewFormulas) {
            return res.status(403).json({ message: 'Geen toegang tot onderliggende DCF-formules.' });
        }
        // Run calculation in memory (does not save to DB) to get the details
        const result = await performCalculations(stockId, new Date(period_end_date));
        res.status(200).json(result);
    } catch (error) {
        console.error('Error fetching calculation details:', error);
        res.status(500).send(`Error fetching calculation details: ${error.message}`);
    }
};

exports.runCalculationForStock = async (req, res) => {
    const { stockId } = req.params;

    // WORKAROUND: Fix voor route conflict waarbij 'generate-sell-alerts' als stockId wordt gezien
    if (isNaN(Number(stockId))) {
        if (stockId === 'generate-sell-alerts') {
            return generateSellAlertsFromHistory(req, res);
        }
        return res.status(400).json({ message: 'Ongeldig aandeel ID.' });
    }

    const { period_end_date } = req.body;
    try {
        // 1. Perform all calculations in memory
        const fullCalculationResult = await performCalculations(stockId, period_end_date);

        // DEBUG: Log waarschuwing als de waarde nog steeds extreem hoog is
        if (fullCalculationResult.intrinsieke_waarde > 1000000) {
            console.warn(`[WARNING] Extreem hoge intrinsieke waarde berekend: ${fullCalculationResult.intrinsieke_waarde} voor stock ${stockId}`);
        }

        const pool = await sql.connect(dbConfig);

        // Get actual columns from the database schema
        const schemaResult = await pool.request().query(`
            SELECT COLUMN_NAME 
            FROM INFORMATION_SCHEMA.COLUMNS 
            WHERE TABLE_NAME = 'stock_calculations'
        `);
        const dbColumns = schemaResult.recordset.map(row => row.COLUMN_NAME);

        // 2. Filter the results to only include columns that exist in the database
        const dataToSave = {};
        for (const col of dbColumns) {
            if (fullCalculationResult.hasOwnProperty(col)) {
                dataToSave[col] = fullCalculationResult[col];
            }
        }
        
        // Make sure essential keys are present
        if (!dataToSave.stock_id) dataToSave.stock_id = stockId;
        if (!dataToSave.period_end_date) dataToSave.period_end_date = new Date(period_end_date);
        if (!dataToSave.calculation_date) dataToSave.calculation_date = new Date();


        // 3. Save the filtered data to the database
        const existingRecord = await pool.request()
            .input('stock_id', sql.Int, stockId)
            .input('period_end_date', sql.Date, dataToSave.period_end_date)
            .query('SELECT id FROM stock_calculations WHERE stock_id = @stock_id AND period_end_date = @period_end_date');

        const request = pool.request();
        
        for (const key in dataToSave) {
            const value = dataToSave[key];
            if (value === null || value === undefined) continue;
            
            let type;
            if (key.includes('date')) {
                type = sql.DateTime;
            } else if (key === 'selectiecriteria' || key === 'stock_id') {
                type = sql.Int;
            } else if (['latest_fcf_yearly_ttm', 'dcf_sum', 'discounted_terminal_value', 'total_value', 'latest_shares_outstanding', 'intrinsieke_waarde', 'waarde_verdeling'].includes(key)) {
                type = sql.Decimal(38, 4);
            }
            else {
                type = sql.Decimal(18, 4);
            }
            
            request.input(key, type, value);
        }

        let query;
        if (existingRecord.recordset.length > 0) {
            const updateId = existingRecord.recordset[0].id;
            request.input('id', sql.Int, updateId);
            const setClauses = Object.keys(dataToSave).filter(key => dataToSave[key] !== null && dataToSave[key] !== undefined && key !== 'id').map(key => `${key} = @${key}`).join(', ');
            query = `UPDATE stock_calculations SET ${setClauses}, updated_at = GETDATE() WHERE id = @id`;
        } else {
            const columns = Object.keys(dataToSave).filter(key => dataToSave[key] !== null && dataToSave[key] !== undefined && key !== 'id').join(', ');
            const values = Object.keys(dataToSave).filter(key => dataToSave[key] !== null && dataToSave[key] !== undefined && key !== 'id').map(key => `@${key}`).join(', ');
            query = `INSERT INTO stock_calculations (${columns}) VALUES (${values})`;
        }
        
        if (Object.keys(dataToSave).length > 3) { // only run query if there is data to save
             await request.query(query);
        }

        // --- NIEUW: Genereer Verkoopsignaal op basis van Waardeverdeling ---
        // Haal de vorige berekening op (chronologisch de vorige)
        const prevCalcResult = await pool.request()
            .input('stock_id', sql.Int, stockId)
            .input('current_date', sql.Date, dataToSave.period_end_date)
            .query(`SELECT TOP 1 waarde_verdeling FROM stock_calculations WHERE stock_id = @stock_id AND period_end_date < @current_date ORDER BY period_end_date DESC`);

        if (prevCalcResult.recordset.length > 0) {
            const prevWaarde = prevCalcResult.recordset[0].waarde_verdeling;
            const currentWaarde = dataToSave.waarde_verdeling;

            // Als de waarde is gedaald, maak een verkoopsignaal aan
            if (currentWaarde < prevWaarde) {
                const diffPercentage = (currentWaarde - prevWaarde) / prevWaarde; // Dit is een negatief getal (bv -0.05 voor -5%)
                
                // Bepaal de datum voor het signaal: bij voorkeur report_date (publicatiedatum), anders period_end_date
                let alertDate = dataToSave.period_end_date;

                const reportDateResult = await pool.request()
                    .input('stock_id_rd', sql.Int, stockId)
                    .input('period_end_date_rd', sql.Date, dataToSave.period_end_date)
                    .query(`SELECT TOP 1 report_date FROM fundamental_data WHERE stock_id = @stock_id_rd AND period_end_date = @period_end_date_rd AND report_date IS NOT NULL ORDER BY report_date DESC`);
                
                if (reportDateResult.recordset.length > 0) {
                    alertDate = reportDateResult.recordset[0].report_date;
                }

                // Als we een report_date gebruiken die verschilt van de period_end_date,
                // verwijder dan een eventueel bestaand signaal op de period_end_date om dubbels te voorkomen.
                if (alertDate.getTime() !== new Date(dataToSave.period_end_date).getTime()) {
                    await pool.request()
                        .input('aandeel_id_del', sql.Int, stockId)
                        .input('date_del', sql.Date, dataToSave.period_end_date)
                        .query(`DELETE FROM MACDAlerts WHERE aandeel_id = @aandeel_id_del AND date = @date_del AND type_melding = 'Verkoopsignaal'`);
                }

                // Haal de prijs op voor de datum (of de laatst bekende prijs ervoor)
                const priceResult = await pool.request()
                    .input('stock_id_price', sql.Int, stockId)
                    .input('date_price', sql.Date, alertDate)
                    .query(`SELECT TOP 1 closing_price FROM DailyClosingPrices WHERE aandeel_id = @stock_id_price AND date <= @date_price ORDER BY date DESC`);
                
                const currentPrice = priceResult.recordset.length > 0 ? priceResult.recordset[0].closing_price : 0;

                // Voeg toe aan MACDAlerts (we hergebruiken deze tabel voor alle alerts)
                // We gebruiken MERGE om dubbele alerts voor dezelfde datum te voorkomen
                await pool.request()
                    .input('aandeel_id', sql.Int, stockId)
                    .input('date', sql.Date, alertDate)
                    .input('type', sql.VarChar, 'Verkoopsignaal')
                    .input('amount', sql.Decimal(18, 4), diffPercentage)
                    .input('price', sql.Decimal(18, 2), currentPrice)
                    .query(`
                        MERGE INTO MACDAlerts AS target
                        USING (SELECT @aandeel_id AS aandeel_id, @date AS date) AS source
                        ON target.aandeel_id = source.aandeel_id AND target.date = source.date AND target.type_melding = 'Verkoopsignaal'
                        WHEN MATCHED THEN
                            UPDATE SET trade_amount = @amount, signal_line_value = NULL, prijs_op_moment = @price
                        WHEN NOT MATCHED THEN
                            INSERT (aandeel_id, date, type_melding, status, trade_amount, signal_line_value, prijs_op_moment)
                            VALUES (@aandeel_id, @date, @type, 'Nieuw', @amount, NULL, @price);
                    `);
                console.log(`Verkoopsignaal gegenereerd voor stock ${stockId} op ${alertDate}: ${diffPercentage}`);
            }
        }

        // 4. Return the FULL calculation result to the frontend
        clearSummaryCache();
        res.status(201).json({ message: 'Calculation successful. Data saved to existing columns.', data: fullCalculationResult });

    } catch (error) {
        console.error('Error running calculation:', error);
        res.status(500).send(`Error running calculation: ${error.message}`);
    }
};

// NIEUW: Genereer verkoopsignalen met terugwerkende kracht uit de historie
const generateSellAlertsFromHistory = async (req, res) => {
    try {
        const pool = await sql.connect(dbConfig);
        
        // 1. Haal alle berekeningen op, gesorteerd per aandeel en datum
        const calculationsResult = await pool.request().query(`
            SELECT stock_id, period_end_date, waarde_verdeling 
            FROM stock_calculations 
            ORDER BY stock_id, period_end_date ASC
        `);
        
        const calculations = calculationsResult.recordset;
        let count = 0;

        // 2. Groepeer per aandeel
        const stocksMap = {};
        calculations.forEach(calc => {
            if (!stocksMap[calc.stock_id]) stocksMap[calc.stock_id] = [];
            stocksMap[calc.stock_id].push(calc);
        });

        // 3. Itereer en genereer alerts
        for (const stockId in stocksMap) {
            const stockCalcs = stocksMap[stockId];
            
            // We beginnen bij i = 1, dus de eerste (oudste) waarde wordt overgeslagen voor vergelijking.
            // Als er maar 1 record is, wordt de loop niet uitgevoerd (1 < 1 is false).
            for (let i = 1; i < stockCalcs.length; i++) {
                const prev = stockCalcs[i-1];
                const current = stockCalcs[i];

                // Extra check: beide waarden moeten bestaan en prev mag niet 0 zijn (deling door 0)
                if (prev.waarde_verdeling != null && current.waarde_verdeling != null && prev.waarde_verdeling !== 0) {
                    if (current.waarde_verdeling < prev.waarde_verdeling) {
                        const diffPercentage = (current.waarde_verdeling - prev.waarde_verdeling) / prev.waarde_verdeling;
                        
                        // Bepaal de datum voor het signaal: bij voorkeur report_date (publicatiedatum), anders period_end_date
                        let alertDate = current.period_end_date;

                        const reportDateResult = await pool.request()
                            .input('stock_id_rd', sql.Int, current.stock_id)
                            .input('period_end_date_rd', sql.Date, current.period_end_date)
                            .query(`SELECT TOP 1 report_date FROM fundamental_data WHERE stock_id = @stock_id_rd AND period_end_date = @period_end_date_rd AND report_date IS NOT NULL ORDER BY report_date DESC`);
                        
                        if (reportDateResult.recordset.length > 0) {
                            alertDate = reportDateResult.recordset[0].report_date;
                        }

                        // Als we een report_date gebruiken die verschilt van de period_end_date,
                        // verwijder dan een eventueel bestaand signaal op de period_end_date om dubbels te voorkomen.
                        if (alertDate.getTime() !== new Date(current.period_end_date).getTime()) {
                            await pool.request()
                                .input('aandeel_id_del', sql.Int, current.stock_id)
                                .input('date_del', sql.Date, current.period_end_date)
                                .query(`DELETE FROM MACDAlerts WHERE aandeel_id = @aandeel_id_del AND date = @date_del AND type_melding = 'Verkoopsignaal'`);
                        }

                        // Haal de prijs op
                        const priceResult = await pool.request()
                            .input('stock_id_price', sql.Int, current.stock_id)
                            .input('date_price', sql.Date, alertDate)
                            .query(`SELECT TOP 1 closing_price FROM DailyClosingPrices WHERE aandeel_id = @stock_id_price AND date <= @date_price ORDER BY date DESC`);
                        
                        const currentPrice = priceResult.recordset.length > 0 ? priceResult.recordset[0].closing_price : 0;

                        await pool.request()
                            .input('aandeel_id', sql.Int, current.stock_id)
                            .input('date', sql.Date, alertDate)
                            .input('type', sql.VarChar, 'Verkoopsignaal')
                            .input('amount', sql.Decimal(18, 4), diffPercentage)
                            .input('price', sql.Decimal(18, 2), currentPrice)
                            .query(`
                                MERGE INTO MACDAlerts AS target
                                USING (SELECT @aandeel_id AS aandeel_id, @date AS date) AS source
                                ON target.aandeel_id = source.aandeel_id AND target.date = source.date AND target.type_melding = 'Verkoopsignaal'
                                WHEN MATCHED THEN
                                    UPDATE SET trade_amount = @amount, signal_line_value = NULL, prijs_op_moment = @price
                                WHEN NOT MATCHED THEN
                                    INSERT (aandeel_id, date, type_melding, status, trade_amount, signal_line_value, prijs_op_moment)
                                    VALUES (@aandeel_id, @date, @type, 'Nieuw', @amount, NULL, @price);
                            `);
                        count++;
                    }
                }
            }
        }

        clearSummaryCache();
        res.status(200).json({ message: `Succesvol ${count} verkoopsignalen gegenereerd uit historie.` });

    } catch (error) {
        console.error('Error generating sell alerts from history:', error);
        res.status(500).send(`Error generating alerts: ${error.message}`);
    }
};

exports.getLatestCalculationsSummary = async (req, res) => {
    try {
        const pool = await sql.connect(dbConfig);
        const query = `
            WITH MaxWaarde AS (
                SELECT 
                    stock_id, 
                    MAX(waarde_verdeling) as max_waarde_verdeling,
                    COUNT(id) as num_calculations
                FROM stock_calculations
                GROUP BY stock_id
            ),
            LatestCalculations AS (
                SELECT 
                    sc.*,
                    ROW_NUMBER() OVER(PARTITION BY sc.stock_id ORDER BY sc.period_end_date DESC, sc.calculation_date DESC) as rn
                FROM 
                    stock_calculations sc
            )
            SELECT 
                lc.stock_id,
                s.name,
                s.ticker_symbol,
                lc.waarde_verdeling,
                lc.intrinsieke_waarde,
                lc.period_end_date,
                lc.selectiecriteria,
                mw.max_waarde_verdeling,
                mw.num_calculations
            FROM 
                LatestCalculations lc
            JOIN 
                stocks s ON lc.stock_id = s.aandeel_id
            JOIN
                MaxWaarde mw ON lc.stock_id = mw.stock_id
            WHERE 
                lc.rn = 1
            ORDER BY 
                lc.waarde_verdeling DESC;
        `;
        const result = await pool.request().query(query);
        const canViewFormulas = await canRequesterViewFormulas(req, pool);
        res.status(200).json(canViewFormulas ? result.recordset : sanitizeSummaryRowsForBlackBox(result.recordset));
    } catch (error) {
        console.error('Error fetching latest calculations summary:', error);
        res.status(500).send('Error fetching latest calculations summary.');
    }
};

exports.getPriceHistory = async (req, res) => {
    const { stockId } = req.params;
    try {
        const pool = await sql.connect(dbConfig);
        const result = await pool.request()
            .input('stockId', sql.Int, stockId)
            .query('SELECT date, closing_price FROM DailyClosingPrices WHERE aandeel_id = @stockId ORDER BY date ASC');
        res.status(200).json(result.recordset);
    } catch (error) {
        console.error('Error fetching price history:', error);
        res.status(500).send('Error fetching price history.');
    }
};

function calculateEMA_Series(data, period) {
    if (!data || data.length < period) return Array(data ? data.length : 0).fill(NaN);
    const k = 2 / (period + 1);
    const emaArray = Array(data.length).fill(NaN);
    let initialSMA = 0;
    for (let i = 0; i < period; i++) initialSMA += data[i];
    initialSMA /= period;
    emaArray[period - 1] = initialSMA;
    let prevEMA = initialSMA;
    for (let i = period; i < data.length; i++) {
        const currentEMA = data[i] * k + prevEMA * (1 - k);
        emaArray[i] = currentEMA;
        prevEMA = currentEMA;
    }
    return emaArray;
}

function calculateFullMACDSeries(closingPrices) {
    const fastLength = 30;
    const slowLength = 90;
    const signalSmoothing = 9;

    const pricesOnly = closingPrices.map(p => parseFloat(p.closing_price));
    const fastEMAs = calculateEMA_Series(pricesOnly, fastLength);
    const slowEMAs = calculateEMA_Series(pricesOnly, slowLength);

    const macdLines = [];
    for (let i = 0; i < pricesOnly.length; i++) {
        if (i >= fastLength - 1 && i >= slowLength - 1 && !isNaN(fastEMAs[i]) && !isNaN(slowEMAs[i])) {
            macdLines.push(fastEMAs[i] - slowEMAs[i]);
        } else {
            macdLines.push(null);
        }
    }

    let signalLines = [];
    const validMacdStartIndex = macdLines.findIndex(val => val !== null && !isNaN(val));
    if (validMacdStartIndex !== -1) {
        const validMacdLines = macdLines.slice(validMacdStartIndex);
        const validSignalLines = calculateEMA_Series(validMacdLines, signalSmoothing);
        signalLines = Array(validMacdStartIndex).fill(null).concat(validSignalLines.map(v => isNaN(v) ? null : v));
    } else {
        signalLines = Array(pricesOnly.length).fill(null);
    }

    return closingPrices.map((p, index) => ({
        date: p.date,
        closing_price: pricesOnly[index],
        macdLine: macdLines[index] !== null ? Number(macdLines[index].toFixed(4)) : null,
        signalLine: signalLines[index] !== null ? Number(signalLines[index].toFixed(4)) : null
    }));
}

exports.getMACDHistory = async (req, res) => {
    const { stockId } = req.params;
    try {
        const pool = await sql.connect(dbConfig);
        const pricesRes = await pool.request()
            .input('stockId', sql.Int, stockId)
            .query('SELECT date, closing_price FROM DailyClosingPrices WHERE aandeel_id = @stockId ORDER BY date ASC');

        if (pricesRes.recordset.length >= 90) {
            const series = calculateFullMACDSeries(pricesRes.recordset);
            return res.status(200).json(series.map(s => ({
                date: s.date,
                macdLine: s.macdLine,
                signalLine: s.signalLine
            })));
        }

        const result = await pool.request()
            .input('stockId', sql.Int, stockId)
            .query('SELECT date, macdLine, signalLine FROM MACDValues WHERE aandeel_id = @stockId ORDER BY date ASC');
        res.status(200).json(result.recordset);
    } catch (error) {
        console.error('Error fetching MACD history:', error);
        res.status(500).send('Error fetching MACD history.');
    }
};

exports.getMACDAlerts = async (req, res) => {
    const { stockId } = req.params;
    try {
        const pool = await sql.connect(dbConfig);
        const canViewFormulas = await canRequesterViewFormulas(req, pool);
        const result = await pool.request()
            .input('stockId', sql.Int, stockId)
            .query(`
                SELECT 
                    a.date, a.type_melding, a.signal_line_value, a.prijs_op_moment, a.trade_amount,
                    CurrentCalc.selectiecriteria as score_on_date,
                    (CurrentCalc.waarde_verdeling - PrevCalc.waarde_verdeling) / NULLIF(PrevCalc.waarde_verdeling, 0) as diff_percentage
                FROM MACDAlerts a
                OUTER APPLY (
                    SELECT TOP 1 sc.waarde_verdeling, sc.period_end_date, sc.selectiecriteria
                    FROM stock_calculations sc
                    WHERE sc.stock_id = a.aandeel_id AND sc.period_end_date <= a.date
                    ORDER BY sc.period_end_date DESC
                ) as CurrentCalc
                OUTER APPLY (
                    SELECT TOP 1 sc_prev.waarde_verdeling
                    FROM stock_calculations sc_prev
                    WHERE sc_prev.stock_id = a.aandeel_id AND sc_prev.period_end_date < CurrentCalc.period_end_date
                    ORDER BY sc_prev.period_end_date DESC
                ) as PrevCalc
                WHERE a.aandeel_id = @stockId 
                  AND (
                    (a.type_melding = 'Koopsignaal' AND CurrentCalc.selectiecriteria = 5)
                    OR (a.type_melding = 'Verkoopsignaal')
                  )
                ORDER BY a.date ASC
            `);
        if (canViewFormulas) {
            return res.status(200).json(result.recordset);
        }
        const sanitized = result.recordset.map(r => ({
            ...r,
            is_wv_dropping: r.diff_percentage !== null && r.diff_percentage < 0,
            diff_percentage: r.diff_percentage === null ? null : (r.diff_percentage < 0 ? -1 : (r.diff_percentage > 0 ? 1 : 0)),
            trade_amount: (r.type_melding === 'Verkoopsignaal' && r.signal_line_value === null) ? null : r.trade_amount
        }));
        res.status(200).json(sanitized);
    } catch (error) {
        console.error('Error fetching MACD alerts:', error);
        res.status(500).send('Error fetching MACD alerts.');
    }
};

exports.getFundamentalDataForCalculation = async (req, res) => {
    const { calculationId } = req.params;
    try {
        const pool = await sql.connect(dbConfig);
        const calculationResult = await pool.request()
            .input('calculationId', sql.Int, calculationId)
            .query('SELECT stock_id, period_end_date FROM stock_calculations WHERE id = @calculationId');

        if (calculationResult.recordset.length === 0) {
            return res.status(404).send('Calculation not found.');
        }

        const { stock_id, period_end_date } = calculationResult.recordset[0];

        const lookbackDate = new Date(period_end_date);
        lookbackDate.setFullYear(lookbackDate.getFullYear() - 13);

        const fundamentalDataResult = await pool.request()
            .input('stockId', sql.Int, stock_id)
            .input('lookbackDate', sql.Date, lookbackDate)
            .input('endDate', sql.Date, new Date(period_end_date))
            .query(`SELECT period_end_date, data_type, value FROM fundamental_data WHERE stock_id = @stockId AND period_end_date BETWEEN @lookbackDate AND @endDate ORDER BY period_end_date DESC, data_type ASC`);

        res.status(200).json(fundamentalDataResult.recordset);
    } catch (error) {
        console.error('Error fetching fundamental data for calculation:', error);
        res.status(500).send('Error fetching fundamental data for calculation.');
    }
};


const summaryByDateCache = new Map();
const summaryByDateInFlight = new Map();
const SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minuten cache
const clearSummaryCache = () => summaryByDateCache.clear();
exports.clearSummaryCache = clearSummaryCache;

exports.getSummaryByDate = async (req, res) => {
    const { date } = req.query;

    if (!date) {
        return res.status(400).send('A date is required.');
    }

    const cacheKey = `summary_${date}`;
    const cached = summaryByDateCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < SUMMARY_CACHE_TTL_MS)) {
        const canViewFormulas = await canRequesterViewFormulas(req);
        return res.status(200).json(canViewFormulas ? cached.data : sanitizeSummaryRowsForBlackBox(cached.data));
    }

    if (summaryByDateInFlight.has(cacheKey)) {
        try {
            const data = await summaryByDateInFlight.get(cacheKey);
            const canViewFormulas = await canRequesterViewFormulas(req);
            return res.status(200).json(canViewFormulas ? data : sanitizeSummaryRowsForBlackBox(data));
        } catch (err) {
            return res.status(500).send('Error fetching calculations summary by date.');
        }
    }

    const computePromise = (async () => {
        const pool = await sql.connect(dbConfig);
        const query = `
            WITH CalculationsOnOrBeforeDate AS (
                SELECT 
                    sc.*,
                    ROW_NUMBER() OVER(PARTITION BY sc.stock_id ORDER BY sc.period_end_date DESC, sc.calculation_date DESC) as rn
                FROM 
                    stock_calculations sc
                WHERE 
                    CAST(sc.period_end_date AS DATE) <= @date
            ),
            LatestCalculations AS (
                SELECT * FROM CalculationsOnOrBeforeDate WHERE rn = 1
            ),
            HighestPreviousWaarde AS (
                SELECT 
                    lc.id as calculation_id,
                    MAX(prev_sc.waarde_verdeling) as highest_previous_waarde_verdeling
                FROM 
                    LatestCalculations lc
                LEFT JOIN 
                    stock_calculations prev_sc ON lc.stock_id = prev_sc.stock_id AND prev_sc.period_end_date < lc.period_end_date
                GROUP BY
                    lc.id
            ),
            PreviousWaarde AS (
                 SELECT 
                    lc.id as calculation_id,
                    prev.waarde_verdeling as previous_waarde_verdeling
                 FROM LatestCalculations lc
                 OUTER APPLY (
                    SELECT TOP 1 p.waarde_verdeling
                    FROM stock_calculations p
                    WHERE p.stock_id = lc.stock_id AND p.period_end_date < lc.period_end_date
                    ORDER BY p.period_end_date DESC
                 ) prev
            )
            SELECT 
                s.aandeel_id as stock_id,
                s.name,
                s.ticker_symbol,
                s.inWatchlist,
                s.inIdealePortfolio,
                at.type_name as asset_type_name,
                lc.id as calculation_id,
                lc.waarde_verdeling,
                lc.intrinsieke_waarde,
                lc.calculation_date,
                lc.period_end_date,
                lc.selectiecriteria,
                hpw.highest_previous_waarde_verdeling,
                pw.previous_waarde_verdeling,
                ldd.current_price,
                lm.current_signal_line,
                la.latest_alert_date,
                la.latest_trade_amount,
                la.type_melding as latest_alert_type
            FROM 
                stocks s
            LEFT JOIN
                LatestCalculations lc ON s.aandeel_id = lc.stock_id
            LEFT JOIN
                AssetTypes at ON s.asset_type_id = at.asset_type_id
            LEFT JOIN
                HighestPreviousWaarde hpw ON lc.id = hpw.calculation_id
            LEFT JOIN
                PreviousWaarde pw ON lc.id = pw.calculation_id
            OUTER APPLY (
                SELECT TOP 1 closing_price as current_price
                FROM DailyClosingPrices dcp
                WHERE dcp.aandeel_id = s.aandeel_id
                ORDER BY dcp.date DESC
            ) ldd
            OUTER APPLY (
                SELECT TOP 1 signalLine as current_signal_line
                FROM MACDValues mv
                WHERE mv.aandeel_id = s.aandeel_id
                ORDER BY mv.date DESC
            ) lm
            OUTER APPLY (
                SELECT TOP 1 date as latest_alert_date, trade_amount as latest_trade_amount, type_melding
                FROM MACDAlerts ma
                WHERE ma.aandeel_id = s.aandeel_id
                  AND ((ma.type_melding = 'Koopsignaal' AND ma.signal_line_value < 0) OR (ma.type_melding = 'Verkoopsignaal'))
                ORDER BY ma.date DESC
            ) la
            ORDER BY 
                ISNULL(lc.waarde_verdeling, 0) DESC, s.name ASC;
        `;
        const result = await pool.request()
            .input('date', sql.Date, date)
            .query(query);
        
        summaryByDateCache.set(cacheKey, { timestamp: Date.now(), data: result.recordset });
        return result.recordset;
    })();

    summaryByDateInFlight.set(cacheKey, computePromise);
    try {
        const data = await computePromise;
        const canViewFormulas = await canRequesterViewFormulas(req);
        return res.status(200).json(canViewFormulas ? data : sanitizeSummaryRowsForBlackBox(data));
    } catch (error) {
        console.error('Error fetching calculations summary by date:', error);
        return res.status(500).send('Error fetching calculations summary by date.');
    } finally {
        summaryByDateInFlight.delete(cacheKey);
    }
};

exports.deleteCalculation = async (req, res) => {
    const { id } = req.params;
    try {
        const pool = await sql.connect(dbConfig);
        const result = await pool.request()
            .input('id', sql.Int, id)
            .query('DELETE FROM stock_calculations WHERE id = @id');
        
        if (result.rowsAffected[0] > 0) {
            clearSummaryCache();
            res.status(200).json({ message: 'Calculation deleted successfully.' });
        } else {
            res.status(404).json({ message: 'Calculation not found.' });
        }
    } catch (error) {
        console.error('Error deleting calculation:', error);
        res.status(500).send('Error deleting calculation.');
    }
};

// ============================================================================
// BELGISCHE TOB & ETF KOSTEN PROFIELEN (Curvo Beurstaks ETF Checker Regels)
// ============================================================================
const CURVO_BELGIAN_ETF_REFERENCE = {
    'WEBN': {
        isin: 'IE0003XJA0J9',
        name: 'Amundi Prime All Country World UCITS ETF Acc',
        provider: 'Amundi',
        domicile: 'Ierland (EER)',
        indexName: 'Solactive GBS Global Markets Large & Mid Cap',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.07,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting + ultralage TER (0,07%/jaar). Zeer efficiënte wereld-ETF in EUR voor pensioenopbouw in België.'
    },
    'VGWL': {
        isin: 'IE00B3RBWM25',
        name: 'Vanguard FTSE All-World UCITS ETF (Dist)',
        provider: 'Vanguard',
        domicile: 'Ierland (EER)',
        indexName: 'FTSE All-World',
        dividendPolicy: 'DISTRIBUTING',
        dividendYieldPct: 1.85,
        terPct: 0.22,
        registeredInEea: true,
        registeredInBelgiumFsma: true,
        subfundRegisteredInBelgium: true,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% bij alle brokers (uitkerend/distribuerend compartiment in EER). Let op: op de uitbetaalde dividenden betaal je in België wel 30% roerende voorheffing.'
    },
    'VUSA': {
        isin: 'IE00B3XXRP09',
        name: 'Vanguard S&P 500 UCITS ETF (Dist)',
        provider: 'Vanguard',
        domicile: 'Ierland (EER)',
        indexName: 'S&P 500',
        dividendPolicy: 'DISTRIBUTING',
        dividendYieldPct: 1.25,
        terPct: 0.07,
        registeredInEea: true,
        registeredInBelgiumFsma: true,
        subfundRegisteredInBelgium: true,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% bij alle brokers (uitkerend/distribuerend compartiment in EER). Op dividenden geldt 30% Belgische roerende voorheffing.'
    },
    'VGWD': {
        isin: 'IE00B8GKDB10',
        name: 'Vanguard FTSE All-World High Dividend Yield UCITS ETF (Dist)',
        provider: 'Vanguard',
        domicile: 'Ierland (EER)',
        indexName: 'FTSE All-World High Dividend',
        dividendPolicy: 'DISTRIBUTING',
        dividendYieldPct: 3.10,
        terPct: 0.29,
        registeredInEea: true,
        registeredInBelgiumFsma: true,
        subfundRegisteredInBelgium: true,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB (distribuerende EER-ETF). Door het hogere dividendrendement (~3,1%) weegt de 30% Belgische roerende voorheffing op lange termijn zwaarder door.'
    },
    'SPYM': {
        isin: 'IE00B469F816',
        name: 'SPDR MSCI Emerging Markets UCITS ETF (Acc)',
        provider: 'SPDR (State Street)',
        domicile: 'Ierland (EER)',
        indexName: 'MSCI Emerging Markets',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.18,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting! Accumulerende EER-ETF die NIET in België bij de FSMA geregistreerd is (fiscaal meest optimale categorie in België).'
    },
    'VWCE': {
        isin: 'IE00BK5BQT80',
        name: 'Vanguard FTSE All-World UCITS ETF (USD) Accumulating',
        provider: 'Vanguard',
        domicile: 'Ierland (EER)',
        indexName: 'FTSE All-World',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.22,
        registeredInEea: true,
        registeredInBelgiumFsma: true,
        subfundRegisteredInBelgium: true,
        tobRatePct: 1.32,
        tobMaxCapEur: 4000,
        tobBrokerNote: '1,32% TOB! Omdat andere compartimenten van Vanguard Funds plc in België bij de FSMA geregistreerd zijn, valt dit kapitalisatie-compartiment onder het hoge Belgische TOB-tarief van 1,32%.'
    },
    'IWDA': {
        isin: 'IE00B4L5Y983',
        name: 'iShares Core MSCI World UCITS ETF USD (Acc)',
        provider: 'iShares (BlackRock)',
        domicile: 'Ierland (EER)',
        indexName: 'MSCI World (Ontwikkelde landen)',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.20,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting! Dit compartiment van iShares III plc is niet in België bij de FSMA geregistreerd en combineert daardoor het laagste TOB-tarief (0,12%) met belastingvrije herbelegging van dividenden.'
    },
    'EMIM': {
        isin: 'IE00BKM4GZ66',
        name: 'iShares Core MSCI EM IMI UCITS ETF USD (Acc)',
        provider: 'iShares (BlackRock)',
        domicile: 'Ierland (EER)',
        indexName: 'MSCI Emerging Markets IMI',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.18,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting (accumulerend EER-fonds, niet bij FSMA geregistreerd).'
    },
    'SWRD': {
        isin: 'IE00BFY0GT14',
        name: 'SPDR MSCI World UCITS ETF (Acc)',
        provider: 'SPDR (State Street)',
        domicile: 'Ierland (EER)',
        indexName: 'MSCI World',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.12,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting + lage TER (0,12%/jaar). Zeer populair alternatief voor IWDA/VWCE in België.'
    },
    'CSPX': {
        isin: 'IE00B5BMRT95',
        name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
        provider: 'iShares (BlackRock)',
        domicile: 'Ierland (EER)',
        indexName: 'S&P 500',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.07,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting (accumulerende S&P 500 tracker, niet bij FSMA geregistreerd in België).'
    },
    'VUAA': {
        isin: 'IE00BFMXXD54',
        name: 'Vanguard S&P 500 UCITS ETF (USD) Accumulating',
        provider: 'Vanguard',
        domicile: 'Ierland (EER)',
        indexName: 'S&P 500',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.07,
        registeredInEea: true,
        registeredInBelgiumFsma: true,
        subfundRegisteredInBelgium: true,
        tobRatePct: 1.32,
        tobMaxCapEur: 4000,
        tobBrokerNote: '1,32% TOB! Omdat Vanguard Funds plc andere compartimenten in België bij de FSMA heeft geregistreerd, rekenen Belgische brokers 1,32% TOB op dit kapitalisatie-compartiment.'
    },
    'IMIE': {
        isin: 'IE00B3YLTY66',
        name: 'SPDR MSCI ACWI IMI UCITS ETF (Acc)',
        provider: 'SPDR (State Street)',
        domicile: 'Ierland (EER)',
        indexName: 'MSCI ACWI IMI (All-World incl. Small Caps)',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.17,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting! Dekt wereldwijd grote, middelgrote én kleine bedrijven in één fonds zonder FSMA-registratie.'
    },
    'QDVE': {
        isin: 'IE00B3WJKG14',
        name: 'iShares S&P 500 Information Technology Sector UCITS ETF (Acc)',
        provider: 'iShares (BlackRock)',
        domicile: 'Ierland (EER)',
        indexName: 'S&P 500 Info Tech',
        dividendPolicy: 'ACCUMULATING',
        dividendYieldPct: 0,
        terPct: 0.15,
        registeredInEea: true,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.12,
        tobMaxCapEur: 1300,
        tobBrokerNote: '0,12% TOB + 0% dividendbelasting (iShares V plc compartiment niet in België geregistreerd).'
    }
};

function buildBelgianTaxProfile(stock) {
    const rawTicker = String(stock.ticker || '').toUpperCase();
    const cleanTicker = rawTicker.replace(/\.(DE|AS|BR|PA|L|MI)$/i, '');
    const assetType = String(stock.asset_type_name || 'STOCK').toUpperCase();
    const isin = String(stock.isin || '').toUpperCase();

    if (assetType === 'CRYPTO' || rawTicker.endsWith('-EUR') || rawTicker.endsWith('-USD')) {
        return {
            assetCategory: 'CRYPTO',
            tobRatePct: 0,
            tobMaxCapEur: 0,
            tobBadge: '0,00% TOB (Vrijgesteld)',
            dividendPolicy: 'NONE',
            dividendYieldPct: 0,
            terPct: 0,
            withholdingTaxPct: 0,
            domicile: 'Gedecentraliseerd / Crypto',
            registeredInEea: false,
            registeredInBelgiumFsma: false,
            tobReason: 'Cryptomunten zijn in België vrijgesteld van beurstaks (0% TOB).'
        };
    }

    if (assetType === 'ETF' || CURVO_BELGIAN_ETF_REFERENCE[cleanTicker]) {
        const ref = CURVO_BELGIAN_ETF_REFERENCE[cleanTicker];
        if (ref) {
            return {
                assetCategory: 'ETF',
                isin: isin || ref.isin,
                provider: ref.provider,
                indexName: ref.indexName,
                domicile: ref.domicile,
                registeredInEea: ref.registeredInEea,
                registeredInBelgiumFsma: ref.registeredInBelgiumFsma,
                subfundRegisteredInBelgium: ref.subfundRegisteredInBelgium,
                tobRatePct: ref.tobRatePct,
                tobMaxCapEur: ref.tobMaxCapEur,
                tobBadge: `${ref.tobRatePct.toFixed(2).replace('.', ',')}% TOB (max. €${ref.tobMaxCapEur})`,
                dividendPolicy: ref.dividendPolicy,
                dividendYieldPct: ref.dividendYieldPct,
                terPct: ref.terPct,
                withholdingTaxPct: ref.dividendPolicy === 'DISTRIBUTING' ? 30 : 0,
                tobReason: ref.tobBrokerNote
            };
        }

        const isEeaIsin = isin.startsWith('IE') || isin.startsWith('LU') || isin.startsWith('FR') || isin.startsWith('DE') || isin.startsWith('NL');
        const isDist = /DIST|DIV|INC/i.test(stock.name || '');
        const tobRatePct = isEeaIsin ? 0.12 : 0.35;
        const tobMaxCapEur = isEeaIsin ? 1300 : 1600;
        return {
            assetCategory: 'ETF',
            isin: isin || '-',
            provider: 'ETF Provider',
            indexName: stock.name,
            domicile: isEeaIsin ? 'EER (UCITS)' : 'Buiten EER',
            registeredInEea: isEeaIsin,
            registeredInBelgiumFsma: false,
            subfundRegisteredInBelgium: false,
            tobRatePct,
            tobMaxCapEur,
            tobBadge: `${tobRatePct.toFixed(2).replace('.', ',')}% TOB (max. €${tobMaxCapEur})`,
            dividendPolicy: isDist ? 'DISTRIBUTING' : 'ACCUMULATING',
            dividendYieldPct: isDist ? 1.8 : 0,
            terPct: 0.20,
            withholdingTaxPct: isDist ? 30 : 0,
            tobReason: isEeaIsin
                ? '0,12% TOB voor EER-geregistreerde ETF zonder FSMA-registratie in België (max. €1.300).'
                : '0,35% TOB voor ETF geregistreerd buiten de EER (max. €1.600).'
        };
    }

    // Individueel Aandeel (0,35% TOB in België, max €1.600)
    const isUsStock = !rawTicker.includes('.') && (!isin || isin.startsWith('US'));
    return {
        assetCategory: 'STOCK',
        isin: isin || (isUsStock ? 'VS Beursnotering' : 'EU Beursnotering'),
        provider: stock.exchange_name || 'Beurs',
        indexName: 'Individueel Aandeel',
        domicile: isUsStock ? 'Verenigde Staten (NYSE/NASDAQ)' : 'Europa',
        registeredInEea: !isUsStock,
        registeredInBelgiumFsma: false,
        subfundRegisteredInBelgium: false,
        tobRatePct: 0.35,
        tobMaxCapEur: 1600,
        tobBadge: '0,35% TOB (max. €1.600)',
        dividendPolicy: 'STOCK_OPTIONAL_DIV',
        dividendYieldPct: 0.8,
        terPct: 0,
        withholdingTaxPct: 30,
        tobReason: 'Individuele aandelen vallen in België altijd onder het standaard TOB-tarief van 0,35% bij zowel aankoop als verkoop (geplafonneerd op €1.600 per order).'
    };
}

function formatTimeSinceDateLabel(dateStr) {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '-';
    const now = new Date();
    const diffDays = Math.max(0, Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24)));
    if (diffDays <= 3) return 'Op hoogste punt (deze week)';
    if (diffDays < 31) return `${diffDays} dagen geleden`;
    const months = Math.floor(diffDays / 30.4375);
    if (months < 12) {
        const remDays = Math.floor(diffDays % 30.4375);
        return remDays >= 7 ? `${months} mnd, ${remDays}d geleden` : `${months} maand${months === 1 ? '' : 'en'} geleden`;
    }
    const years = Math.floor(months / 12);
    const remMonths = months % 12;
    return remMonths > 0
        ? `${years} jaar, ${remMonths} mnd geleden`
        : `${years} jaar geleden`;
}

let marketExplorerCache = { timestamp: 0, data: null };
const MARKET_EXPLORER_TTL_MS = 2 * 60 * 1000;

exports.getMarketExplorerData = async (req, res) => {
    try {
        if (marketExplorerCache.data && (Date.now() - marketExplorerCache.timestamp < MARKET_EXPLORER_TTL_MS) && req.query.force !== 'true') {
            return res.status(200).json(marketExplorerCache.data);
        }

        const pool = await sql.connect(dbConfig);

        const [stocksRes, pricesRes, fundsRes] = await Promise.all([
            pool.request().query(`
                SELECT
                    s.aandeel_id AS stock_id,
                    s.ticker_symbol AS ticker,
                    s.name,
                    s.isin,
                    s.asset_type_id,
                    ISNULL(at.type_name, 'STOCK') AS asset_type_name,
                    ISNULL(se.name, 'NASDAQ') AS exchange_name
                FROM Stocks s
                LEFT JOIN AssetTypes at ON s.asset_type_id = at.asset_type_id
                LEFT JOIN StockExchange se ON s.stock_exchange_id = se.stock_exchange_id
                ORDER BY s.ticker_symbol ASC
            `),
            pool.request().query(`
                SELECT aandeel_id, CAST(date AS DATE) AS date, closing_price
                FROM DailyClosingPrices
                WHERE closing_price > 0
                ORDER BY aandeel_id ASC, date ASC
            `),
            pool.request().query(`
                WITH RecentQuarters AS (
                    SELECT
                        stock_id,
                        period_end_date,
                        DENSE_RANK() OVER (PARTITION BY stock_id ORDER BY period_end_date DESC) AS q_rank
                    FROM fundamental_data
                )
                SELECT fd.stock_id, fd.period_end_date, fd.data_type, fd.value, fd.fp_id
                FROM fundamental_data fd
                INNER JOIN (
                    SELECT DISTINCT stock_id, period_end_date
                    FROM RecentQuarters
                    WHERE q_rank <= 6
                ) rq ON fd.stock_id = rq.stock_id AND fd.period_end_date = rq.period_end_date
                WHERE fd.data_type IN (
                    'LiabilitiesCurrent', 'Liabilities', 'StockholdersEquity',
                    'NetIncomeLoss', 'NetCashProvidedByUsedInOperatingActivities',
                    'PurchasesOfPropertyAndEquipment', 'WeightedAverageNumberOfDilutedSharesOutstanding'
                )
                ORDER BY fd.stock_id ASC, fd.period_end_date ASC
            `)
        ]);

        const pricesByStock = new Map();
        for (const p of (pricesRes.recordset || [])) {
            if (!pricesByStock.has(p.aandeel_id)) pricesByStock.set(p.aandeel_id, []);
            pricesByStock.get(p.aandeel_id).push({
                dateStr: p.date instanceof Date ? p.date.toISOString().split('T')[0] : String(p.date).split('T')[0],
                price: Number(p.closing_price)
            });
        }

        // Bereken basis fundamentele kerncijfers (algemene Yahoo Finance / SEC data zonder strategie-formules)
        const fundamentalsByStock = new Map();
        const rawFundsByStock = new Map();
        for (const r of (fundsRes.recordset || [])) {
            if (!rawFundsByStock.has(r.stock_id)) rawFundsByStock.set(r.stock_id, {});
            const byDate = rawFundsByStock.get(r.stock_id);
            const dStr = r.period_end_date instanceof Date ? r.period_end_date.toISOString().split('T')[0] : String(r.period_end_date).split('T')[0];
            if (!byDate[dStr]) byDate[dStr] = { date: dStr, fp_id: r.fp_id };
            if (r.data_type === 'NetCashProvidedByUsedInOperatingActivities' && r.fp_id) byDate[dStr].fp_id = r.fp_id;
            byDate[dStr][r.data_type] = Number(r.value);
        }

        for (const [sid, byDate] of rawFundsByStock.entries()) {
            const quarters = Object.values(byDate).sort((a, b) => new Date(a.date) - new Date(b.date));
            if (quarters.length === 0) continue;

            quarters.forEach((row, i) => {
                const prevRow = i > 0 ? quarters[i - 1] : null;
                const cumFCF = (row.NetCashProvidedByUsedInOperatingActivities || 0) - (row.PurchasesOfPropertyAndEquipment || 0);
                row.fcf_q = (prevRow && row.fp_id !== 1 && row.fp_id !== 5)
                    ? cumFCF - ((prevRow.NetCashProvidedByUsedInOperatingActivities || 0) - (prevRow.PurchasesOfPropertyAndEquipment || 0))
                    : cumFCF;
                const cumNI = row.NetIncomeLoss || 0;
                row.ni_q = (prevRow && row.fp_id !== 1 && row.fp_id !== 5)
                    ? cumNI - (prevRow.NetIncomeLoss || 0)
                    : cumNI;
            });

            const last4 = quarters.slice(-4);
            const latestQ = quarters[quarters.length - 1];
            const fcfTtm = last4.reduce((s, q) => s + (q.fcf_q || 0), 0);
            const netIncomeTtm = last4.reduce((s, q) => s + (q.ni_q || 0), 0);
            const equity = latestQ.StockholdersEquity || null;
            const totalLiabilities = latestQ.Liabilities || null;
            const currentLiabilities = latestQ.LiabilitiesCurrent || 0;
            const longTermDebt = totalLiabilities !== null ? Math.max(0, totalLiabilities - currentLiabilities) : null;
            const shares = latestQ.WeightedAverageNumberOfDilutedSharesOutstanding || null;
            const roePct = (equity && equity > 0) ? +((netIncomeTtm / equity) * 100).toFixed(2) : null;
            const debtToEquity = (equity && equity > 0 && longTermDebt !== null) ? +(longTermDebt / equity).toFixed(2) : null;
            const epsTtm = (shares && shares > 0) ? +(netIncomeTtm / shares).toFixed(2) : null;

            fundamentalsByStock.set(sid, {
                latestQuarterDate: latestQ.date,
                fcfTtm,
                netIncomeTtm,
                equity,
                longTermDebt,
                sharesOutstanding: shares,
                roePct,
                debtToEquity,
                epsTtm
            });
        }

        const now = new Date();
        const oneYearAgoStr = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).toISOString().split('T')[0];

        const items = (stocksRes.recordset || []).map(stock => {
            const pList = pricesByStock.get(stock.stock_id) || [];
            const n = pList.length;
            const currentPrice = n > 0 ? pList[n - 1].price : null;
            const lastPriceDate = n > 0 ? pList[n - 1].dateStr : null;

            let athPrice = null;
            let athDate = null;
            let high52w = null;
            let high52wDate = null;
            let low52w = null;
            let low52wDate = null;

            for (let i = 0; i < n; i++) {
                const pt = pList[i];
                if (athPrice === null || pt.price >= athPrice) {
                    athPrice = pt.price;
                    athDate = pt.dateStr;
                }
                if (pt.dateStr >= oneYearAgoStr) {
                    if (high52w === null || pt.price >= high52w) {
                        high52w = pt.price;
                        high52wDate = pt.dateStr;
                    }
                    if (low52w === null || pt.price <= low52w) {
                        low52w = pt.price;
                        low52wDate = pt.dateStr;
                    }
                }
            }

            if (high52w === null && athPrice !== null) {
                high52w = athPrice;
                high52wDate = athDate;
                low52w = currentPrice;
                low52wDate = lastPriceDate;
            }

            const drawdownFromAthPct = (currentPrice && athPrice && athPrice > 0)
                ? +(((currentPrice - athPrice) / athPrice) * 100).toFixed(2)
                : null;
            const daysSinceAth = athDate
                ? Math.max(0, Math.floor((now.getTime() - new Date(athDate).getTime()) / (1000 * 60 * 60 * 24)))
                : null;
            const timeSinceAthLabel = formatTimeSinceDateLabel(athDate);

            const drawdownFrom52wHighPct = (currentPrice && high52w && high52w > 0)
                ? +(((currentPrice - high52w) / high52w) * 100).toFixed(2)
                : null;
            const range52wPositionPct = (currentPrice && high52w && low52w && high52w > low52w)
                ? Math.max(0, Math.min(100, Math.round(((currentPrice - low52w) / (high52w - low52w)) * 100)))
                : 50;

            const getReturnOverTradingDays = (daysBack) => {
                if (!currentPrice || n <= daysBack) return null;
                const refPrice = pList[Math.max(0, n - 1 - daysBack)].price;
                return refPrice > 0 ? +(((currentPrice - refPrice) / refPrice) * 100).toFixed(2) : null;
            };

            const return1mPct = getReturnOverTradingDays(21);
            const return3mPct = getReturnOverTradingDays(63);
            const return1yPct = getReturnOverTradingDays(252);
            const return3yPct = getReturnOverTradingDays(756);
            const return5yPct = getReturnOverTradingDays(1260);

            const calcSma = (window) => {
                if (n < window) return null;
                const slice = pList.slice(-window);
                return +(slice.reduce((s, p) => s + p.price, 0) / slice.length).toFixed(2);
            };
            const sma50 = calcSma(50);
            const sma200 = calcSma(200);

            const fund = fundamentalsByStock.get(stock.stock_id) || null;
            const peRatio = (currentPrice && fund?.epsTtm && fund.epsTtm > 0)
                ? +(currentPrice / fund.epsTtm).toFixed(1)
                : null;
            const marketCap = (currentPrice && fund?.sharesOutstanding && fund.sharesOutstanding > 0)
                ? +(currentPrice * fund.sharesOutstanding)
                : null;
            const fcfYieldPct = (marketCap && marketCap > 0 && fund?.fcfTtm)
                ? +((fund.fcfTtm / marketCap) * 100).toFixed(2)
                : null;

            const taxProfile = buildBelgianTaxProfile(stock);
            const isEurPrice = String(stock.ticker || '').endsWith('.DE') ||
                String(stock.ticker || '').endsWith('.AS') ||
                String(stock.ticker || '').endsWith('.BR') ||
                String(stock.ticker || '').endsWith('-EUR') ||
                taxProfile.assetCategory === 'ETF';

            return {
                stock_id: stock.stock_id,
                ticker: stock.ticker,
                name: stock.name,
                isin: stock.isin || taxProfile.isin || null,
                exchange_name: stock.exchange_name,
                asset_type_name: taxProfile.assetCategory,
                currency: isEurPrice ? 'EUR' : 'USD',
                currentPrice,
                lastPriceDate,
                athPrice,
                athDate,
                drawdownFromAthPct,
                daysSinceAth,
                timeSinceAthLabel,
                high52w,
                high52wDate,
                low52w,
                low52wDate,
                drawdownFrom52wHighPct,
                range52wPositionPct,
                return1mPct,
                return3mPct,
                return1yPct,
                return3yPct,
                return5yPct,
                sma50,
                sma200,
                fundamentals: fund ? {
                    ...fund,
                    peRatio,
                    marketCap,
                    fcfYieldPct
                } : null,
                taxProfile
            };
        });

        // Voeg populaire Belgische referentie-ETF's (Curvo Beurstaks Checker catalogus) toe voor de TOB & ETF vergelijker
        const existingCleanTickers = new Set(items.map(i => String(i.ticker || '').toUpperCase().replace(/\.(DE|AS|BR|PA|L|MI)$/i, '')));
        const curvoCatalog = [];

        items.filter(i => i.asset_type_name === 'ETF').forEach(etfItem => {
            curvoCatalog.push({
                ...etfItem.taxProfile,
                ticker: etfItem.ticker,
                cleanTicker: String(etfItem.ticker || '').replace(/\.(DE|AS|BR|PA|L|MI)$/i, ''),
                name: etfItem.name,
                stock_id: etfItem.stock_id,
                inDatabase: true,
                currentPrice: etfItem.currentPrice,
                drawdownFromAthPct: etfItem.drawdownFromAthPct,
                timeSinceAthLabel: etfItem.timeSinceAthLabel,
                return1yPct: etfItem.return1yPct
            });
        });

        Object.entries(CURVO_BELGIAN_ETF_REFERENCE).forEach(([cleanTick, ref]) => {
            if (!existingCleanTickers.has(cleanTick)) {
                curvoCatalog.push({
                    assetCategory: 'ETF',
                    ticker: `${cleanTick}.DE`,
                    cleanTicker: cleanTick,
                    name: ref.name,
                    isin: ref.isin,
                    provider: ref.provider,
                    domicile: ref.domicile,
                    indexName: ref.indexName,
                    dividendPolicy: ref.dividendPolicy,
                    dividendYieldPct: ref.dividendYieldPct,
                    terPct: ref.terPct,
                    withholdingTaxPct: ref.dividendPolicy === 'DISTRIBUTING' ? 30 : 0,
                    registeredInEea: ref.registeredInEea,
                    registeredInBelgiumFsma: ref.registeredInBelgiumFsma,
                    subfundRegisteredInBelgium: ref.subfundRegisteredInBelgium,
                    tobRatePct: ref.tobRatePct,
                    tobMaxCapEur: ref.tobMaxCapEur,
                    tobBadge: `${ref.tobRatePct.toFixed(2).replace('.', ',')}% TOB (max. €${ref.tobMaxCapEur})`,
                    tobReason: ref.tobBrokerNote,
                    inDatabase: false,
                    currentPrice: null
                });
            }
        });

        const payload = {
            items,
            curvoEtfCatalog: curvoCatalog
        };
        marketExplorerCache = { timestamp: Date.now(), data: payload };
        return res.status(200).json(payload);
    } catch (error) {
        console.error('Error in getMarketExplorerData:', error);
        return res.status(500).json({ message: 'Fout bij ophalen van algemene markt- en TOB-data.' });
    }
};

exports.performCalculations = performCalculations;
