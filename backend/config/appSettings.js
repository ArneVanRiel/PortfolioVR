// config/appSettings.js
const { sql } = require('./database');

const PUBLIC_ACCESS_DISABLED_MESSAGE =
  'Registreren en aanmelden staat momenteel uit. De app is tijdelijk enkel toegankelijk voor beheerders.';
const PUBLIC_LOGIN_DISABLED_MESSAGE =
  'Aanmelden voor reguliere gebruikers staat momenteel uit. De app is tijdelijk enkel toegankelijk voor beheerders.';
const PUBLIC_REGISTER_DISABLED_MESSAGE =
  'Nieuwe registraties staan momenteel uit. Heb je al een account? Log dan in via het tabblad Inloggen.';

const DEFAULT_APP_CATALOG = {
  // 1. Hoofdtabbladen
  canViewPortfolio: true,
  canViewBudget: false,
  canViewAnalysis: false,
  canViewStrategyBuilder: false,
  canViewDashboard: false,
  // 2. Deeltabbladen (Portfolio)
  canViewPortfolioOverview: true,
  canViewPortfolioTransactions: true,
  canViewPortfolioTaxes: true,
  canViewPortfolioDiversification: true,
  canViewPortfolioDividends: true,
  canViewPortfolioGrowth: true,
  canViewPortfolioMetrics: false,
  canViewPortfolioIncome: false,
  canUseStockStrategy: false,
  canUseEtfStrategy: false,
  // 3. Functies
  canUseBrokerApiSync: true,
  canUsePortfolioTimeline: true,
  canExportTaxReports: true,
  canViewDataStatus: false,
  canReceiveStrategyAlerts: false,
  canViewScreener: false,
  canViewFormulas: false,
  canEditSystemData: false,
};

let settingsTableInitialized = false;
let cachedAllowPublicLogin = null;
let cachedAllowPublicRegister = null;
let cachedAppCatalog = null;
let cacheExpiresAt = 0;
const CACHE_TTL_MS = 5000;

const ensureAppSettingsTable = async () => {
  if (settingsTableInitialized) return;
  try {
    await new sql.Request().query(`
      IF OBJECT_ID('PF_AppSettings', 'U') IS NULL
      BEGIN
        CREATE TABLE PF_AppSettings (
          setting_key NVARCHAR(100) PRIMARY KEY,
          setting_value NVARCHAR(MAX) NOT NULL,
          updated_at DATETIME NOT NULL DEFAULT GETDATE()
        );
      END;

      IF NOT EXISTS (SELECT 1 FROM PF_AppSettings WHERE setting_key = 'allow_public_access')
      BEGIN
        INSERT INTO PF_AppSettings (setting_key, setting_value, updated_at)
        VALUES ('allow_public_access', 'false', GETDATE());
      END;

      IF NOT EXISTS (SELECT 1 FROM PF_AppSettings WHERE setting_key = 'allow_public_login')
      BEGIN
        INSERT INTO PF_AppSettings (setting_key, setting_value, updated_at)
        SELECT 'allow_public_login', setting_value, GETDATE()
        FROM PF_AppSettings WHERE setting_key = 'allow_public_access';
      END;

      IF NOT EXISTS (SELECT 1 FROM PF_AppSettings WHERE setting_key = 'allow_public_register')
      BEGIN
        INSERT INTO PF_AppSettings (setting_key, setting_value, updated_at)
        SELECT 'allow_public_register', setting_value, GETDATE()
        FROM PF_AppSettings WHERE setting_key = 'allow_public_access';
      END;

      IF NOT EXISTS (SELECT 1 FROM PF_AppSettings WHERE setting_key = 'app_catalog')
      BEGIN
        INSERT INTO PF_AppSettings (setting_key, setting_value, updated_at)
        VALUES ('app_catalog', '${JSON.stringify(DEFAULT_APP_CATALOG)}', GETDATE());
      END;
    `);
    settingsTableInitialized = true;
  } catch (err) {
    console.warn('Waarschuwing bij initialiseren PF_AppSettings:', err.message);
  }
};

const readBoolSetting = async (key) => {
  await ensureAppSettingsTable();
  const res = await new sql.Request()
    .input('key', sql.NVarChar, key)
    .query('SELECT setting_value FROM PF_AppSettings WHERE setting_key = @key');
  const raw = res.recordset?.[0]?.setting_value;
  return String(raw || 'false').toLowerCase() === 'true';
};

const writeBoolSetting = async (key, enabled) => {
  const boolVal = Boolean(enabled);
  const strVal = boolVal ? 'true' : 'false';
  await ensureAppSettingsTable();
  await new sql.Request()
    .input('key', sql.NVarChar, key)
    .input('val', sql.NVarChar(sql.MAX), strVal)
    .query(`
      IF EXISTS (SELECT 1 FROM PF_AppSettings WHERE setting_key = @key)
        UPDATE PF_AppSettings SET setting_value = @val, updated_at = GETDATE() WHERE setting_key = @key
      ELSE
        INSERT INTO PF_AppSettings (setting_key, setting_value, updated_at) VALUES (@key, @val, GETDATE())
    `);
  return boolVal;
};

const isPublicLoginEnabled = async ({ forceRefresh = false } = {}) => {
  const now = Date.now();
  if (!forceRefresh && cachedAllowPublicLogin !== null && now < cacheExpiresAt) {
    return cachedAllowPublicLogin;
  }
  try {
    const enabled = await readBoolSetting('allow_public_login');
    cachedAllowPublicLogin = enabled;
    cacheExpiresAt = now + CACHE_TTL_MS;
    return enabled;
  } catch (err) {
    console.error('Fout bij lezen allow_public_login (fail-closed naar false):', err.message);
    return false;
  }
};

const setPublicLoginEnabled = async (enabled) => {
  const boolVal = await writeBoolSetting('allow_public_login', enabled);
  cachedAllowPublicLogin = boolVal;
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  return boolVal;
};

const isPublicRegisterEnabled = async ({ forceRefresh = false } = {}) => {
  const now = Date.now();
  if (!forceRefresh && cachedAllowPublicRegister !== null && now < cacheExpiresAt) {
    return cachedAllowPublicRegister;
  }
  try {
    const enabled = await readBoolSetting('allow_public_register');
    cachedAllowPublicRegister = enabled;
    cacheExpiresAt = now + CACHE_TTL_MS;
    return enabled;
  } catch (err) {
    console.error('Fout bij lezen allow_public_register (fail-closed naar false):', err.message);
    return false;
  }
};

const setPublicRegisterEnabled = async (enabled) => {
  const boolVal = await writeBoolSetting('allow_public_register', enabled);
  cachedAllowPublicRegister = boolVal;
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  return boolVal;
};

// Backwards-compatible aliases
const isPublicAccessEnabled = async (opts = {}) => isPublicLoginEnabled(opts);
const setPublicAccessEnabled = async (enabled) => {
  await writeBoolSetting('allow_public_access', enabled);
  await setPublicLoginEnabled(enabled);
  await setPublicRegisterEnabled(enabled);
  return Boolean(enabled);
};

const getAppCatalog = async ({ forceRefresh = false } = {}) => {
  const now = Date.now();
  if (!forceRefresh && cachedAppCatalog !== null && now < cacheExpiresAt) {
    return cachedAppCatalog;
  }
  try {
    await ensureAppSettingsTable();
    const res = await new sql.Request()
      .input('key', sql.NVarChar, 'app_catalog')
      .query('SELECT setting_value FROM PF_AppSettings WHERE setting_key = @key');

    const raw = res.recordset?.[0]?.setting_value;
    let parsed = {};
    if (raw) {
      try { parsed = JSON.parse(raw); } catch {}
    }
    const merged = { ...DEFAULT_APP_CATALOG, ...parsed };
    cachedAppCatalog = merged;
    cacheExpiresAt = now + CACHE_TTL_MS;
    return merged;
  } catch (err) {
    console.error('Fout bij lezen app_catalog:', err.message);
    return { ...DEFAULT_APP_CATALOG };
  }
};

const setAppCatalog = async (incomingCatalog) => {
  await ensureAppSettingsTable();
  const current = await getAppCatalog({ forceRefresh: true });
  const next = { ...current };
  Object.keys(DEFAULT_APP_CATALOG).forEach((k) => {
    if (incomingCatalog && typeof incomingCatalog[k] === 'boolean') {
      next[k] = incomingCatalog[k];
    }
  });
  const strVal = JSON.stringify(next);
  await new sql.Request()
    .input('key', sql.NVarChar, 'app_catalog')
    .input('val', sql.NVarChar(sql.MAX), strVal)
    .query(`
      IF EXISTS (SELECT 1 FROM PF_AppSettings WHERE setting_key = @key)
        UPDATE PF_AppSettings SET setting_value = @val, updated_at = GETDATE() WHERE setting_key = @key
      ELSE
        INSERT INTO PF_AppSettings (setting_key, setting_value, updated_at) VALUES (@key, @val, GETDATE())
    `);

  cachedAppCatalog = next;
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  return next;
};

const getAppSettings = async () => {
  const [allowPublicLogin, allowPublicRegister, appCatalog] = await Promise.all([
    isPublicLoginEnabled({ forceRefresh: true }),
    isPublicRegisterEnabled({ forceRefresh: true }),
    getAppCatalog({ forceRefresh: true }),
  ]);
  return {
    allowPublicAccess: allowPublicLogin && allowPublicRegister,
    allowPublicLogin,
    allowPublicRegister,
    appCatalog,
  };
};

module.exports = {
  PUBLIC_ACCESS_DISABLED_MESSAGE,
  PUBLIC_LOGIN_DISABLED_MESSAGE,
  PUBLIC_REGISTER_DISABLED_MESSAGE,
  DEFAULT_APP_CATALOG,
  ensureAppSettingsTable,
  isPublicAccessEnabled,
  setPublicAccessEnabled,
  isPublicLoginEnabled,
  setPublicLoginEnabled,
  isPublicRegisterEnabled,
  setPublicRegisterEnabled,
  getAppCatalog,
  setAppCatalog,
  getAppSettings,
};
