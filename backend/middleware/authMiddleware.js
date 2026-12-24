const jwt = require('jsonwebtoken');
const { sql } = require('../config/database');
const { isPublicLoginEnabled, getAppCatalog, PUBLIC_LOGIN_DISABLED_MESSAGE } = require('../config/appSettings');

const ALL_TRUE_PERMISSIONS = {
  canViewBudget: true,
  canViewDashboard: true,
  canViewPortfolio: true,
  canViewPortfolioOverview: true,
  canViewPortfolioTransactions: true,
  canViewPortfolioTaxes: true,
  canViewPortfolioDiversification: true,
  canViewPortfolioDividends: true,
  canViewPortfolioGrowth: true,
  canViewPortfolioMetrics: true,
  canViewPortfolioIncome: true,
  canUseBrokerApiSync: true,
  canUsePortfolioTimeline: true,
  canExportTaxReports: true,
  canUseStockStrategy: true,
  canUseEtfStrategy: true,
  canViewStrategyBuilder: true,
  canViewAnalysis: true,
  canViewDataStatus: true,
  canViewScreener: true,
  canViewFormulas: true,
  canEditSystemData: true,
  canReceiveStrategyAlerts: true,
};

const ALL_FALSE_PERMISSIONS = {
  canViewBudget: false,
  canViewDashboard: false,
  canViewPortfolio: false,
  canViewPortfolioOverview: false,
  canViewPortfolioTransactions: false,
  canViewPortfolioTaxes: false,
  canViewPortfolioDiversification: false,
  canViewPortfolioDividends: false,
  canViewPortfolioGrowth: false,
  canViewPortfolioMetrics: false,
  canViewPortfolioIncome: false,
  canUseBrokerApiSync: false,
  canUsePortfolioTimeline: false,
  canExportTaxReports: false,
  canUseStockStrategy: false,
  canUseEtfStrategy: false,
  canViewStrategyBuilder: false,
  canViewAnalysis: false,
  canViewDataStatus: false,
  canViewScreener: false,
  canViewFormulas: false,
  canEditSystemData: false,
  canReceiveStrategyAlerts: false,
};

const DEFAULT_PERMISSIONS_BY_MODE = {
  free: {
    ...ALL_FALSE_PERMISSIONS,
    canViewPortfolio: true,
    canViewPortfolioOverview: true,
    canViewPortfolioTransactions: true,
    canViewPortfolioTaxes: true,
    canUseBrokerApiSync: false,
    canUsePortfolioTimeline: false,
    canExportTaxReports: true,
  },
  premium: {
    ...ALL_TRUE_PERMISSIONS,
    canViewScreener: false,
    canViewFormulas: false,
    canEditSystemData: false,
  },
  fiscus_beta: {
    ...ALL_FALSE_PERMISSIONS,
    canViewPortfolio: true,
    canViewPortfolioOverview: true,
    canViewPortfolioTransactions: true,
    canViewPortfolioTaxes: true,
    canUseBrokerApiSync: false,
    canUsePortfolioTimeline: false,
    canExportTaxReports: true,
  },
  budget_only: {
    ...ALL_FALSE_PERMISSIONS,
    canViewBudget: true,
  },
  portfolio_only: {
    ...ALL_FALSE_PERMISSIONS,
    canViewBudget: true,
    canViewPortfolio: true,
    canViewPortfolioOverview: true,
    canViewPortfolioTransactions: true,
    canViewPortfolioTaxes: true,
    canViewPortfolioDiversification: true,
    canViewPortfolioDividends: true,
    canViewPortfolioGrowth: true,
    canUseBrokerApiSync: true,
  },
  arne_advies: {
    ...ALL_TRUE_PERMISSIONS,
    canViewScreener: false,
    canViewFormulas: false,
    canEditSystemData: false,
  },
  full_access: {
    ...ALL_TRUE_PERMISSIONS,
  },
};

const buildUserPermissions = (roleOrUserObj, strategyMode = 'portfolio_only', rawPermissionsJson = null, userId = null) => {
  let role = roleOrUserObj;
  let mode = strategyMode;
  let rawPerms = rawPermissionsJson;
  let uid = userId;

  if (roleOrUserObj && typeof roleOrUserObj === 'object') {
    uid = roleOrUserObj.id || roleOrUserObj.userID || null;
    role = Number(uid) === 1 ? 'admin' : (roleOrUserObj.role || 'starter');
    mode = Number(uid) === 1 ? 'full_access' : (roleOrUserObj.strategy_mode || (role === 'starter' || role === 'user' ? 'portfolio_only' : 'arne_advies'));
    rawPerms = roleOrUserObj.permissions || null;
  }

  // Admins hebben altijd 100% toegang tot alles
  if (Number(uid) === 1 || role === 'admin') {
    return { ...DEFAULT_PERMISSIONS_BY_MODE.full_access };
  }

  let baseMode = DEFAULT_PERMISSIONS_BY_MODE[mode];
  if (role === 'free') {
    baseMode = DEFAULT_PERMISSIONS_BY_MODE.free;
  } else if (role === 'premium') {
    baseMode = DEFAULT_PERMISSIONS_BY_MODE.premium;
  } else if (role === 'fiscus_beta') {
    baseMode = DEFAULT_PERMISSIONS_BY_MODE.fiscus_beta;
  } else if (role === 'budget_only') {
    baseMode = DEFAULT_PERMISSIONS_BY_MODE.budget_only;
  } else if (!baseMode) {
    if (role === 'starter' || role === 'portfolio_only') {
      baseMode = DEFAULT_PERMISSIONS_BY_MODE.portfolio_only;
    } else if (role === 'pro' || role === 'arne_advies') {
      baseMode = DEFAULT_PERMISSIONS_BY_MODE.arne_advies;
    } else {
      baseMode = DEFAULT_PERMISSIONS_BY_MODE.portfolio_only;
    }
  }

  let custom = {};
  if (rawPerms) {
    if (typeof rawPerms === 'string') {
      try {
        custom = JSON.parse(rawPerms);
      } catch (e) {
        custom = {};
      }
    } else if (typeof rawPerms === 'object') {
      custom = rawPerms;
    }
  }

  const merged = {
    ...baseMode,
    ...custom,
  };

  if (merged.canViewStrategyBuilder === undefined) {
    merged.canViewStrategyBuilder = Boolean(merged.canUseStockStrategy || merged.canUseEtfStrategy || merged.canViewScreener);
  }

  return merged;
};

const isAdminUser = (reqOrUser) => {
  if (!reqOrUser) return false;
  const u = reqOrUser.user || reqOrUser;
  return Number(u.userID || u.id) === 1 || u.role === 'admin';
};

/**
 * Geeft de veilige user_id terug voor database-queries:
 * - ALTIJD de geverifieerde userID uit het JWT-token.
 * - Query/body parameters zoals ?userId=... worden NOOIT gebruikt om een ander portfolio op te halen.
 * - Valt NOOIT stilzwijgend terug op user_id = 1.
 */
const getEffectiveUserId = (req) => {
  if (!req || !req.user) return null;
  const tokenUserId = Number(req.user.actualUserId || req.user.userID || req.user.id);
  return Number.isFinite(tokenUserId) && tokenUserId > 0 ? tokenUserId : null;
};

const verifyToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(403).json({ message: 'Geen token voorzien. Toegang geweigerd.' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (Number(decoded.userID) === 1 || Number(decoded.actualUserId) === 1) {
      decoded.role = 'admin';
    }
    req.user = decoded;

    // Master-schakelaar: als publiek inloggen uit staat, mogen enkel admins actieve API-calls doen
    if (!isAdminUser(decoded)) {
      const publicLoginEnabled = await isPublicLoginEnabled();
      if (!publicLoginEnabled) {
        return res.status(403).json({
          message: PUBLIC_LOGIN_DISABLED_MESSAGE,
          code: 'PUBLIC_LOGIN_DISABLED',
        });
      }
    }

    next();
  } catch (err) {
    return res.status(401).json({ message: 'Ongeldige of verlopen token. Log opnieuw in.' });
  }
};

const requireAdmin = (req, res, next) => {
  if (!isAdminUser(req)) {
    return res.status(403).json({ message: 'Alleen de beheerder heeft toegang tot deze actie.' });
  }
  next();
};

/**
 * Waterdichte rol-privilege controle op de backend (zoals bij GeoDynamics / abonnement-downgrades):
 * Controleert live de rechten van de huidige rol van de gebruiker in de database.
 * Admins hebben altijd volledige toegang.
 */
const requirePermission = (permissionKey) => async (req, res, next) => {
  if (isAdminUser(req)) return next();
  try {
    const uid = getEffectiveUserId(req);
    if (!uid) {
      return res.status(401).json({ message: 'Niet geautoriseerd.' });
    }
    const result = await new sql.Request()
      .input('id', sql.Int, uid)
      .query(`
        SELECT u.role, u.strategy_mode, u.permissions, r.permissions_json AS role_permissions_json
        FROM PF_Users u
        LEFT JOIN PF_Roles r ON r.role_key = u.role
        WHERE u.id = @id
      `);
    const row = result.recordset?.[0];
    if (!row) {
      return res.status(403).json({ message: 'Gebruiker niet gevonden.' });
    }
    const rawPerms = row.role_permissions_json || row.permissions || null;
    const rolePerms = buildUserPermissions(row.role, row.strategy_mode, rawPerms, uid);
    const appCatalog = await getAppCatalog();
    // Niveau 1 (appCatalog) EN Niveau 2 (rol-privileges) moeten beide AAN staan voor niet-admins
    if (appCatalog[permissionKey] !== false && rolePerms[permissionKey]) {
      req.userPermissions = rolePerms;
      return next();
    }
    return res.status(403).json({
      message: 'Je huidige rol of abonnement heeft geen toegang tot deze functie.',
      missingPermission: permissionKey,
    });
  } catch (err) {
    console.error('Fout bij controleren rol-privilege:', err.message);
    return res.status(500).json({ message: 'Fout bij controleren toegangsrechten.' });
  }
};

const blockDemoWrites = (req, res, next) => {
  if (req.user?.role === 'demo' && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    return res.status(403).json({ message: 'Demo-account kan geen gegevens wijzigen.' });
  }
  next();
};

verifyToken.requireAdmin = requireAdmin;
verifyToken.requirePermission = requirePermission;
verifyToken.isAdminUser = isAdminUser;
verifyToken.getEffectiveUserId = getEffectiveUserId;
verifyToken.buildUserPermissions = buildUserPermissions;
verifyToken.DEFAULT_PERMISSIONS_BY_MODE = DEFAULT_PERMISSIONS_BY_MODE;
verifyToken.ALL_TRUE_PERMISSIONS = ALL_TRUE_PERMISSIONS;
verifyToken.ALL_FALSE_PERMISSIONS = ALL_FALSE_PERMISSIONS;
verifyToken.blockDemoWrites = blockDemoWrites;

module.exports = verifyToken;
