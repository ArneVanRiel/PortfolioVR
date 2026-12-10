const { sql, config } = require('../config/database');
const { getEffectiveUserId } = require('../middleware/authMiddleware');

async function ensureCashflowTables(pool) {
  await pool.request().query(`
    IF OBJECT_ID('PF_CashflowSettings', 'U') IS NULL
    CREATE TABLE PF_CashflowSettings (
      user_id INT PRIMARY KEY,
      linked_account_id INT NULL,
      safety_buffer DECIMAL(18, 2) NOT NULL DEFAULT 500,
      updated_at DATETIME NOT NULL DEFAULT GETDATE()
    )
  `);

  await pool.request().query(`
    IF OBJECT_ID('PF_CashflowAccountSettings', 'U') IS NULL
    CREATE TABLE PF_CashflowAccountSettings (
      user_id INT NOT NULL,
      account_id INT NOT NULL,
      safety_buffer DECIMAL(18, 2) NOT NULL DEFAULT 500,
      updated_at DATETIME NOT NULL DEFAULT GETDATE(),
      PRIMARY KEY (user_id, account_id)
    )
  `);

  await pool.request().query(`
    IF OBJECT_ID('PF_CashflowItems', 'U') IS NULL
    CREATE TABLE PF_CashflowItems (
      item_id INT IDENTITY(1,1) PRIMARY KEY,
      user_id INT NOT NULL,
      account_id INT NULL,
      target_account_id INT NULL,
      day_of_month INT NOT NULL,
      description NVARCHAR(200) NOT NULL,
      item_type VARCHAR(20) NOT NULL DEFAULT 'EXPENSE',
      amount DECIMAL(18, 2) NOT NULL DEFAULT 0,
      frequency VARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
      billing_month INT NULL,
      category NVARCHAR(80) NULL,
      is_active BIT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT GETDATE(),
      updated_at DATETIME NOT NULL DEFAULT GETDATE()
    )
  `);

  await pool.request().query(`
    IF OBJECT_ID('PF_SharedAccountMembers', 'U') IS NULL
    CREATE TABLE PF_SharedAccountMembers (
      member_id INT IDENTITY(1,1) PRIMARY KEY,
      account_id INT NOT NULL,
      owner_user_id INT NOT NULL,
      member_user_id INT NOT NULL,
      invited_by_user_id INT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
      role VARCHAR(20) NOT NULL DEFAULT 'MEMBER',
      created_at DATETIME NOT NULL DEFAULT GETDATE(),
      updated_at DATETIME NOT NULL DEFAULT GETDATE()
    )
  `);

  // Safe migrations voor bestaande installaties
  await pool.request().query(`
    IF COL_LENGTH('PF_CashflowItems', 'account_id') IS NULL
      ALTER TABLE PF_CashflowItems ADD account_id INT NULL;
    IF COL_LENGTH('PF_CashflowItems', 'target_account_id') IS NULL
      ALTER TABLE PF_CashflowItems ADD target_account_id INT NULL;
    IF COL_LENGTH('PF_CashflowItems', 'frequency') IS NULL
      ALTER TABLE PF_CashflowItems ADD frequency VARCHAR(20) NOT NULL DEFAULT 'MONTHLY';
    IF COL_LENGTH('PF_CashflowItems', 'billing_month') IS NULL
      ALTER TABLE PF_CashflowItems ADD billing_month INT NULL;
  `);
}

// Helper: controleer of userId eigenaar OF geaccepteerd lid is van accountId
async function getAccessibleAccount(pool, userId, accountId) {
  if (!accountId) return null;
  const res = await pool.request()
    .input('userId', sql.Int, userId)
    .input('accId', sql.Int, Number(accountId))
    .query(`
      SELECT TOP 1 a.account_id, a.user_id AS owner_user_id, a.name, a.amount
      FROM PF_UserCashAccounts a
      LEFT JOIN PF_SharedAccountMembers sm
        ON sm.account_id = a.account_id AND sm.member_user_id = @userId AND sm.status = 'ACCEPTED'
      WHERE a.account_id = @accId AND (a.user_id = @userId OR sm.member_id IS NOT NULL)
    `);
  return res.recordset?.[0] || null;
}

// GET /api/cashflow — Haal eigen + gedeelde cashrekeningen, per-rekening buffers, items, overschrijvingen & uitnodigingen op
const getCashflowOverview = async (req, res) => {
  try {
    const userId = getEffectiveUserId(req);
    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    const [accountsRes, membersRes, pendingInvitesRes, settingsRes, accSettingsRes] = await Promise.all([
      pool.request()
        .input('userId', sql.Int, userId)
        .query(`
          SELECT
            a.account_id, a.user_id AS owner_user_id, a.name, a.amount, a.purpose, a.include_in_investable,
            a.buffer_mode, a.monthly_fixed_expenses, a.buffer_months, a.fixed_buffer_amount,
            a.updated_at AS balance_updated_at,
            u.username AS owner_username,
            CASE WHEN a.user_id = @userId THEN 1 ELSE 0 END AS is_owner
          FROM PF_UserCashAccounts a
          LEFT JOIN PF_Users u ON a.user_id = u.id
          WHERE a.user_id = @userId
             OR EXISTS (
               SELECT 1 FROM PF_SharedAccountMembers sm
               WHERE sm.account_id = a.account_id AND sm.member_user_id = @userId AND sm.status = 'ACCEPTED'
             )
          ORDER BY
            CASE WHEN a.purpose = 'DAILY_EXPENSES' THEN 0 WHEN a.name LIKE '%Zicht%' THEN 1 ELSE 2 END,
            a.account_id ASC
        `),
      pool.request()
        .input('userId', sql.Int, userId)
        .query(`
          SELECT sm.member_id, sm.account_id, sm.owner_user_id, sm.member_user_id, sm.status,
                 u.username AS member_username, u.email AS member_email
          FROM PF_SharedAccountMembers sm
          INNER JOIN PF_Users u ON sm.member_user_id = u.id
          WHERE sm.owner_user_id = @userId OR sm.member_user_id = @userId
            OR sm.account_id IN (
              SELECT account_id FROM PF_SharedAccountMembers WHERE member_user_id = @userId AND status = 'ACCEPTED'
            )
        `).catch(() => ({ recordset: [] })),
      pool.request()
        .input('userId', sql.Int, userId)
        .query(`
          SELECT sm.member_id, sm.account_id, sm.status, sm.created_at,
                 a.name AS account_name, a.amount AS account_amount,
                 u.username AS invited_by_username
          FROM PF_SharedAccountMembers sm
          INNER JOIN PF_UserCashAccounts a ON sm.account_id = a.account_id
          INNER JOIN PF_Users u ON sm.invited_by_user_id = u.id
          WHERE sm.member_user_id = @userId AND sm.status = 'PENDING'
          ORDER BY sm.created_at DESC
        `).catch(() => ({ recordset: [] })),
      pool.request()
        .input('userId', sql.Int, userId)
        .query('SELECT user_id, linked_account_id, safety_buffer, updated_at FROM PF_CashflowSettings WHERE user_id = @userId'),
      pool.request()
        .query('SELECT user_id, account_id, safety_buffer FROM PF_CashflowAccountSettings')
    ]);

    const rawAccounts = accountsRes.recordset || [];
    const accessibleAccountIds = rawAccounts.map(a => Number(a.account_id));

    // Verzamel leden per account_id
    const membersByAcc = new Map();
    (membersRes.recordset || []).forEach(m => {
      const aid = Number(m.account_id);
      if (!membersByAcc.has(aid)) membersByAcc.set(aid, []);
      membersByAcc.get(aid).push({
        member_id: Number(m.member_id),
        member_user_id: Number(m.member_user_id),
        username: m.member_username,
        email: m.member_email,
        status: m.status
      });
    });

    // Buffers per account_id (eigen buffer of owner-buffer voor gedeelde rekening)
    const accBufMap = new Map();
    (accSettingsRes.recordset || []).forEach(r => {
      const aid = Number(r.account_id);
      const uid = Number(r.user_id);
      if (uid === userId || !accBufMap.has(aid)) {
        accBufMap.set(aid, Number(r.safety_buffer ?? 0));
      }
    });

    const accounts = rawAccounts.map(a => {
      const aid = Number(a.account_id);
      // Enige bron van waarheid voor de veiligheidsbuffer: de bufferinstelling op de rekening zelf (Rekeningen & Buffers)
      const mode = String(a.buffer_mode || 'MULTIPLIER').toUpperCase();
      const fixedVal = Number(a.fixed_buffer_amount || 0);
      const mExp = Number(a.monthly_fixed_expenses || 0);
      const mMonths = Number(a.buffer_months || 0);
      const safetyBuf = mode === 'FIXED'
        ? Math.max(0, fixedVal)
        : (mExp > 0 && mMonths > 0 ? Math.max(0, mExp * mMonths) : 0);
      const members = membersByAcc.get(aid) || [];
      const acceptedMembers = members.filter(m => m.status === 'ACCEPTED');
      const isShared = acceptedMembers.length > 0 || !Boolean(a.is_owner);

      return {
        account_id: aid,
        owner_user_id: Number(a.owner_user_id),
        owner_username: a.owner_username,
        is_owner: Boolean(a.is_owner),
        is_shared: isShared,
        shared_members: members,
        name: a.name,
        amount: Number(a.amount || 0),
        purpose: a.purpose || 'INVESTING',
        include_in_investable: Boolean(a.include_in_investable),
        buffer_mode: mode,
        monthly_fixed_expenses: mExp,
        buffer_months: mMonths || 6,
        fixed_buffer_amount: fixedVal,
        safety_buffer: Number(safetyBuf),
        balance_updated_at: a.balance_updated_at || null
      };
    });

    // Haal alle items op die horen bij de toegankelijke rekeningen (eigen + gedeelde rekeningen, incl. inkomende transfers van partner!)
    let itemsRows = [];
    if (accessibleAccountIds.length > 0) {
      const idListSql = accessibleAccountIds.filter(n => Number.isInteger(n) && n > 0).join(',');
      if (idListSql) {
        const itemsRes = await pool.request()
          .input('userId', sql.Int, userId)
          .query(`
            SELECT i.item_id, i.user_id, i.account_id, i.target_account_id,
                   i.day_of_month, i.description, i.item_type, i.amount,
                   ISNULL(i.frequency, 'MONTHLY') AS frequency, i.billing_month,
                   i.category, i.is_active,
                   src.name AS source_account_name,
                   tgt.name AS target_account_name,
                   u.username AS creator_username
            FROM PF_CashflowItems i
            LEFT JOIN PF_UserCashAccounts src ON i.account_id = src.account_id
            LEFT JOIN PF_UserCashAccounts tgt ON i.target_account_id = tgt.account_id
            LEFT JOIN PF_Users u ON i.user_id = u.id
            WHERE i.user_id = @userId
               OR i.account_id IN (${idListSql})
               OR i.target_account_id IN (${idListSql})
            ORDER BY i.day_of_month ASC, i.item_type DESC, i.item_id ASC
          `);
        itemsRows = itemsRes.recordset || [];
      }
    }

    const defaultAcc = accounts.find(a => a.purpose === 'DAILY_EXPENSES' || String(a.name || '').toLowerCase().includes('zicht')) || accounts[0] || null;
    const rawSettings = settingsRes.recordset?.[0] || null;
    const linkedAccountId = rawSettings?.linked_account_id
      ? Number(rawSettings.linked_account_id)
      : (defaultAcc ? defaultAcc.account_id : null);
    const linkedAccount = accounts.find(a => a.account_id === linkedAccountId) || defaultAcc || null;

    const settings = {
      user_id: userId,
      linked_account_id: linkedAccount ? linkedAccount.account_id : null,
      safety_buffer: linkedAccount ? linkedAccount.safety_buffer : Number(rawSettings?.safety_buffer ?? 500)
    };

    // Backfill eventuele oude posten zonder account_id zodat ze vast blijven staan op 1 rekening
    if (linkedAccount && linkedAccount.account_id) {
      await pool.request()
        .input('userId', sql.Int, userId)
        .input('accId', sql.Int, linkedAccount.account_id)
        .query('UPDATE PF_CashflowItems SET account_id = @accId WHERE user_id = @userId AND account_id IS NULL')
        .catch(() => {});
    }

    const items = itemsRows.map(it => {
      const rawType = String(it.item_type || 'EXPENSE').toUpperCase();
      const cleanType = ['INCOME', 'TRANSFER', 'EXPENSE'].includes(rawType) ? rawType : 'EXPENSE';
      return {
        item_id: Number(it.item_id),
        user_id: Number(it.user_id),
        creator_username: it.creator_username || '',
        account_id: it.account_id ? Number(it.account_id) : (linkedAccount ? linkedAccount.account_id : null),
        target_account_id: it.target_account_id ? Number(it.target_account_id) : null,
        source_account_name: it.source_account_name || '',
        target_account_name: it.target_account_name || '',
        day_of_month: Number(it.day_of_month),
        description: it.description,
        item_type: cleanType,
        amount: Math.abs(Number(it.amount || 0)),
        frequency: ['MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'].includes(String(it.frequency || '').toUpperCase())
          ? String(it.frequency).toUpperCase()
          : 'MONTHLY',
        billing_month: it.billing_month ? Number(it.billing_month) : null,
        category: it.category || '',
        is_active: Boolean(it.is_active)
      };
    });

    res.json({
      settings,
      linkedAccount,
      accounts,
      items,
      pendingInvitations: (pendingInvitesRes.recordset || []).map(inv => ({
        member_id: Number(inv.member_id),
        account_id: Number(inv.account_id),
        account_name: inv.account_name,
        account_amount: Number(inv.account_amount || 0),
        invited_by_username: inv.invited_by_username,
        created_at: inv.created_at
      }))
    });
  } catch (err) {
    console.error('Fout bij ophalen cashflow overzicht:', err);
    res.status(500).json({ message: 'Kon cashflow overzicht niet ophalen: ' + err.message });
  }
};

// PUT /api/cashflow/settings — Sla per-rekening veiligheidsbuffer & optioneel bijgewerkt rekeningsaldo op (eigen of gedeeld)
const saveCashflowSettings = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan cashflow instellingen niet wijzigen.' });
    }
    const userId = getEffectiveUserId(req);
    const { linked_account_id, safety_buffer, account_balance } = req.body || {};

    const cleanLinkedId = linked_account_id ? Number(linked_account_id) : null;
    const cleanBuffer = Math.max(0, Number(safety_buffer ?? 0) || 0);

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    let targetAccount = null;
    if (cleanLinkedId) {
      targetAccount = await getAccessibleAccount(pool, userId, cleanLinkedId);
      if (!targetAccount) {
        return res.status(403).json({ message: 'Geen toegang tot deze rekening.' });
      }

      // Sla per-rekening buffer op onder de eigenaar van de rekening zodat beide partners dezelfde buffer zien
      const bufOwnerId = Number(targetAccount.owner_user_id);
      const accEx = await pool.request()
        .input('ownerId', sql.Int, bufOwnerId)
        .input('accId', sql.Int, cleanLinkedId)
        .query('SELECT account_id FROM PF_CashflowAccountSettings WHERE user_id = @ownerId AND account_id = @accId');

      if (accEx.recordset.length > 0) {
        await pool.request()
          .input('ownerId', sql.Int, bufOwnerId)
          .input('accId', sql.Int, cleanLinkedId)
          .input('buf', sql.Decimal(18, 2), cleanBuffer)
          .query('UPDATE PF_CashflowAccountSettings SET safety_buffer = @buf, updated_at = GETDATE() WHERE user_id = @ownerId AND account_id = @accId');
      } else {
        await pool.request()
          .input('ownerId', sql.Int, bufOwnerId)
          .input('accId', sql.Int, cleanLinkedId)
          .input('buf', sql.Decimal(18, 2), cleanBuffer)
          .query('INSERT INTO PF_CashflowAccountSettings (user_id, account_id, safety_buffer, updated_at) VALUES (@ownerId, @accId, @buf, GETDATE())');
      }
    }

    const existsRes = await pool.request()
      .input('userId', sql.Int, userId)
      .query('SELECT user_id FROM PF_CashflowSettings WHERE user_id = @userId');

    if (existsRes.recordset.length > 0) {
      await pool.request()
        .input('userId', sql.Int, userId)
        .input('accId', sql.Int, cleanLinkedId)
        .input('buf', sql.Decimal(18, 2), cleanBuffer)
        .query('UPDATE PF_CashflowSettings SET linked_account_id = @accId, safety_buffer = @buf, updated_at = GETDATE() WHERE user_id = @userId');
    } else {
      await pool.request()
        .input('userId', sql.Int, userId)
        .input('accId', sql.Int, cleanLinkedId)
        .input('buf', sql.Decimal(18, 2), cleanBuffer)
        .query('INSERT INTO PF_CashflowSettings (user_id, linked_account_id, safety_buffer, updated_at) VALUES (@userId, @accId, @buf, GETDATE())');
    }

    if (targetAccount && account_balance !== undefined && account_balance !== null && account_balance !== '') {
      const cleanBal = Number(account_balance);
      if (isFinite(cleanBal)) {
        await pool.request()
          .input('accId', sql.Int, cleanLinkedId)
          .input('amt', sql.Decimal(18, 2), cleanBal)
          .query('UPDATE PF_UserCashAccounts SET amount = @amt, updated_at = GETDATE() WHERE account_id = @accId');

        try {
          const availableBalanceController = require('./availableBalanceController');
          if (typeof availableBalanceController.syncUserCashAccountsToAvailableBalances === 'function') {
            await availableBalanceController.syncUserCashAccountsToAvailableBalances(pool, Number(targetAccount.owner_user_id));
          }
        } catch (syncErr) {
          console.warn('Cashflow -> AvailableBalances sync overgeslagen:', syncErr.message);
        }
      }
    }

    res.json({
      message: 'Rekeningsaldo en veiligheidsbuffer opgeslagen!',
      settings: {
        user_id: userId,
        linked_account_id: cleanLinkedId,
        safety_buffer: cleanBuffer
      }
    });
  } catch (err) {
    console.error('Fout bij opslaan cashflow instellingen:', err);
    res.status(500).json({ message: 'Kon cashflow instellingen niet opslaan: ' + err.message });
  }
};

// POST /api/cashflow/items — Voeg een vaste post of overschrijving (TRANSFER) toe
const addCashflowItem = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen vaste posten toevoegen.' });
    }
    const userId = getEffectiveUserId(req);
    const {
      account_id,
      target_account_id = null,
      day_of_month,
      description,
      item_type = 'EXPENSE',
      amount,
      frequency = 'MONTHLY',
      billing_month = null,
      category = '',
      is_active = true
    } = req.body || {};

    const cleanDay = Math.max(1, Math.min(31, parseInt(day_of_month, 10) || 1));
    const rawType = String(item_type || 'EXPENSE').toUpperCase();
    const cleanType = ['INCOME', 'TRANSFER', 'EXPENSE'].includes(rawType) ? rawType : 'EXPENSE';
    const cleanDesc = String(description || '').trim();
    const cleanAmt = Math.abs(Number(amount || 0));
    const cleanFreq = ['MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'].includes(String(frequency || '').toUpperCase())
      ? String(frequency).toUpperCase()
      : 'MONTHLY';
    const cleanMonth = billing_month ? Math.max(1, Math.min(12, parseInt(billing_month, 10))) : null;
    const cleanAccId = account_id ? Number(account_id) : null;
    const cleanTargetAccId = cleanType === 'TRANSFER' && target_account_id ? Number(target_account_id) : null;

    if (!cleanDesc) {
      return res.status(400).json({ message: 'Omschrijving is verplicht.' });
    }
    if (!isFinite(cleanAmt) || cleanAmt <= 0) {
      return res.status(400).json({ message: 'Bedrag moet groter zijn dan € 0.' });
    }
    if (cleanType === 'TRANSFER') {
      if (!cleanAccId || !cleanTargetAccId) {
        return res.status(400).json({ message: 'Kies bij een overschrijving zowel een bron- als doelrekening.' });
      }
      if (cleanAccId === cleanTargetAccId) {
        return res.status(400).json({ message: 'Bron- en doelrekening mogen niet dezelfde rekening zijn.' });
      }
    }

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    if (cleanAccId && !(await getAccessibleAccount(pool, userId, cleanAccId))) {
      return res.status(403).json({ message: 'Geen toegang tot de gekozen bronrekening.' });
    }
    if (cleanTargetAccId && !(await getAccessibleAccount(pool, userId, cleanTargetAccId))) {
      return res.status(403).json({ message: 'Geen toegang tot de gekozen doelrekening.' });
    }

    const insRes = await pool.request()
      .input('userId', sql.Int, userId)
      .input('accId', sql.Int, cleanAccId)
      .input('tgtAccId', sql.Int, cleanTargetAccId)
      .input('day', sql.Int, cleanDay)
      .input('desc', sql.NVarChar, cleanDesc)
      .input('type', sql.VarChar, cleanType)
      .input('amt', sql.Decimal(18, 2), cleanAmt)
      .input('freq', sql.VarChar, cleanFreq)
      .input('bMonth', sql.Int, cleanMonth)
      .input('cat', sql.NVarChar, String(category || '').trim() || null)
      .input('active', sql.Bit, is_active ? 1 : 0)
      .query(`
        INSERT INTO PF_CashflowItems (user_id, account_id, target_account_id, day_of_month, description, item_type, amount, frequency, billing_month, category, is_active, created_at, updated_at)
        OUTPUT INSERTED.item_id
        VALUES (@userId, @accId, @tgtAccId, @day, @desc, @type, @amt, @freq, @bMonth, @cat, @active, GETDATE(), GETDATE())
      `);

    res.status(201).json({
      message: `${cleanType === 'TRANSFER' ? 'Overschrijving' : cleanType === 'INCOME' ? 'Vaste inkomst' : 'Vaste kost'} "${cleanDesc}" toegevoegd!`,
      item_id: insRes.recordset?.[0]?.item_id
    });
  } catch (err) {
    console.error('Fout bij toevoegen cashflow item:', err);
    res.status(500).json({ message: 'Kon post niet toevoegen: ' + err.message });
  }
};

// PUT /api/cashflow/items/:itemId — Bewerk een post of overschrijving (vanaf bron- óf doelrekening!)
const updateCashflowItem = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen vaste posten bewerken.' });
    }
    const userId = getEffectiveUserId(req);
    const itemId = Number(req.params.itemId);
    const {
      account_id,
      target_account_id = null,
      day_of_month,
      description,
      item_type,
      amount,
      frequency = 'MONTHLY',
      billing_month = null,
      category,
      is_active
    } = req.body || {};

    const cleanDay = Math.max(1, Math.min(31, parseInt(day_of_month, 10) || 1));
    const rawType = String(item_type || 'EXPENSE').toUpperCase();
    const cleanType = ['INCOME', 'TRANSFER', 'EXPENSE'].includes(rawType) ? rawType : 'EXPENSE';
    const cleanDesc = String(description || '').trim();
    const cleanAmt = Math.abs(Number(amount || 0));
    const cleanFreq = ['MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL'].includes(String(frequency || '').toUpperCase())
      ? String(frequency).toUpperCase()
      : 'MONTHLY';
    const cleanMonth = billing_month ? Math.max(1, Math.min(12, parseInt(billing_month, 10))) : null;
    const cleanAccId = account_id ? Number(account_id) : null;
    const cleanTargetAccId = cleanType === 'TRANSFER' && target_account_id ? Number(target_account_id) : null;

    if (!itemId || !cleanDesc || !isFinite(cleanAmt) || cleanAmt <= 0) {
      return res.status(400).json({ message: 'Vul een geldige dag, omschrijving en bedrag (> 0) in.' });
    }
    if (cleanType === 'TRANSFER' && cleanAccId && cleanTargetAccId && cleanAccId === cleanTargetAccId) {
      return res.status(400).json({ message: 'Bron- en doelrekening mogen niet dezelfde rekening zijn.' });
    }

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    const exRes = await pool.request()
      .input('itemId', sql.Int, itemId)
      .query('SELECT item_id, user_id, account_id, target_account_id FROM PF_CashflowItems WHERE item_id = @itemId');
    const existing = exRes.recordset?.[0];
    if (!existing) {
      return res.status(404).json({ message: 'Post niet gevonden.' });
    }

    const canEdit = Number(existing.user_id) === userId
      || (existing.account_id && await getAccessibleAccount(pool, userId, existing.account_id))
      || (existing.target_account_id && await getAccessibleAccount(pool, userId, existing.target_account_id));
    if (!canEdit) {
      return res.status(403).json({ message: 'Geen toestemming om deze post te bewerken.' });
    }

    await pool.request()
      .input('itemId', sql.Int, itemId)
      .input('accId', sql.Int, cleanAccId)
      .input('tgtAccId', sql.Int, cleanTargetAccId)
      .input('day', sql.Int, cleanDay)
      .input('desc', sql.NVarChar, cleanDesc)
      .input('type', sql.VarChar, cleanType)
      .input('amt', sql.Decimal(18, 2), cleanAmt)
      .input('freq', sql.VarChar, cleanFreq)
      .input('bMonth', sql.Int, cleanMonth)
      .input('cat', sql.NVarChar, String(category || '').trim() || null)
      .input('active', sql.Bit, is_active !== false ? 1 : 0)
      .query(`
        UPDATE PF_CashflowItems
        SET account_id = COALESCE(@accId, account_id),
            target_account_id = @tgtAccId,
            day_of_month = @day, description = @desc, item_type = @type,
            amount = @amt, frequency = @freq, billing_month = @bMonth,
            category = @cat, is_active = @active, updated_at = GETDATE()
        WHERE item_id = @itemId
      `);

    res.json({ message: `Post "${cleanDesc}" bijgewerkt!` });
  } catch (err) {
    console.error('Fout bij bijwerken cashflow item:', err);
    res.status(500).json({ message: 'Kon post niet bijwerken: ' + err.message });
  }
};

// DELETE /api/cashflow/items/:itemId — Verwijder een post of overschrijving (vanaf bron- óf doelrekening!)
const deleteCashflowItem = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen vaste posten verwijderen.' });
    }
    const userId = getEffectiveUserId(req);
    const itemId = Number(req.params.itemId);

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    const exRes = await pool.request()
      .input('itemId', sql.Int, itemId)
      .query('SELECT item_id, user_id, account_id, target_account_id FROM PF_CashflowItems WHERE item_id = @itemId');
    const existing = exRes.recordset?.[0];
    if (!existing) {
      return res.status(404).json({ message: 'Post niet gevonden.' });
    }

    const canDelete = Number(existing.user_id) === userId
      || (existing.account_id && await getAccessibleAccount(pool, userId, existing.account_id))
      || (existing.target_account_id && await getAccessibleAccount(pool, userId, existing.target_account_id));
    if (!canDelete) {
      return res.status(403).json({ message: 'Geen toestemming om deze post te verwijderen.' });
    }

    await pool.request()
      .input('itemId', sql.Int, itemId)
      .query('DELETE FROM PF_CashflowItems WHERE item_id = @itemId');

    res.json({ message: 'Post verwijderd.' });
  } catch (err) {
    console.error('Fout bij verwijderen cashflow item:', err);
    res.status(500).json({ message: 'Kon post niet verwijderen: ' + err.message });
  }
};

// POST /api/cashflow/shared/create-account — Maak een gemeenschappelijke rekening aan + optioneel direct partner uitnodigen
const createSharedAccount = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen gemeenschappelijke rekening aanmaken.' });
    }
    const userId = getEffectiveUserId(req);
    const { name, amount = 0, safety_buffer = 500, partner_identifier = '' } = req.body || {};

    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ message: 'Geef een naam op voor de gemeenschappelijke rekening.' });
    }

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    const insAcc = await pool.request()
      .input('userId', sql.Int, userId)
      .input('name', sql.NVarChar, cleanName)
      .input('amt', sql.Decimal(18, 2), Number(amount || 0))
      .input('buf', sql.Decimal(18, 2), Math.max(0, Number(safety_buffer || 0)))
      .query(`
        INSERT INTO PF_UserCashAccounts
        (user_id, name, broker_id, amount, purpose, include_in_investable, buffer_mode, monthly_fixed_expenses, buffer_months, fixed_buffer_amount, is_auto_broker)
        OUTPUT INSERTED.account_id
        VALUES (@userId, @name, NULL, @amt, 'DAILY_EXPENSES', 0, 'FIXED', 0, 1, @buf, 0)
      `);

    const newAccountId = Number(insAcc.recordset[0].account_id);

    await pool.request()
      .input('userId', sql.Int, userId)
      .input('accId', sql.Int, newAccountId)
      .input('buf', sql.Decimal(18, 2), Math.max(0, Number(safety_buffer || 0)))
      .query('INSERT INTO PF_CashflowAccountSettings (user_id, account_id, safety_buffer, updated_at) VALUES (@userId, @accId, @buf, GETDATE())');

    let inviteMsg = '';
    const cleanPartner = String(partner_identifier || '').trim();
    if (cleanPartner) {
      const pRes = await pool.request()
        .input('ident', sql.NVarChar, cleanPartner)
        .query('SELECT TOP 1 id, username FROM PF_Users WHERE LOWER(username) = LOWER(@ident) OR LOWER(email) = LOWER(@ident)');
      const partner = pRes.recordset?.[0];
      if (partner && Number(partner.id) !== userId) {
        await pool.request()
          .input('accId', sql.Int, newAccountId)
          .input('ownerId', sql.Int, userId)
          .input('memberId', sql.Int, Number(partner.id))
          .input('invBy', sql.Int, userId)
          .query(`
            INSERT INTO PF_SharedAccountMembers (account_id, owner_user_id, member_user_id, invited_by_user_id, status, role)
            VALUES (@accId, @ownerId, @memberId, @invBy, 'PENDING', 'MEMBER')
          `);
        inviteMsg = ` Uitnodiging verzonden naar ${partner.username}!`;
      } else {
        inviteMsg = ` (Gebruiker "${cleanPartner}" niet gevonden — je kunt later alsnog uitnodigen.)`;
      }
    }

    res.status(201).json({
      message: `Gemeenschappelijke rekening "${cleanName}" aangemaakt!${inviteMsg}`,
      account_id: newAccountId
    });
  } catch (err) {
    console.error('Fout bij aanmaken gemeenschappelijke rekening:', err);
    res.status(500).json({ message: 'Kon gemeenschappelijke rekening niet aanmaken: ' + err.message });
  }
};

// POST /api/cashflow/shared/invite — Nodig een partner uit op een bestaande rekening (op gebruikersnaam of e-mail)
const invitePartnerToAccount = async (req, res) => {
  try {
    if (req.user?.role === 'demo') {
      return res.status(403).json({ message: 'Demo-account kan geen gebruikers uitnodigen.' });
    }
    const userId = getEffectiveUserId(req);
    const { account_id, partner_identifier } = req.body || {};

    const cleanAccId = Number(account_id);
    const cleanIdent = String(partner_identifier || '').trim();
    if (!cleanAccId || !cleanIdent) {
      return res.status(400).json({ message: 'Kies een rekening en vul een gebruikersnaam of e-mailadres in.' });
    }

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    const accRes = await pool.request()
      .input('accId', sql.Int, cleanAccId)
      .input('userId', sql.Int, userId)
      .query('SELECT account_id, name, user_id FROM PF_UserCashAccounts WHERE account_id = @accId AND user_id = @userId');
    if (accRes.recordset.length === 0) {
      return res.status(403).json({ message: 'Alleen de eigenaar van een rekening kan een partner uitnodigen.' });
    }

    const userRes = await pool.request()
      .input('ident', sql.NVarChar, cleanIdent)
      .query('SELECT TOP 1 id, username, email FROM PF_Users WHERE LOWER(username) = LOWER(@ident) OR LOWER(email) = LOWER(@ident)');
    const partner = userRes.recordset?.[0];
    if (!partner) {
      return res.status(404).json({ message: `Geen gebruiker gevonden met gebruikersnaam of e-mail "${cleanIdent}".` });
    }
    if (Number(partner.id) === userId) {
      return res.status(400).json({ message: 'Je kunt jezelf niet uitnodigen op je eigen rekening.' });
    }

    const existing = await pool.request()
      .input('accId', sql.Int, cleanAccId)
      .input('memberId', sql.Int, Number(partner.id))
      .query('SELECT member_id, status FROM PF_SharedAccountMembers WHERE account_id = @accId AND member_user_id = @memberId');

    if (existing.recordset.length > 0) {
      await pool.request()
        .input('mid', sql.Int, existing.recordset[0].member_id)
        .query("UPDATE PF_SharedAccountMembers SET status = 'PENDING', updated_at = GETDATE() WHERE member_id = @mid");
    } else {
      await pool.request()
        .input('accId', sql.Int, cleanAccId)
        .input('ownerId', sql.Int, userId)
        .input('memberId', sql.Int, Number(partner.id))
        .input('invBy', sql.Int, userId)
        .query(`
          INSERT INTO PF_SharedAccountMembers (account_id, owner_user_id, member_user_id, invited_by_user_id, status, role)
          VALUES (@accId, @ownerId, @memberId, @invBy, 'PENDING', 'MEMBER')
        `);
    }

    res.json({ message: `Uitnodiging voor "${accRes.recordset[0].name}" verzonden naar ${partner.username}!` });
  } catch (err) {
    console.error('Fout bij uitnodigen partner:', err);
    res.status(500).json({ message: 'Kon partner niet uitnodigen: ' + err.message });
  }
};

// POST /api/cashflow/shared/respond — Accepteer of weiger een uitnodiging voor een gemeenschappelijke rekening
const respondToSharedInvite = async (req, res) => {
  try {
    const userId = getEffectiveUserId(req);
    const { member_id, accept } = req.body || {};

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    const newStatus = accept ? 'ACCEPTED' : 'DECLINED';
    await pool.request()
      .input('mid', sql.Int, Number(member_id))
      .input('userId', sql.Int, userId)
      .input('st', sql.VarChar, newStatus)
      .query('UPDATE PF_SharedAccountMembers SET status = @st, updated_at = GETDATE() WHERE member_id = @mid AND member_user_id = @userId');

    res.json({ message: accept ? 'Uitnodiging geaccepteerd! De gemeenschappelijke rekening staat nu in je overzicht.' : 'Uitnodiging geweigerd.' });
  } catch (err) {
    console.error('Fout bij beantwoorden uitnodiging:', err);
    res.status(500).json({ message: 'Kon uitnodiging niet verwerken: ' + err.message });
  }
};

// DELETE /api/cashflow/shared/members/:memberId — Verwijder een lid of stap uit een gemeenschappelijke rekening
const removeSharedMember = async (req, res) => {
  try {
    const userId = getEffectiveUserId(req);
    const memberId = Number(req.params.memberId);

    const pool = await sql.connect(config);
    await ensureCashflowTables(pool);

    await pool.request()
      .input('mid', sql.Int, memberId)
      .input('userId', sql.Int, userId)
      .query('DELETE FROM PF_SharedAccountMembers WHERE member_id = @mid AND (owner_user_id = @userId OR member_user_id = @userId)');

    res.json({ message: 'Koppeling met gemeenschappelijke rekening verwijderd.' });
  } catch (err) {
    console.error('Fout bij verwijderen lid:', err);
    res.status(500).json({ message: 'Kon lid niet verwijderen: ' + err.message });
  }
};

module.exports = {
  getCashflowOverview,
  saveCashflowSettings,
  addCashflowItem,
  updateCashflowItem,
  deleteCashflowItem,
  createSharedAccount,
  invitePartnerToAccount,
  respondToSharedInvite,
  removeSharedMember
};
