// controllers/availableBalanceController.js
const { sql, config } = require('../config/database');
const { getEffectiveUserId } = require('../middleware/authMiddleware');

// Functie om alle beschikbare saldo types op te halen
const getBalanceTypes = async (req, res) => {
    try {
        const request = new sql.Request();
        const result = await request.query`SELECT balance_type_id, type_name FROM AvailableBalanceTypes ORDER BY balance_type_id`;
        res.status(200).json(result.recordset);
    } catch (err) {
        console.error('Fout bij ophalen saldo types:', err);
        res.status(500).json({ message: 'Fout bij het ophalen van saldo types.', error: err.message });
    }
};

// ============================================================================
// GEBRUIKERSSPECIFIEKE CASH REKENINGEN & NOODBUFFER / DOELEN
// ============================================================================
async function ensureCashAccountsTableAndSeed(pool, userId) {
    await pool.request().query(`
        IF OBJECT_ID('PF_UserCashAccounts', 'U') IS NULL
        BEGIN
            CREATE TABLE PF_UserCashAccounts (
                account_id INT IDENTITY(1,1) PRIMARY KEY,
                user_id INT NOT NULL,
                name NVARCHAR(100) NOT NULL,
                balance_type_id INT NULL,
                amount DECIMAL(18,2) NOT NULL DEFAULT 0,
                purpose VARCHAR(40) NOT NULL DEFAULT 'INVESTING',
                include_in_investable BIT NOT NULL DEFAULT 1,
                monthly_fixed_expenses DECIMAL(18,2) NOT NULL DEFAULT 0,
                buffer_months INT NOT NULL DEFAULT 6,
                buffer_mode VARCHAR(20) NOT NULL DEFAULT 'MULTIPLIER',
                fixed_buffer_amount DECIMAL(18,2) NOT NULL DEFAULT 0,
                is_auto_broker BIT NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL DEFAULT GETDATE(),
                updated_at DATETIME NOT NULL DEFAULT GETDATE()
            );
        END
        IF COL_LENGTH('PF_UserCashAccounts', 'buffer_mode') IS NULL
        BEGIN
            ALTER TABLE PF_UserCashAccounts ADD buffer_mode VARCHAR(20) NOT NULL DEFAULT 'MULTIPLIER';
        END
        IF COL_LENGTH('PF_UserCashAccounts', 'fixed_buffer_amount') IS NULL
        BEGIN
            ALTER TABLE PF_UserCashAccounts ADD fixed_buffer_amount DECIMAL(18,2) NOT NULL DEFAULT 0;
        END
    `);

    const countRes = await pool.request()
        .input('userId', sql.Int, userId)
        .query('SELECT COUNT(*) AS cnt FROM PF_UserCashAccounts WHERE user_id = @userId');

    if ((countRes.recordset[0]?.cnt || 0) === 0) {
        // Seed automatisch vanuit bestaande AvailableBalances zodat niets verloren gaat
        const existingRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                WITH Latest AS (
                    SELECT ab.balance_type_id, abt.type_name, ab.amount,
                           ROW_NUMBER() OVER (PARTITION BY ab.balance_type_id ORDER BY ab.update_date DESC, ab.balance_id DESC) AS rn
                    FROM AvailableBalances ab
                    JOIN AvailableBalanceTypes abt ON ab.balance_type_id = abt.balance_type_id
                    WHERE ab.user_id = @userId
                )
                SELECT balance_type_id, type_name, amount FROM Latest WHERE rn = 1
            `);

        const rows = (existingRes.recordset || []).filter(r => Number(r.amount || 0) > 0);
        if (rows.length > 0) {
            for (const r of rows) {
                const lower = (r.type_name || '').toLowerCase();
                const isBroker = Number(r.balance_type_id) === 1 || Number(r.balance_type_id) === 2;
                const isSavings = lower.includes('spaar');
                const purpose = isSavings ? 'EMERGENCY_BUFFER' : 'INVESTING';
                const includeInInvestable = isSavings ? 0 : 1;

                await pool.request()
                    .input('userId', sql.Int, userId)
                    .input('name', sql.NVarChar(100), r.type_name)
                    .input('btId', sql.Int, r.balance_type_id)
                    .input('amt', sql.Decimal(18, 2), Number(r.amount || 0))
                    .input('purpose', sql.VarChar(40), purpose)
                    .input('inc', sql.Bit, includeInInvestable)
                    .input('isBroker', sql.Bit, isBroker ? 1 : 0)
                    .query(`
                        INSERT INTO PF_UserCashAccounts (user_id, name, balance_type_id, amount, purpose, include_in_investable, is_auto_broker)
                        VALUES (@userId, @name, @btId, @amt, @purpose, @inc, @isBroker)
                    `);
            }
        } else {
            // Voor nieuwe gebruikers zonder bestaande AvailableBalances:
            // laat PF_UserCashAccounts leeg zodat de Budget Onboarding Wizard direct opent
            // en ze zelf hun eigen zicht-/spaarrekeningen kunnen aanmaken (zonder ongevraagde Etoro/Degiro rekeningen).
        }
    }
}

function computeAccountCashflowMinRequired(account, accItems, safetyBuffer, startDateObj = new Date()) {
    const start = new Date(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate());
    const activeItems = (accItems || []).filter(i => i.is_active !== false && Number(i.amount) > 0);
    const accountId = Number(account.account_id);

    const getEffectiveSign = (it) => {
        if (it.item_type === 'INCOME') return 1;
        if (it.item_type === 'TRANSFER') {
            return Number(it.target_account_id) === accountId ? 1 : -1;
        }
        return -1;
    };

    const getMonthlyFactor = (freq) => {
        if (freq === 'QUARTERLY') return 1 / 3;
        if (freq === 'SEMI_ANNUAL') return 1 / 6;
        if (freq === 'ANNUAL') return 1 / 12;
        return 1;
    };

    let monthlyIncomeAvg = 0;
    activeItems.forEach(it => {
        const sign = getEffectiveSign(it);
        const factor = getMonthlyFactor(it.frequency || 'MONTHLY');
        const amt = Number(it.amount) || 0;
        if (sign > 0) monthlyIncomeAvg += amt * factor;
    });

    // Zelfde horizon-regel als de Cashflow-engine in de frontend
    const HORIZON = monthlyIncomeAvg > 0 ? 62 : 31;

    const itemHitsDate = (it, dateObj) => {
        const y = dateObj.getFullYear();
        const m0 = dateObj.getMonth();
        const m1 = m0 + 1;
        const d = dateObj.getDate();
        const daysInMonth = new Date(y, m0 + 1, 0).getDate();
        const targetDay = Math.min(Number(it.day_of_month) || 1, daysInMonth);
        if (d !== targetDay) return false;

        const freq = (it.frequency || 'MONTHLY').toUpperCase();
        if (freq === 'MONTHLY') return true;
        const bm = Number(it.billing_month) || 1;
        if (freq === 'ANNUAL') return m1 === bm;
        if (freq === 'SEMI_ANNUAL') return ((m1 - bm + 12) % 6) === 0;
        if (freq === 'QUARTERLY') return ((m1 - bm + 12) % 3) === 0;
        return true;
    };

    let cum = 0;
    let minCum = 0;
    for (let t = 0; t <= HORIZON; t++) {
        const d = new Date(start);
        d.setDate(start.getDate() + t);
        let netFlow = 0;
        for (const it of activeItems) {
            if (itemHitsDate(it, d)) {
                const amt = Number(it.amount) || 0;
                netFlow += getEffectiveSign(it) * amt;
            }
        }
        cum += netFlow;
        if (cum < minCum) minCum = cum;
    }

    const buf = Math.max(0, Number(safetyBuffer || 0));
    return +(buf + Math.max(0, -minCum)).toFixed(2);
}

function formatCashAccountsSummary(accounts, cashflowItems = []) {
    let totalAllCash = 0;
    let totalRequiredBuffers = 0;
    let totalMinRequiredAll = 0;
    let investableSaldoSum = 0;
    let investableMinRequiredSum = 0;
    let lockedSavingsCash = 0;
    let emergencyBufferCurrent = 0;

    const todayObj = new Date();

    const formatted = accounts.map(a => {
        const amt = Number(a.amount || 0);
        const monthlyExp = Number(a.monthly_fixed_expenses || 0);
        const bufMonths = Number(a.buffer_months || 6);
        const bufMode = (a.buffer_mode || 'MULTIPLIER').toUpperCase();
        const fixedBuf = Number(a.fixed_buffer_amount || 0);
        const hasBufferPurpose = a.purpose === 'EMERGENCY_BUFFER' || a.purpose === 'DAILY_EXPENSES';

        let requiredBuffer = 0;
        if (hasBufferPurpose || (bufMode === 'FIXED' && fixedBuf > 0) || monthlyExp > 0) {
            requiredBuffer = bufMode === 'FIXED'
                ? Math.max(0, +fixedBuf.toFixed(2))
                : Math.max(0, +(monthlyExp * bufMonths).toFixed(2));
        }

        const accId = Number(a.account_id);
        const accItems = (cashflowItems || []).filter(it =>
            Number(it.account_id) === accId ||
            (it.item_type === 'TRANSFER' && Number(it.target_account_id) === accId)
        );

        // nuMinNodig = buffer + gereserveerde/aankomende vaste lasten tot volgende inkomst
        const nuMinNodig = computeAccountCashflowMinRequired(a, accItems, requiredBuffer, todayObj);
        const vrijBesteedbaar = +(amt - nuMinNodig).toFixed(2);

        totalAllCash += amt;
        totalRequiredBuffers += requiredBuffer;
        totalMinRequiredAll += nuMinNodig;

        if (Boolean(a.include_in_investable)) {
            investableSaldoSum += amt;
            investableMinRequiredSum += nuMinNodig;
        } else {
            lockedSavingsCash += amt;
        }

        if (hasBufferPurpose || requiredBuffer > 0) {
            emergencyBufferCurrent += amt;
        }

        const accountSurplusOrDeficit = +(amt - requiredBuffer).toFixed(2);

        return {
            account_id: a.account_id,
            name: a.name,
            balance_type_id: a.balance_type_id,
            amount: +amt.toFixed(2),
            purpose: a.purpose || 'INVESTING',
            include_in_investable: Boolean(a.include_in_investable),
            buffer_mode: bufMode,
            monthly_fixed_expenses: +monthlyExp.toFixed(2),
            buffer_months: bufMonths,
            fixed_buffer_amount: +fixedBuf.toFixed(2),
            required_buffer: requiredBuffer,
            min_required_today: nuMinNodig,
            free_to_spend_today: vrijBesteedbaar,
            surplus_or_deficit: accountSurplusOrDeficit,
            is_auto_broker: Boolean(a.is_auto_broker),
            updated_at: a.updated_at
        };
    });

    // Nieuwe rekenregels:
    // 1. Totaal Vrij Besteedbaar (alle rekeningen) = SUM(saldo) - SUM(nuMinNodig)
    const totalFreeToSpend = +(totalAllCash - totalMinRequiredAll).toFixed(2);
    // 2. Belegbaar Overschot (enkel include_in_investable === true) = SUM(saldo) - SUM(nuMinNodig)
    const investableRaw = +(investableSaldoSum - investableMinRequiredSum).toFixed(2);
    const investableCash = Math.max(0, investableRaw);
    const bufferShortfall = Math.max(0, +(-investableRaw).toFixed(2));

    return {
        accounts: formatted,
        totalAllCash: +totalAllCash.toFixed(2),
        eligibleCashPool: +investableSaldoSum.toFixed(2),
        totalFreeToSpend,
        investableRaw,
        investableCash,
        nonInvestableCash: +(totalAllCash - investableCash).toFixed(2),
        lockedSavingsCash: +lockedSavingsCash.toFixed(2),
        emergencyBufferCurrent: +emergencyBufferCurrent.toFixed(2),
        emergencyBufferTarget: +totalRequiredBuffers.toFixed(2),
        bufferShortfall
    };
}

async function fetchUserCashflowItemsSafe(pool, userId) {
    try {
        const res = await pool.request()
            .input('userId', sql.Int, userId)
            .query(`
                IF OBJECT_ID('PF_CashflowItems', 'U') IS NOT NULL
                BEGIN
                    SELECT item_id, account_id, target_account_id, day_of_month, description,
                           item_type, amount, is_active, frequency, billing_month
                    FROM PF_CashflowItems
                    WHERE is_active = 1
                      AND (
                          user_id = @userId
                          OR account_id IN (SELECT account_id FROM PF_UserCashAccounts WHERE user_id = @userId)
                          OR target_account_id IN (SELECT account_id FROM PF_UserCashAccounts WHERE user_id = @userId)
                      )
                END
            `);
        return res.recordset || [];
    } catch {
        return [];
    }
}

async function syncUserCashAccountsToAvailableBalances(pool, userId) {
    const accRes = await pool.request()
        .input('userId', sql.Int, userId)
        .query('SELECT * FROM PF_UserCashAccounts WHERE user_id = @userId');
    const cfItems = await fetchUserCashflowItemsSafe(pool, userId);

    const summary = formatCashAccountsSummary(accRes.recordset || [], cfItems);
    const investableCash = summary.investableCash;

    // Verdeel het netto belegbare cashbedrag naar AvailableBalances zodat alle strategieën (Pensioen, Losse Aandelen, etc.)
    // exact rekening houden met het buffertekort of -overschot.
    const typesRes = await pool.request().query('SELECT balance_type_id FROM AvailableBalanceTypes');
    const updateDate = new Date();

    // Behoud verhouding voor broker types indien belegbaar >= som van broker cash, anders schaal proportioneel terug
    let remainingToDistribute = investableCash;
    const brokerAccounts = summary.accounts.filter(a => a.include_in_investable && (a.balance_type_id === 1 || a.balance_type_id === 2));
    const byType = new Map();

    for (const ba of brokerAccounts) {
        const alloc = Math.min(remainingToDistribute, Math.max(0, ba.amount));
        byType.set(Number(ba.balance_type_id), (byType.get(Number(ba.balance_type_id)) || 0) + alloc);
        remainingToDistribute = Math.max(0, remainingToDistribute - alloc);
    }
    byType.set(7, remainingToDistribute);

    for (const t of (typesRes.recordset || [])) {
        const val = Math.round(((byType.get(t.balance_type_id) || 0)) * 100) / 100;
        await pool.request()
            .input('user_id', sql.Int, userId)
            .input('balance_type_id', sql.Int, t.balance_type_id)
            .input('amount', sql.Decimal(18, 2), val)
            .input('update_date', sql.Date, updateDate)
            .query(`
                MERGE INTO AvailableBalances AS target
                USING (SELECT @user_id AS user_id, @balance_type_id AS balance_type_id, @update_date AS update_date) AS source
                ON target.user_id = source.user_id AND target.balance_type_id = source.balance_type_id AND target.update_date = source.update_date
                WHEN MATCHED THEN UPDATE SET amount = @amount
                WHEN NOT MATCHED THEN INSERT (user_id, balance_type_id, amount, update_date) VALUES (@user_id, @balance_type_id, @amount, @update_date);
            `);
    }
}

// Functie om de meest recente beschikbare vermogensdata op te halen voor de ingelogde gebruiker
const getLatestAvailableBalance = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const pool = await sql.connect(config);
        await ensureCashAccountsTableAndSeed(pool, userId);

        const accRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query('SELECT * FROM PF_UserCashAccounts WHERE user_id = @userId ORDER BY is_auto_broker DESC, account_id ASC');
        const cfItems = await fetchUserCashflowItemsSafe(pool, userId);

        const summary = formatCashAccountsSummary(accRes.recordset || [], cfItems);

        const lastUpdateDateResult = await pool.request()
            .input('userId', sql.Int, userId)
            .query('SELECT MAX(updated_at) AS last_update_date FROM PF_UserCashAccounts WHERE user_id = @userId');
        const lastUpdateDate = lastUpdateDateResult.recordset[0]?.last_update_date || null;

        const balances = {};
        summary.accounts.forEach(a => {
            if (a.include_in_investable) {
                balances[a.name] = a.amount;
            }
        });

        res.status(200).json({
            totalAmount: summary.investableCash,
            investableRaw: summary.investableRaw,
            totalFreeToSpend: summary.totalFreeToSpend,
            totalAllCash: summary.totalAllCash,
            eligibleCashPool: summary.eligibleCashPool,
            nonInvestableCash: summary.nonInvestableCash,
            emergencyBufferCurrent: summary.emergencyBufferCurrent,
            emergencyBufferTarget: summary.emergencyBufferTarget,
            bufferShortfall: summary.bufferShortfall,
            lastUpdateDate,
            balances,
            accounts: summary.accounts
        });

    } catch (err) {
        console.error('Fout bij ophalen meest recente saldo:', err);
        res.status(500).json({ message: 'Fout bij het ophalen van het meest recente vermogen.', error: err.message });
    }
};

const getUserCashAccounts = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const pool = await sql.connect(config);
        await ensureCashAccountsTableAndSeed(pool, userId);

        const accRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query('SELECT * FROM PF_UserCashAccounts WHERE user_id = @userId ORDER BY is_auto_broker DESC, account_id ASC');

        res.json(formatCashAccountsSummary(accRes.recordset || []));
    } catch (err) {
        console.error('Fout bij ophalen cash rekeningen:', err);
        res.status(500).json({ message: 'Kon cash rekeningen niet ophalen: ' + err.message });
    }
};

const saveUserCashAccount = async (req, res) => {
    try {
        if (req.user?.role === 'demo') {
            return res.status(403).json({ message: 'Demo-account kan geen cash rekeningen wijzigen.' });
        }
        const userId = getEffectiveUserId(req);
        const {
            account_id,
            name,
            amount,
            purpose = 'INVESTING',
            include_in_investable,
            buffer_mode = 'MULTIPLIER',
            monthly_fixed_expenses = 0,
            buffer_months = 6,
            fixed_buffer_amount = 0
        } = req.body || {};

        if (!name || !String(name).trim()) {
            return res.status(400).json({ message: 'Naam van de rekening/pot is verplicht.' });
        }

        const pool = await sql.connect(config);
        await ensureCashAccountsTableAndSeed(pool, userId);

        const cleanPurpose = ['INVESTING', 'EMERGENCY_BUFFER', 'SAVINGS_GOAL', 'DAILY_EXPENSES', 'CASH', 'OTHER'].includes(purpose)
            ? purpose
            : 'INVESTING';
        const cleanBufMode = String(buffer_mode || 'MULTIPLIER').toUpperCase() === 'FIXED' ? 'FIXED' : 'MULTIPLIER';
        const effInclude = include_in_investable !== undefined
            ? Boolean(include_in_investable)
            : (cleanPurpose === 'INVESTING');

        if (account_id) {
            await pool.request()
                .input('accId', sql.Int, Number(account_id))
                .input('userId', sql.Int, userId)
                .input('name', sql.NVarChar(100), String(name).trim())
                .input('amt', sql.Decimal(18, 2), Number(amount || 0))
                .input('purpose', sql.VarChar(40), cleanPurpose)
                .input('inc', sql.Bit, effInclude ? 1 : 0)
                .input('bMode', sql.VarChar(20), cleanBufMode)
                .input('mExp', sql.Decimal(18, 2), Math.max(0, Number(monthly_fixed_expenses || 0)))
                .input('bMonths', sql.Int, Math.max(1, Math.min(60, Number(buffer_months || 6))))
                .input('fBuf', sql.Decimal(18, 2), Math.max(0, Number(fixed_buffer_amount || 0)))
                .query(`
                    UPDATE PF_UserCashAccounts
                    SET name = @name,
                        amount = CASE WHEN is_auto_broker = 1 THEN amount ELSE @amt END,
                        purpose = @purpose,
                        include_in_investable = @inc,
                        buffer_mode = @bMode,
                        monthly_fixed_expenses = @mExp,
                        buffer_months = @bMonths,
                        fixed_buffer_amount = @fBuf,
                        updated_at = GETDATE()
                    WHERE account_id = @accId AND user_id = @userId
                `);
        } else {
            await pool.request()
                .input('userId', sql.Int, userId)
                .input('name', sql.NVarChar(100), String(name).trim())
                .input('amt', sql.Decimal(18, 2), Number(amount || 0))
                .input('purpose', sql.VarChar(40), cleanPurpose)
                .input('inc', sql.Bit, effInclude ? 1 : 0)
                .input('bMode', sql.VarChar(20), cleanBufMode)
                .input('mExp', sql.Decimal(18, 2), Math.max(0, Number(monthly_fixed_expenses || 0)))
                .input('bMonths', sql.Int, Math.max(1, Math.min(60, Number(buffer_months || 6))))
                .input('fBuf', sql.Decimal(18, 2), Math.max(0, Number(fixed_buffer_amount || 0)))
                .query(`
                    INSERT INTO PF_UserCashAccounts (user_id, name, balance_type_id, amount, purpose, include_in_investable, buffer_mode, monthly_fixed_expenses, buffer_months, fixed_buffer_amount, is_auto_broker)
                    VALUES (@userId, @name, NULL, @amt, @purpose, @inc, @bMode, @mExp, @bMonths, @fBuf, 0)
                `);
        }

        await syncUserCashAccountsToAvailableBalances(pool, userId);

        const accRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query('SELECT * FROM PF_UserCashAccounts WHERE user_id = @userId ORDER BY is_auto_broker DESC, account_id ASC');

        res.json({
            message: `Cash rekening "${String(name).trim()}" opgeslagen!`,
            ...formatCashAccountsSummary(accRes.recordset || [])
        });
    } catch (err) {
        console.error('Fout bij opslaan cash rekening:', err);
        res.status(500).json({ message: 'Kon cash rekening niet opslaan: ' + err.message });
    }
};

const bulkSaveUserCashAccounts = async (req, res) => {
    try {
        if (req.user?.role === 'demo') {
            return res.status(403).json({ message: 'Demo-account kan geen cash rekeningen wijzigen.' });
        }
        const userId = getEffectiveUserId(req);
        const { accounts } = req.body || {};
        if (!Array.isArray(accounts)) {
            return res.status(400).json({ message: 'Ongeldige rekeningenlijst.' });
        }

        const pool = await sql.connect(config);
        await ensureCashAccountsTableAndSeed(pool, userId);

        for (const acc of accounts) {
            if (!acc.account_id) continue;
            const cleanPurpose = ['INVESTING', 'EMERGENCY_BUFFER', 'SAVINGS_GOAL', 'DAILY_EXPENSES', 'CASH', 'OTHER'].includes(acc.purpose)
                ? acc.purpose
                : 'INVESTING';
            const cleanBufMode = String(acc.buffer_mode || 'MULTIPLIER').toUpperCase() === 'FIXED' ? 'FIXED' : 'MULTIPLIER';
            await pool.request()
                .input('accId', sql.Int, Number(acc.account_id))
                .input('userId', sql.Int, userId)
                .input('name', sql.NVarChar(100), String(acc.name || 'Rekening').trim())
                .input('amt', sql.Decimal(18, 2), Number(acc.amount || 0))
                .input('purpose', sql.VarChar(40), cleanPurpose)
                .input('inc', sql.Bit, acc.include_in_investable ? 1 : 0)
                .input('bMode', sql.VarChar(20), cleanBufMode)
                .input('mExp', sql.Decimal(18, 2), Math.max(0, Number(acc.monthly_fixed_expenses || 0)))
                .input('bMonths', sql.Int, Math.max(1, Math.min(60, Number(acc.buffer_months || 6))))
                .input('fBuf', sql.Decimal(18, 2), Math.max(0, Number(acc.fixed_buffer_amount || 0)))
                .query(`
                    UPDATE PF_UserCashAccounts
                    SET name = @name,
                        amount = @amt,
                        purpose = @purpose,
                        include_in_investable = @inc,
                        buffer_mode = @bMode,
                        monthly_fixed_expenses = @mExp,
                        buffer_months = @bMonths,
                        fixed_buffer_amount = @fBuf,
                        updated_at = GETDATE()
                    WHERE account_id = @accId AND user_id = @userId
                `);
        }

        await syncUserCashAccountsToAvailableBalances(pool, userId);

        const accRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query('SELECT * FROM PF_UserCashAccounts WHERE user_id = @userId ORDER BY is_auto_broker DESC, account_id ASC');

        res.json({
            message: 'Alle cash rekeningen en doelen opgeslagen!',
            ...formatCashAccountsSummary(accRes.recordset || [])
        });
    } catch (err) {
        console.error('Fout bij opslaan cash rekeningen:', err);
        res.status(500).json({ message: 'Kon cash rekeningen niet opslaan: ' + err.message });
    }
};

const deleteUserCashAccount = async (req, res) => {
    try {
        if (req.user?.role === 'demo') {
            return res.status(403).json({ message: 'Demo-account kan geen cash rekeningen verwijderen.' });
        }
        const userId = getEffectiveUserId(req);
        const { accountId } = req.params;
        const pool = await sql.connect(config);

        await pool.request()
            .input('accId', sql.Int, Number(accountId))
            .input('userId', sql.Int, userId)
            .query('DELETE FROM PF_UserCashAccounts WHERE account_id = @accId AND user_id = @userId AND is_auto_broker = 0');

        await syncUserCashAccountsToAvailableBalances(pool, userId);

        const accRes = await pool.request()
            .input('userId', sql.Int, userId)
            .query('SELECT * FROM PF_UserCashAccounts WHERE user_id = @userId ORDER BY is_auto_broker DESC, account_id ASC');

        res.json({
            message: 'Cash rekening verwijderd.',
            ...formatCashAccountsSummary(accRes.recordset || [])
        });
    } catch (err) {
        console.error('Fout bij verwijderen cash rekening:', err);
        res.status(500).json({ message: 'Kon cash rekening niet verwijderen: ' + err.message });
    }
};

// Functie om een nieuwe set van beschikbare vermogensdata toe te voegen of bij te werken voor de ingelogde gebruiker
const addOrUpdateAvailableBalance = async (req, res) => {
    if (req.user?.role === 'demo') {
        return res.status(403).json({ message: 'Demo-account kan geen saldo wijzigen.' });
    }
    const userId = getEffectiveUserId(req);
    const { balances } = req.body;
    const updateDate = new Date();

    if (!balances || !Array.isArray(balances) || balances.length === 0) {
        return res.status(400).json({ message: 'Geen saldo gegevens ontvangen.' });
    }

    let transaction;
    try {
        const pool = await sql.connect(config);
        transaction = new sql.Transaction(pool);
        await transaction.begin();

        for (const balance of balances) {
            const { balance_type_id, amount } = balance;

            if (typeof balance_type_id === 'undefined' || typeof amount === 'undefined') {
                throw new Error('Ongeldige saldo gegevens: balance_type_id en amount zijn verplicht.');
            }

            await transaction.request()
                .input('user_id', sql.Int, userId)
                .input('balance_type_id', sql.Int, balance_type_id)
                .input('amount', sql.Decimal(18, 2), parseFloat(amount) || 0)
                .input('update_date', sql.Date, updateDate)
                .query(`
                    MERGE INTO AvailableBalances AS target
                    USING (SELECT @user_id AS user_id, @balance_type_id AS balance_type_id, @update_date AS update_date) AS source
                    ON target.user_id = source.user_id AND target.balance_type_id = source.balance_type_id AND target.update_date = source.update_date
                    WHEN MATCHED THEN
                        UPDATE SET amount = @amount
                    WHEN NOT MATCHED THEN
                        INSERT (user_id, balance_type_id, amount, update_date)
                        VALUES (@user_id, @balance_type_id, @amount, @update_date);
                `);
        }
        await transaction.commit();

        // Sync ook naar PF_UserCashAccounts indien de tabel bestaat
        try {
            await ensureCashAccountsTableAndSeed(pool, userId);
            await pool.request().input('uid', sql.Int, userId).input('amt', sql.Decimal(18, 2), Math.round(etoroEur * 100) / 100)
                .query('UPDATE PF_UserCashAccounts SET amount = @amt, updated_at = GETDATE() WHERE user_id = @uid AND balance_type_id = 1');
            await pool.request().input('uid', sql.Int, userId).input('amt', sql.Decimal(18, 2), Math.round(degiroEur * 100) / 100)
                .query('UPDATE PF_UserCashAccounts SET amount = @amt, updated_at = GETDATE() WHERE user_id = @uid AND balance_type_id = 2');
        } catch (syncAccErr) {
            // niet kritiek
        }
        res.status(201).json({ message: 'Beschikbaar vermogen succesvol bijgewerkt.' });
    } catch (err) {
        if (transaction) {
            try {
                await transaction.rollback();
            } catch (rollbackErr) {
                console.error('Fout bij rollback transactie:', rollbackErr);
            }
        }
        console.error('Fout bij toevoegen/bijwerken saldo:', err);
        res.status(500).json({ message: 'Fout bij het bijwerken van het beschikbare vermogen.', error: err.message });
    }
};

// Functie om actuele broker cash op te halen van gekoppelde platformen (eToro API, DeGiro)
const getBrokerCash = async (req, res) => {
    try {
        const userId = getEffectiveUserId(req);
        const pool = await sql.connect(config);

        // 1. Haal laatste EUR/USD wisselkoers op
        const fxResult = await pool.request().query(`
            SELECT TOP 1 rate, date 
            FROM DailyExchangeRates 
            WHERE currency_pair = 'EURUSD' 
            ORDER BY date DESC
        `);
        const fxRate = fxResult.recordset[0]?.rate ? parseFloat(fxResult.recordset[0].rate) : 1.13;

        // 2. Haal broker credentials & cash op voor deze gebruiker
        const credResult = await pool.request()
            .input('user_id', sql.Int, userId)
            .query(`
                SELECT broker_name, api_key, user_key, last_sync_date, sync_status, cash_balance, cash_currency, updated_at
                FROM UserBrokerCredentials
                WHERE user_id = @user_id
            `);

        let etoroCash = 0;
        let etoroCurrency = 'USD';
        let etoroLastSync = null;
        let etoroSynced = false;

        let degiroCash = 0;
        let degiroCurrency = 'EUR';
        let degiroLastSync = null;
        let degiroSynced = false;

        // 2b. Bereken live Grootboek cash per broker uit PF_transactions (stortingen, opnames, trades, fees)
        const ledgerCashResult = await pool.request()
            .input('user_id', sql.Int, userId)
            .query(`
                SELECT 
                    broker_id,
                    SUM(
                        CASE 
                            WHEN transaction_type IN ('DEPOSIT', 'SELL', 'DIVIDEND') THEN (quantity * price)
                            WHEN transaction_type IN ('BUY', 'WITHDRAWAL') THEN -(quantity * price)
                            ELSE 0 
                        END
                        - ISNULL(fees, 0)
                        - ISNULL(taxes, 0)
                    ) AS calculated_cash,
                    COUNT(CASE WHEN transaction_type IN ('DEPOSIT', 'WITHDRAWAL') THEN 1 END) AS cash_trans_count
                FROM PF_transactions
                WHERE user_id = @user_id
                GROUP BY broker_id
            `);

        const ledgerCashMap = {};
        ledgerCashResult.recordset.forEach(r => {
            ledgerCashMap[r.broker_id] = {
                calculatedCash: parseFloat(r.calculated_cash) || 0,
                cashTransCount: parseInt(r.cash_trans_count, 10) || 0
            };
        });

        credResult.recordset.forEach(row => {
            const bName = (row.broker_name || '').toLowerCase();
            if (bName.includes('etoro')) {
                etoroCash = row.cash_balance !== null && row.cash_balance !== undefined ? parseFloat(row.cash_balance) : 0;
                etoroCurrency = row.cash_currency || 'USD';
                etoroLastSync = row.last_sync_date || row.updated_at;
                etoroSynced = !!row.api_key;
            } else if (bName.includes('degiro')) {
                const degiroLedger = ledgerCashMap[2];
                if (degiroLedger && degiroLedger.cashTransCount > 0) {
                    degiroCash = Math.round(degiroLedger.calculatedCash * 100) / 100;
                } else if (row.cash_balance !== null && row.cash_balance !== undefined) {
                    degiroCash = parseFloat(row.cash_balance);
                } else {
                    degiroCash = 0;
                }
                degiroCurrency = row.cash_currency || 'EUR';
                degiroLastSync = row.last_sync_date || row.updated_at;
                degiroSynced = true;
            }
        });

        // Als DeGiro niet in UserBrokerCredentials stond maar wel stortingen in PF_transactions heeft voor deze user
        if (!degiroSynced && ledgerCashMap[2] && ledgerCashMap[2].cashTransCount > 0) {
            degiroCash = Math.round(ledgerCashMap[2].calculatedCash * 100) / 100;
            degiroSynced = true;
        }

        const etoroEur = etoroCurrency === 'USD' ? (etoroCash / fxRate) : etoroCash;
        const degiroEur = degiroCurrency === 'USD' ? (degiroCash / fxRate) : degiroCash;
        const totalCashEur = etoroEur + degiroEur;

        res.status(200).json({
            fxRate: fxRate,
            degiro: {
                name: 'Degiro',
                amount: degiroCash,
                currency: degiroCurrency,
                amountEur: Math.round(degiroEur * 100) / 100,
                lastSync: degiroLastSync,
                isLinked: degiroSynced,
                balance_type_id: 2
            },
            etoro: {
                name: 'eToro',
                amount: etoroCash,
                currency: etoroCurrency,
                amountEur: Math.round(etoroEur * 100) / 100,
                lastSync: etoroLastSync,
                isLinked: etoroSynced,
                balance_type_id: 1
            },
            totalCashEur: Math.round(totalCashEur * 100) / 100,
            suggestedBalances: {
                1: Math.round(etoroEur * 100) / 100,
                2: Math.round(degiroEur * 100) / 100
            }
        });

    } catch (err) {
        console.error('Fout bij ophalen broker cash:', err);
        res.status(500).json({ message: 'Fout bij het ophalen van platform cash.', error: err.message });
    }
};

// Interne functie om platform cash automatisch te synchroniseren naar AvailableBalances per gebruiker
const autoSyncBrokerBalancesInternal = async (userId = 1) => {
    const pool = await sql.connect(config);

    // 1. Haal laatste EUR/USD wisselkoers op
    const fxResult = await pool.request().query(`
        SELECT TOP 1 rate 
        FROM DailyExchangeRates 
        WHERE currency_pair = 'EURUSD' 
        ORDER BY date DESC
    `);
    const fxRate = fxResult.recordset[0]?.rate ? parseFloat(fxResult.recordset[0].rate) : 1.13;

    // 2. Haal berekende grootboek cash per broker uit PF_transactions
    const ledgerCashResult = await pool.request()
        .input('user_id', sql.Int, userId)
        .query(`
            SELECT 
                broker_id,
                SUM(
                    CASE 
                        WHEN transaction_type IN ('DEPOSIT', 'SELL', 'DIVIDEND') THEN (quantity * price)
                        WHEN transaction_type IN ('BUY', 'WITHDRAWAL') THEN -(quantity * price)
                        ELSE 0 
                    END
                    - ISNULL(fees, 0)
                    - ISNULL(taxes, 0)
                ) AS calculated_cash,
                COUNT(CASE WHEN transaction_type IN ('DEPOSIT', 'WITHDRAWAL') THEN 1 END) AS cash_trans_count
            FROM PF_transactions
            WHERE user_id = @user_id
            GROUP BY broker_id
        `);

    const ledgerCashMap = {};
    ledgerCashResult.recordset.forEach(r => {
        ledgerCashMap[r.broker_id] = {
            calculatedCash: parseFloat(r.calculated_cash) || 0,
            cashTransCount: parseInt(r.cash_trans_count, 10) || 0
        };
    });

    // 3. Haal broker credentials & cash op
    const credResult = await pool.request()
        .input('user_id', sql.Int, userId)
        .query(`
            SELECT broker_name, cash_balance, cash_currency
            FROM UserBrokerCredentials
            WHERE user_id = @user_id
        `);

    let etoroEur = 0;
    let degiroEur = ledgerCashMap[2]?.cashTransCount > 0
        ? Math.round(ledgerCashMap[2].calculatedCash * 100) / 100
        : 0;

    credResult.recordset.forEach(row => {
        const bName = (row.broker_name || '').toLowerCase();
        const bal = row.cash_balance !== null && row.cash_balance !== undefined ? parseFloat(row.cash_balance) : 0;
        const curr = row.cash_currency || 'EUR';
        const valEur = curr === 'USD' ? (bal / fxRate) : bal;

        if (bName.includes('etoro')) {
            etoroEur = Math.round(valEur * 100) / 100;
        } else if (bName.includes('degiro')) {
            const degiroLedger = ledgerCashMap[2];
            if (degiroLedger && degiroLedger.cashTransCount > 0) {
                degiroEur = Math.round(degiroLedger.calculatedCash * 100) / 100;
            } else if (row.cash_balance !== null && row.cash_balance !== undefined) {
                degiroEur = Math.round(valEur * 100) / 100;
            }
        }
    });

    // 4. Haal de laatste waarden van alle saldo types op voor deze gebruiker
    const latestBalancesResult = await pool.request()
        .input('user_id', sql.Int, userId)
        .query(`
            WITH LatestUserBalances AS (
                SELECT ab.balance_type_id, ab.amount,
                       ROW_NUMBER() OVER (PARTITION BY ab.balance_type_id ORDER BY ab.update_date DESC, ab.balance_id DESC) as rn
                FROM AvailableBalances ab
                WHERE ab.user_id = @user_id
            )
            SELECT balance_type_id, amount
            FROM LatestUserBalances
            WHERE rn = 1
        `);

    const balanceMap = {};
    latestBalancesResult.recordset.forEach(row => {
        balanceMap[row.balance_type_id] = parseFloat(row.amount);
    });

    // Overschrijf types 1 & 2 met de platform cash
    balanceMap[1] = etoroEur;
    balanceMap[2] = degiroEur;

    const typesResult = await pool.request().query(`SELECT balance_type_id FROM AvailableBalanceTypes`);
    const allTypeIds = typesResult.recordset.map(t => t.balance_type_id);

    const updateDate = new Date();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
        for (const typeId of allTypeIds) {
            const amount = balanceMap[typeId] !== undefined ? balanceMap[typeId] : 0;
            await transaction.request()
                .input('user_id', sql.Int, userId)
                .input('balance_type_id', sql.Int, typeId)
                .input('amount', sql.Decimal(18, 2), amount)
                .input('update_date', sql.Date, updateDate)
                .query(`
                    MERGE INTO AvailableBalances AS target
                    USING (SELECT @user_id AS user_id, @balance_type_id AS balance_type_id, @update_date AS update_date) AS source
                    ON target.user_id = source.user_id AND target.balance_type_id = source.balance_type_id AND target.update_date = source.update_date
                    WHEN MATCHED THEN
                        UPDATE SET amount = @amount
                    WHEN NOT MATCHED THEN
                        INSERT (user_id, balance_type_id, amount, update_date)
                        VALUES (@user_id, @balance_type_id, @amount, @update_date);
                `);
        }
        await transaction.commit();

        // Sync ook naar PF_UserCashAccounts indien de tabel bestaat
        try {
            await ensureCashAccountsTableAndSeed(pool, userId);
            await pool.request().input('uid', sql.Int, userId).input('amt', sql.Decimal(18, 2), Math.round(etoroEur * 100) / 100)
                .query('UPDATE PF_UserCashAccounts SET amount = @amt, updated_at = GETDATE() WHERE user_id = @uid AND balance_type_id = 1');
            await pool.request().input('uid', sql.Int, userId).input('amt', sql.Decimal(18, 2), Math.round(degiroEur * 100) / 100)
                .query('UPDATE PF_UserCashAccounts SET amount = @amt, updated_at = GETDATE() WHERE user_id = @uid AND balance_type_id = 2');
        } catch (syncAccErr) {
            // niet kritiek
        }

        return {
            success: true,
            syncedBalances: {
                etoroCashEur: etoroEur,
                degiroCashEur: degiroEur,
                totalBrokerCashEur: Math.round((etoroEur + degiroEur) * 100) / 100
            },
            updateDate: updateDate
        };
    } catch (txErr) {
        await transaction.rollback();
        throw txErr;
    }
};

// Functie om platform cash automatisch in AvailableBalances te syncen
const autoSyncBrokerBalances = async (req, res) => {
    try {
        if (req.user?.role === 'demo') {
            return res.status(403).json({ message: 'Demo-account kan geen saldo synchroniseren.' });
        }
        const userId = getEffectiveUserId(req);
        const result = await autoSyncBrokerBalancesInternal(userId);
        res.status(200).json({
            message: 'Platform cash succesvol gesynchroniseerd en opgeslagen in beschikbaar vermogen!',
            syncedBalances: result.syncedBalances,
            updateDate: result.updateDate
        });
    } catch (err) {
        console.error('Fout bij auto-sync broker balances:', err);
        res.status(500).json({ message: 'Fout bij automatische synchronisatie van platform cash.', error: err.message });
    }
};

module.exports = {
    getBalanceTypes,
    getLatestAvailableBalance,
    addOrUpdateAvailableBalance,
    getBrokerCash,
    autoSyncBrokerBalances,
    autoSyncBrokerBalancesInternal,
    getUserCashAccounts,
    saveUserCashAccount,
    bulkSaveUserCashAccounts,
    deleteUserCashAccount,
    syncUserCashAccountsToAvailableBalances
};
