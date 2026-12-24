// controllers/authController.js
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { sql } = require('../config/database');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const {
    isAdminUser,
    buildUserPermissions,
    DEFAULT_PERMISSIONS_BY_MODE,
    ALL_TRUE_PERMISSIONS,
    ALL_FALSE_PERMISSIONS
} = require('../middleware/authMiddleware');
const {
    isPublicAccessEnabled,
    setPublicAccessEnabled,
    isPublicLoginEnabled,
    setPublicLoginEnabled,
    isPublicRegisterEnabled,
    setPublicRegisterEnabled,
    getAppCatalog,
    setAppCatalog,
    getAppSettings,
    PUBLIC_ACCESS_DISABLED_MESSAGE,
    PUBLIC_LOGIN_DISABLED_MESSAGE,
    PUBLIC_REGISTER_DISABLED_MESSAGE
} = require('../config/appSettings');
const {
    generateTotpSecret,
    verifyTotpToken,
    generateTotpQrDataUrl
} = require('../utils/totp');

// In-memory store voor OTP's
const otpStore = new Map();

// Standaard systeemrollen (opgesplitst per abonnement: Gratis, Premium, Beheerder)
const SYSTEM_DEFAULT_ROLES = [
    {
        role_key: 'free',
        role_name: '🆓 Gratis Gebruiker (Standaard)',
        description: 'Standaard gratis abonnement: Portfolio (Overzicht, Transacties via handmatig/CSV, en Belgische Fiscus & TOB). Geen Broker API-koppeling.',
        is_system: 1,
        permissions: { ...DEFAULT_PERMISSIONS_BY_MODE.free }
    },
    {
        role_key: 'premium',
        role_name: '⚡ Premium Gebruiker',
        description: 'Volledig betalend abonnement: alle gebruikers-tabbladen (Portfolio, Budget, Analyse, Strategie), alle deeltabbladen én Broker API-koppelingen. Gebruikers kiezen zelf welke modules zichtbaar zijn.',
        is_system: 1,
        permissions: { ...DEFAULT_PERMISSIONS_BY_MODE.premium }
    },
    {
        role_key: 'admin',
        role_name: '👑 Beheerder (Volledige Toegang)',
        description: 'Volledige inzage in alle pagina\'s, strategieën, screener, backtest, DCF-formules en het beheerderspaneel.',
        is_system: 1,
        permissions: { ...ALL_TRUE_PERMISSIONS }
    }
];

let rolesTableInitialized = false;
const ensureRolesTableAndColumns = async () => {
    if (rolesTableInitialized) return;
    try {
        const req = new sql.Request();
        await req.query(`
            IF OBJECT_ID('PF_Roles', 'U') IS NULL
            BEGIN
                CREATE TABLE PF_Roles (
                    role_id INT IDENTITY(1,1) PRIMARY KEY,
                    role_key NVARCHAR(50) NOT NULL UNIQUE,
                    role_name NVARCHAR(100) NOT NULL,
                    description NVARCHAR(500) NULL,
                    permissions_json NVARCHAR(MAX) NOT NULL,
                    is_system BIT NOT NULL DEFAULT 0,
                    created_at DATETIME NOT NULL DEFAULT GETDATE(),
                    updated_at DATETIME NOT NULL DEFAULT GETDATE()
                );
            END;

            IF COL_LENGTH('PF_Roles', 'is_active') IS NULL
            BEGIN
                ALTER TABLE PF_Roles ADD is_active BIT NOT NULL DEFAULT 1;
            END;

            IF COL_LENGTH('PF_Users', 'must_change_password') IS NULL
            BEGIN
                ALTER TABLE PF_Users ADD must_change_password BIT NOT NULL DEFAULT 0;
            END;

            IF COL_LENGTH('PF_Users', 'enabled_modules_json') IS NULL
            BEGIN
                ALTER TABLE PF_Users ADD enabled_modules_json NVARCHAR(MAX) NULL;
            END;

            IF COL_LENGTH('PF_Users', 'onboarding_completed') IS NULL
            BEGIN
                ALTER TABLE PF_Users ADD onboarding_completed BIT NOT NULL DEFAULT 0;
            END;

            IF COL_LENGTH('PF_Users', 'totp_secret') IS NULL
            BEGIN
                ALTER TABLE PF_Users ADD totp_secret NVARCHAR(128) NULL;
            END;

            IF COL_LENGTH('PF_Users', 'totp_enabled') IS NULL
            BEGIN
                ALTER TABLE PF_Users ADD totp_enabled BIT NOT NULL DEFAULT 0;
            END;
        `);

        for (const def of SYSTEM_DEFAULT_ROLES) {
            const seedReq = new sql.Request();
            seedReq.input('key', sql.NVarChar, def.role_key);
            seedReq.input('name', sql.NVarChar, def.role_name);
            seedReq.input('desc', sql.NVarChar, def.description);
            seedReq.input('perms', sql.NVarChar(sql.MAX), JSON.stringify(def.permissions));
            seedReq.input('sys', sql.Bit, def.is_system ? 1 : 0);
            await seedReq.query(`
                IF NOT EXISTS (SELECT 1 FROM PF_Roles WHERE role_key = @key)
                INSERT INTO PF_Roles (role_key, role_name, description, permissions_json, is_system)
                VALUES (@key, @name, @desc, @perms, @sys);
            `);
        }

        // Migreer bestaande reguliere gebruikers die 'user' hadden en 'portfolio_only' of 'arne_advies' naar de juiste rol
        await new sql.Request().query(`
            UPDATE PF_Users
            SET role = CASE WHEN strategy_mode = 'portfolio_only' THEN 'starter' ELSE 'pro' END
            WHERE id != 1 AND role = 'user';
        `);

        rolesTableInitialized = true;
    } catch (err) {
        console.warn('Waarschuwing bij initialiseren PF_Roles:', err.message);
    }
};

const fetchRolesMapFromDb = async () => {
    await ensureRolesTableAndColumns();
    const res = await new sql.Request().query('SELECT * FROM PF_Roles ORDER BY is_system DESC, role_id ASC');
    const roles = (res.recordset || []).map(r => {
        let perms = {};
        try {
            perms = r.permissions_json ? JSON.parse(r.permissions_json) : {};
        } catch (e) {}
        return {
            role_id: r.role_id,
            role_key: r.role_key,
            role_name: r.role_name,
            description: r.description || '',
            permissions: perms,
            is_system: Boolean(r.is_system),
            is_active: (r.role_key === 'admin' || r.role_key === 'free') ? true : (r.is_active !== false && r.is_active !== 0)
        };
    });
    const byKey = new Map();
    roles.forEach(r => byKey.set(r.role_key, r));
    return { roles, byKey };
};

const computeActiveProFeatures = (roles, appCatalog) => {
    const proMap = {};
    (roles || []).forEach(r => {
        if (!r || r.role_key === 'admin' || r.role_key === 'free' || r.is_active === false) return;
        const rp = r.permissions || {};
        Object.keys(rp).forEach(k => {
            if (rp[k] === true && (!appCatalog || appCatalog[k] !== false)) {
                proMap[k] = true;
            }
        });
    });
    return proMap;
};

const DEFAULT_MODULE_ORDER = ['portfolio', 'budget', 'analysis', 'strategy', 'dashboard'];

const DEFAULT_USER_ENABLED_MODULES = {
    portfolio: true,
    budget: false,
    analysis: false,
    strategy: false,
    dashboard: false,
    order: [...DEFAULT_MODULE_ORDER],
    defaultStart: 'portfolio',
};

const parseEnabledModules = (rawJson, isAdmin = false) => {
    if (isAdmin) {
        return {
            portfolio: true,
            budget: true,
            analysis: true,
            strategy: true,
            dashboard: true,
            order: [...DEFAULT_MODULE_ORDER],
            defaultStart: 'dashboard',
        };
    }
    if (!rawJson) return { ...DEFAULT_USER_ENABLED_MODULES, order: [...DEFAULT_MODULE_ORDER] };
    try {
        const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
        const enabledObj = parsed?.enabled && typeof parsed.enabled === 'object' ? parsed.enabled : parsed;
        const orderArr = Array.isArray(parsed?.order) && parsed.order.length > 0
            ? parsed.order.filter(k => DEFAULT_MODULE_ORDER.includes(k))
            : [...DEFAULT_MODULE_ORDER];
        DEFAULT_MODULE_ORDER.forEach(k => { if (!orderArr.includes(k)) orderArr.push(k); });
        return {
            portfolio: enabledObj?.portfolio !== false,
            budget: Boolean(enabledObj?.budget),
            analysis: Boolean(enabledObj?.analysis),
            strategy: Boolean(enabledObj?.strategy),
            dashboard: Boolean(enabledObj?.dashboard),
            order: orderArr,
            defaultStart: DEFAULT_MODULE_ORDER.includes(parsed?.defaultStart) ? parsed.defaultStart : 'portfolio',
        };
    } catch {
        return { ...DEFAULT_USER_ENABLED_MODULES, order: [...DEFAULT_MODULE_ORDER] };
    }
};

const resolvePermissionsForUserRow = async (userRow, rolesByKey = null) => {
    const uid = Number(userRow.id || userRow.userID);
    if (uid === 1 || userRow.role === 'admin') {
        return {
            role: 'admin',
            role_name: '👑 Beheerder (Volledige Toegang)',
            strategy_mode: 'full_access',
            permissions: { ...ALL_TRUE_PERMISSIONS }
        };
    }

    let map = rolesByKey;
    if (!map) {
        const fetched = await fetchRolesMapFromDb();
        map = fetched.byKey;
    }

    let rawRole = userRow.role || 'starter';
    if (rawRole === 'user') {
        rawRole = userRow.strategy_mode === 'arne_advies' ? 'pro' : 'starter';
    }

    const roleObj = map.get(rawRole) || map.get('starter') || SYSTEM_DEFAULT_ROLES[0];
    const defaultForRole = DEFAULT_PERMISSIONS_BY_MODE[roleObj.role_key] || ALL_FALSE_PERMISSIONS;
    const appCatalog = await getAppCatalog();
    const rawMerged = {
        ...ALL_FALSE_PERMISSIONS,
        ...defaultForRole,
        ...(roleObj.permissions || {})
    };
    // Maskeer op Niveau 1 (appCatalog): alles wat de admin als "enkel admin" heeft aangeduid staat voor niet-admins altijd uit
    const perms = {};
    Object.keys(rawMerged).forEach((k) => {
        perms[k] = Boolean(rawMerged[k]) && appCatalog[k] !== false;
    });
    const derivedMode = (perms.canUseStockStrategy || perms.canUseEtfStrategy || perms.canViewDashboard) ? 'arne_advies' : 'portfolio_only';

    return {
        role: roleObj.role_key,
        role_name: roleObj.role_name,
        strategy_mode: derivedMode,
        permissions: perms
    };
};

// Configureer de nodemailer transporter
const transporter = nodemailer.createTransport({
    host: "smtp-mail.outlook.com",
    port: 587,
    secure: false,
    auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS
    },
    family: 4,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000
});

const loginStep1 = async (req, res) => {
  const { username, password, rememberMe } = req.body;

  try {
    const request = new sql.Request();
    request.input('username', sql.NVarChar, username);
    const result = await request.query('SELECT * FROM PF_Users WHERE username = @username');

    if (result.recordset.length === 0) {
      return res.status(401).json({ message: 'Gebruiker niet gevonden of onjuist wachtwoord' });
    }

    const user = result.recordset[0];
    if (Number(user.id) !== 1 && user.is_active === false) {
      return res.status(403).json({ message: 'Dit account is gedeactiveerd door de beheerder.' });
    }

    const wachtwoordMatch = await bcrypt.compare(password, user.password);

    if (!wachtwoordMatch) {
      return res.status(401).json({ message: 'Gebruiker niet gevonden of onjuist wachtwoord' });
    }

    const resolved = await resolvePermissionsForUserRow(user);
    if (resolved.role !== 'admin') {
      const loginEnabled = await isPublicLoginEnabled();
      if (!loginEnabled) {
        return res.status(403).json({
          message: PUBLIC_LOGIN_DISABLED_MESSAGE,
          code: 'PUBLIC_LOGIN_DISABLED'
        });
      }
    }

    // Controleer of 2FA (Authenticator App / TOTP) ingeschakeld is voor deze gebruiker
    if (Boolean(user.totp_enabled) && user.totp_secret) {
      const temp2faToken = jwt.sign(
        { purpose: '2fa_verify', userId: user.id, rememberMe: Boolean(rememberMe) },
        process.env.JWT_SECRET,
        { expiresIn: '5m' }
      );
      return res.json({
        requires2FA: true,
        temp2faToken,
        username: user.username,
        message: 'Vul de 6-cijferige code uit je Authenticator-app in.'
      });
    }

    // Direct veilig inloggen met wachtwoord (tenzij ENABLE_EMAIL_OTP=true expliciet is ingeschakeld)
    const requireEmailOtp = String(process.env.ENABLE_EMAIL_OTP || '').toLowerCase() === 'true';
    if (!requireEmailOtp) {
      const userID = user.id;
      const role = resolved.role;
      const strategyMode = resolved.strategy_mode;
      const permissions = resolved.permissions;

      const expiresIn = rememberMe ? '30d' : '12h';
      const token = jwt.sign(
        { username: user.username, userID, actualUserId: user.id, role, strategy_mode: strategyMode },
        process.env.JWT_SECRET,
        { expiresIn }
      );

      const updateReq = new sql.Request();
      updateReq.input('id', sql.Int, user.id);
      await updateReq.query('UPDATE PF_Users SET last_login = GETDATE() WHERE id = @id');

      return res.json({
        token,
        username: user.username,
        userID,
        role,
        role_name: resolved.role_name,
        strategy_mode: strategyMode,
        permissions,
        must_change_password: Boolean(user.must_change_password),
        default_currency: user.default_currency || 'EUR',
        expiresIn
      });
    }

    // Optionele 2FA e-mail OTP flow (enkel wanneer ENABLE_EMAIL_OTP=true)
    const isDemo = user.role === 'demo' || username.toLowerCase() === 'demo';
    const otp = isDemo ? '000000' : crypto.randomInt(100000, 999999).toString();
    
    otpStore.set(username, {
        otp: otp,
        expiresAt: Date.now() + 10 * 60 * 1000,
        user: user 
    });

    // Sla de mail server over voor demo accounts
    if (isDemo) {
        return res.json({ message: 'Demo account herkend. Gebruik verificatiecode: 000000' });
    }

    const userEmail = user.email || user.Email; 

    if (!userEmail) {
        return res.status(400).json({ message: 'Geen emailadres gevonden voor deze gebruiker in de database.' });
    }

    const mailOptions = {
        from: process.env.MAIL_USER,
        to: userEmail,
        subject: 'Je PortfolioVR Login Code',
        text: `Je verificatiecode is: ${otp}. Deze code is 10 minuten geldig.`,
        html: `<div style="font-family: Arial, sans-serif; text-align: center; padding: 20px;">
                  <h2>PortfolioVR Beveiliging</h2>
                  <p>Je hebt verzocht om in te loggen. Gebruik de onderstaande verificatiecode:</p>
                  <h1 style="background: #f4f4f4; padding: 10px; letter-spacing: 5px; color: #2563eb;">${otp}</h1>
                  <p style="color: #666; font-size: 12px;">Deze code is 10 minuten geldig. Deel deze met niemand.</p>
               </div>`
    };

    console.log(`\n=========================================`);
    console.log(`🔑 JOUW LOGIN CODE VOOR ${username}: ${otp}`);
    console.log(`=========================================\n`);

    try {
        await transporter.sendMail(mailOptions);
        res.json({ message: 'Verificatiecode is verstuurd naar je e-mailadres.' });
    } catch (mailError) {
        console.error('Email verzenden mislukt:', mailError);
        res.status(200).json({ message: 'Mail mislukt door netwerk, maar gebruik de code uit de terminal!' });
    }
  } catch (error) {
    console.error('Fout bij inloggen stap 1:', error);
    res.status(500).json({ message: 'Serverfout bij het inloggen.' });
  }
};

const loginStep2 = async (req, res) => {
    const { username, otp, rememberMe } = req.body;

    try {
        const storedOtpData = otpStore.get(username);

        if (!storedOtpData) {
            return res.status(400).json({ message: 'Geen verificatiecode aangevraagd of de code is verlopen.' });
        }

        if (Date.now() > storedOtpData.expiresAt) {
            otpStore.delete(username);
            return res.status(400).json({ message: 'Verificatiecode is verlopen. Log opnieuw in.' });
        }

        if (storedOtpData.otp !== otp) {
            return res.status(401).json({ message: 'Onjuiste verificatiecode.' });
        }

        const user = storedOtpData.user;
        const resolved = await resolvePermissionsForUserRow(user);
        if (resolved.role !== 'admin') {
            const loginEnabled = await isPublicLoginEnabled();
            if (!loginEnabled) {
                otpStore.delete(username);
                return res.status(403).json({
                    message: PUBLIC_LOGIN_DISABLED_MESSAGE,
                    code: 'PUBLIC_LOGIN_DISABLED'
                });
            }
        }
        const userID = user.id;
        const role = resolved.role;
        const strategyMode = resolved.strategy_mode;
        const permissions = resolved.permissions;

        const expiresIn = rememberMe ? '30d' : '1h';

        const token = jwt.sign(
            { username, userID, actualUserId: user.id, role, strategy_mode: strategyMode },
            process.env.JWT_SECRET,
            { expiresIn }
        );

        otpStore.delete(username);

        const updateReq = new sql.Request();
        updateReq.input('id', sql.Int, user.id);
        await updateReq.query('UPDATE PF_Users SET last_login = GETDATE() WHERE id = @id');

        res.json({
            token,
            username,
            userID,
            role,
            role_name: resolved.role_name,
            strategy_mode: strategyMode,
            permissions,
            must_change_password: Boolean(user.must_change_password),
            default_currency: user.default_currency || 'EUR',
            expiresIn
        });
    } catch (error) {
        console.error('Fout bij inloggen stap 2:', error);
        res.status(500).json({ message: 'Serverfout bij het verifiëren.' });
    }
};

// Haal actuele sessie, rol en toegangsrechten op voor de ingelogde gebruiker
const getMe = async (req, res) => {
    try {
        await ensureRolesTableAndColumns();
        const lookupId = Number(req.user?.actualUserId || req.user?.userID || 1);
        const request = new sql.Request();
        request.input('id', sql.Int, lookupId);
        const result = await request.query('SELECT * FROM PF_Users WHERE id = @id');

        if (result.recordset.length === 0) {
            return res.status(404).json({ message: 'Gebruiker niet gevonden.' });
        }

        const user = result.recordset[0];
        if (Number(user.id) !== 1 && user.is_active === false) {
            return res.status(403).json({ message: 'Dit account is gedeactiveerd.' });
        }

        const resolved = await resolvePermissionsForUserRow(user);
        if (resolved.role !== 'admin') {
            const loginEnabled = await isPublicLoginEnabled();
            if (!loginEnabled) {
                return res.status(403).json({
                    message: PUBLIC_LOGIN_DISABLED_MESSAGE,
                    code: 'PUBLIC_LOGIN_DISABLED'
                });
            }
        }
        const role = resolved.role;
        const strategyMode = resolved.strategy_mode;
        const permissions = resolved.permissions;
        const effectiveUserId = user.id;

        const appCatalog = await getAppCatalog();
        const { roles: allRoles } = await fetchRolesMapFromDb();
        const proFeatures = computeActiveProFeatures(allRoles, appCatalog);
        res.json({
            userID: effectiveUserId,
            actualUserId: user.id,
            username: user.username,
            email: user.email,
            role,
            role_name: resolved.role_name,
            strategy_mode: strategyMode,
            permissions,
            app_catalog: appCatalog,
            pro_features: proFeatures,
            enabled_modules: parseEnabledModules(user.enabled_modules_json, role === 'admin'),
            onboarding_completed: role === 'admin' ? true : Boolean(user.onboarding_completed),
            must_change_password: Boolean(user.must_change_password),
            totp_enabled: Boolean(user.totp_enabled),
            default_currency: user.default_currency || 'EUR'
        });
    } catch (error) {
        console.error('Fout bij ophalen actuele gebruiker:', error);
        res.status(500).json({ message: 'Serverfout bij ophalen gebruikerssessie.' });
    }
};

// Alleen toegankelijk voor Admin (User 1): nodig een gebruiker uit / maak een account aan op basis van een gekozen Rol
const register = async (req, res) => {
  const {
    username,
    email,
    password,
    role = 'starter',
    sendInviteEmail = true
  } = req.body;

  if (!username || !email) {
    return res.status(400).json({ message: 'Vul een gebruikersnaam en e-mailadres in om iemand uit te nodigen.' });
  }

  // Als er geen wachtwoord is opgegeven, genereer automatisch een sterk tijdelijk wachtwoord
  const plainPassword = (password && String(password).trim().length >= 6)
    ? String(password).trim()
    : `Welkom-${crypto.randomInt(1000, 9999)}!`;

  try {
    await ensureRolesTableAndColumns();
    const { byKey } = await fetchRolesMapFromDb();

    const request = new sql.Request();
    request.input('username', sql.NVarChar, username.trim());
    request.input('email', sql.NVarChar, email.trim());
    const existingUser = await request.query('SELECT id FROM PF_Users WHERE username = @username OR LOWER(email) = LOWER(@email)');

    if (existingUser.recordset.length > 0) {
      return res.status(409).json({ message: 'Deze gebruikersnaam of dit e-mailadres is al in gebruik.' });
    }

    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(plainPassword, saltRounds);

    const chosenRoleObj = byKey.get(role) || byKey.get('starter') || SYSTEM_DEFAULT_ROLES[0];
    const safeRole = chosenRoleObj.role_key;
    const resolvedPermissions = chosenRoleObj.permissions;
    const safeMode = safeRole === 'admin'
      ? 'full_access'
      : ((resolvedPermissions.canUseStockStrategy || resolvedPermissions.canUseEtfStrategy || resolvedPermissions.canViewDashboard) ? 'arne_advies' : 'portfolio_only');

    const insertRequest = new sql.Request();
    insertRequest.input('username', sql.NVarChar, username.trim());
    insertRequest.input('email', sql.NVarChar, email.trim());
    insertRequest.input('password', sql.NVarChar, hashedPassword);
    insertRequest.input('role', sql.NVarChar, safeRole);
    insertRequest.input('strategy_mode', sql.NVarChar, safeMode);
    insertRequest.input('permissions', sql.NVarChar(sql.MAX), JSON.stringify(resolvedPermissions));

    const insertRes = await insertRequest.query(`
      INSERT INTO PF_Users (username, email, password, role, strategy_mode, permissions, is_active, must_change_password, default_currency, created_at)
      OUTPUT INSERTED.id
      VALUES (@username, @email, @password, @role, @strategy_mode, @permissions, 1, 1, 'EUR', GETDATE())
    `);

    const newUserId = insertRes.recordset[0]?.id;

    // Nieuwe gebruikers starten met een volledig lege rekeningenlijst zodat ze zelf hun eigen rekeningen
    // kunnen aanmaken via de Budget Onboarding-Wizard (zonder ongevraagde standaardrekeningen van het systeem).

    // Probeer optioneel een uitnodigingsmail te sturen
    let emailSent = false;
    if (sendInviteEmail && process.env.MAIL_USER && process.env.MAIL_PASS) {
      try {
        await transporter.sendMail({
          from: process.env.MAIL_USER,
          to: email.trim(),
          subject: 'Uitnodiging voor PortfolioVR',
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px;">
              <h2 style="color: #1e293b; margin-top: 0;">Je bent uitgenodigd voor PortfolioVR</h2>
              <p style="color: #475569; line-height: 1.5;">
                De beheerder heeft een persoonlijk account voor je klaargezet op <strong>PortfolioVR</strong>.
              </p>
              <div style="background: #f8fafc; padding: 16px; border-radius: 8px; margin: 16px 0; border: 1px solid #e2e8f0;">
                <p style="margin: 4px 0;"><strong>Gebruikersnaam:</strong> ${username.trim()}</p>
                <p style="margin: 4px 0;"><strong>Tijdelijk wachtwoord:</strong> <code style="background: #fff; padding: 2px 6px; border-radius: 4px;">${plainPassword}</code></p>
                <p style="margin: 4px 0;"><strong>Gekoppeld e-mailadres:</strong> ${email.trim()}</p>
              </div>
              <p style="color: #64748b; font-size: 13px;">
                Je kunt inloggen met bovenstaande gegevens (of direct via Google/Microsoft als je inlogt met ${email.trim()}). Pas na het inloggen gerust je wachtwoord aan via <em>Mijn Profiel</em>.
              </p>
            </div>
          `
        });
        emailSent = true;
      } catch (mailErr) {
        console.warn('Uitnodigingsmail kon niet automatisch worden verzonden:', mailErr.message);
      }
    }

    res.status(201).json({
      message: emailSent
        ? `Uitnodiging en account voor "${username}" aangemaakt (e-mail verstuurd)!`
        : `Account voor "${username}" aangemaakt! Kopieer hieronder de uitnodiging om door te sturen.`,
      userId: newUserId,
      inviteSummary: {
        username: username.trim(),
        email: email.trim(),
        temporaryPassword: plainPassword,
        role: safeRole,
        role_name: chosenRoleObj.role_name,
        strategy_mode: safeMode,
        emailSent
      }
    });
  } catch (error) {
    console.error('Fout bij registratie:', error);
    res.status(500).json({ message: 'Serverfout bij het uitnodigen/aanmaken.' });
  }
};

const getProfile = async (req, res) => {
    const requestedId = Number(req.params.id);
    const callerId = Number(req.user?.actualUserId || req.user?.userID);
    const id = isAdminUser(req) ? (requestedId || callerId) : callerId;

    try {
        await ensureRolesTableAndColumns();
        const request = new sql.Request();
        request.input('id', sql.Int, id);
        const result = await request.query(`
            SELECT id, username, email, role,
                   ISNULL(strategy_mode, 'portfolio_only') as strategy_mode,
                   permissions,
                   ISNULL(must_change_password, 0) as must_change_password,
                   ISNULL(default_currency, 'EUR') as default_currency,
                   ISNULL(manual_exchange_rate, 1.0) as manual_exchange_rate,
                   ISNULL(preferred_login_method, 'password') as preferred_login_method,
                   ISNULL(allow_fractional_shares, 1) as allow_fractional_shares,
                   ISNULL(min_order_amount, 100.0) as min_order_amount,
                   ISNULL(min_order_skip_threshold, 50.0) as min_order_skip_threshold,
                   ISNULL(transaction_fee, 1.0) as transaction_fee,
                   ISNULL(tax_rate_pct, 0.35) as tax_rate_pct,
                   ISNULL(totp_enabled, 0) as totp_enabled
            FROM PF_Users WHERE id = @id
        `);
        
        if (result.recordset.length === 0) return res.status(404).json({ message: 'Gebruiker niet gevonden.' });
        
        const user = result.recordset[0];
        const resolved = await resolvePermissionsForUserRow(user);
        
        const identRequest = new sql.Request();
        identRequest.input('userId', sql.Int, id);
        const identRes = await identRequest.query('SELECT provider_name FROM PF_User_Identities WHERE user_id = @userId');
        
        const linkedProviders = identRes.recordset.map(row => row.provider_name);
        
        res.json({
            ...user,
            role: resolved.role,
            role_name: resolved.role_name,
            strategy_mode: resolved.strategy_mode,
            permissions: resolved.permissions,
            must_change_password: Boolean(user.must_change_password),
            totp_enabled: Boolean(user.totp_enabled),
            linkedProviders
        });
    } catch (error) {
        console.error('Fout bij ophalen profiel:', error);
        res.status(500).json({ message: 'Fout bij het ophalen van het profiel.' });
    }
};

const updateProfile = async (req, res) => {
    const requestedId = Number(req.params.id);
    const callerId = Number(req.user?.actualUserId || req.user?.userID);
    if (!isAdminUser(req) && requestedId !== callerId) {
        return res.status(403).json({ message: 'Je kunt alleen je eigen profiel wijzigen.' });
    }
    const id = isAdminUser(req) ? requestedId : callerId;
    const { 
        username, 
        email,
        default_currency, 
        manual_exchange_rate,
        allow_fractional_shares,
        min_order_amount,
        min_order_skip_threshold,
        transaction_fee,
        tax_rate_pct
    } = req.body;
    
    try {
        const request = new sql.Request();
        request.input('id', sql.Int, id);
        request.input('username', sql.NVarChar, username);
        request.input('email', sql.NVarChar, email || null);
        request.input('default_currency', sql.NVarChar, default_currency);
        request.input('manual_exchange_rate', sql.Decimal(18, 4), manual_exchange_rate);
        request.input('allow_fractional_shares', sql.Bit, allow_fractional_shares !== undefined ? (allow_fractional_shares ? 1 : 0) : 1);
        request.input('min_order_amount', sql.Decimal(18, 2), min_order_amount !== undefined ? Number(min_order_amount) : 100.0);
        request.input('min_order_skip_threshold', sql.Decimal(18, 2), min_order_skip_threshold !== undefined ? Number(min_order_skip_threshold) : 50.0);
        request.input('transaction_fee', sql.Decimal(10, 2), transaction_fee !== undefined ? Number(transaction_fee) : 1.0);
        request.input('tax_rate_pct', sql.Decimal(5, 2), tax_rate_pct !== undefined ? Number(tax_rate_pct) : 0.35);
        
        const checkUser = await request.query('SELECT id FROM PF_Users WHERE username = @username AND id != @id');
        if (checkUser.recordset.length > 0) return res.status(409).json({ message: 'Deze gebruikersnaam is al in gebruik.' });

        await request.query(`
            UPDATE PF_Users 
            SET username = @username, 
                email = ISNULL(@email, email),
                default_currency = @default_currency, 
                manual_exchange_rate = @manual_exchange_rate,
                allow_fractional_shares = @allow_fractional_shares,
                min_order_amount = @min_order_amount,
                min_order_skip_threshold = @min_order_skip_threshold,
                transaction_fee = @transaction_fee,
                tax_rate_pct = @tax_rate_pct
            WHERE id = @id
        `);
        res.json({ message: 'Profiel succesvol bijgewerkt.' });
    } catch (error) {
        console.error('Fout bij updaten profiel:', error);
        res.status(500).json({ message: 'Fout bij het updaten van het profiel.' });
    }
};

const updatePassword = async (req, res) => {
    const requestedId = Number(req.params.id);
    const callerId = Number(req.user?.actualUserId || req.user?.userID);
    if (!isAdminUser(req) && requestedId !== callerId) {
        return res.status(403).json({ message: 'Je kunt alleen je eigen wachtwoord wijzigen.' });
    }
    const id = isAdminUser(req) ? requestedId : callerId;
    const { currentPassword, newPassword } = req.body;

    if (!newPassword || String(newPassword).trim().length < 6) {
        return res.status(400).json({ message: 'Nieuw wachtwoord moet minimaal 6 tekens bevatten.' });
    }

    try {
        await ensureRolesTableAndColumns();
        const request = new sql.Request();
        request.input('id', sql.Int, id);
        const userRes = await request.query('SELECT password FROM PF_Users WHERE id = @id');
        if (userRes.recordset.length === 0) return res.status(404).json({ message: 'Gebruiker niet gevonden.' });

        const match = await bcrypt.compare(currentPassword, userRes.recordset[0].password);
        if (!match) return res.status(401).json({ message: 'Huidig wachtwoord is onjuist.' });

        const hashed = await bcrypt.hash(String(newPassword).trim(), 10);
        const updateReq = new sql.Request();
        updateReq.input('id', sql.Int, id);
        updateReq.input('password', sql.NVarChar, hashed);
        await updateReq.query('UPDATE PF_Users SET password = @password, must_change_password = 0 WHERE id = @id');
        
        res.json({ message: 'Wachtwoord succesvol gewijzigd.', must_change_password: false });
    } catch (error) {
        console.error('Fout bij updaten wachtwoord:', error);
        res.status(500).json({ message: 'Fout bij het updaten van het wachtwoord.' });
    }
};

const getAllUsers = async (req, res) => {
    try {
        await ensureRolesTableAndColumns();
        const { byKey } = await fetchRolesMapFromDb();
        const request = new sql.Request();
        const result = await request.query(`
            SELECT u.*,
                   (SELECT COUNT(*) FROM PF_transactions t WHERE t.user_id = u.id) AS tx_count
            FROM PF_Users u
            ORDER BY u.id ASC
        `);
        
        const mappedUsers = [];
        for (const u of result.recordset) {
            const uid = u.id || u.Id || u.ID;
            const resolved = await resolvePermissionsForUserRow(u, byKey);

            mappedUsers.push({
                id: uid,
                username: u.username || u.Username || u.USERNAME,
                email: u.email || u.Email || u.EMAIL,
                role: resolved.role,
                role_name: resolved.role_name,
                strategy_mode: resolved.strategy_mode,
                permissions: resolved.permissions,
                must_change_password: Boolean(u.must_change_password),
                is_active: Number(uid) === 1 ? true : (u.is_active !== false && u.is_active !== 0),
                tx_count: u.tx_count || 0,
                last_login: u.last_login || u.Last_Login || null,
                created_at: u.created_at || null
            });
        }
        
        res.json(mappedUsers);
    } catch (error) {
        console.error('Fout bij ophalen gebruikers:', error);
        res.status(500).json({ message: 'Serverfout bij ophalen gebruikers.' });
    }
};

const updateUserRole = async (req, res) => {
    const id = Number(req.params.id);
    const { role } = req.body;

    if (id === 1 && role !== 'admin') {
        return res.status(400).json({ message: 'De hoofdbeheerder blijft altijd Admin.' });
    }

    try {
        await ensureRolesTableAndColumns();
        const { byKey } = await fetchRolesMapFromDb();
        const chosenRole = byKey.get(role) || byKey.get('starter') || SYSTEM_DEFAULT_ROLES[0];
        const perms = chosenRole.permissions;
        const derivedMode = chosenRole.role_key === 'admin'
            ? 'full_access'
            : ((perms.canUseStockStrategy || perms.canUseEtfStrategy || perms.canViewDashboard) ? 'arne_advies' : 'portfolio_only');

        const request = new sql.Request();
        request.input('id', sql.Int, id);
        request.input('role', sql.NVarChar, chosenRole.role_key);
        request.input('mode', sql.NVarChar, derivedMode);
        request.input('perms', sql.NVarChar(sql.MAX), JSON.stringify(perms));
        await request.query('UPDATE PF_Users SET role = @role, strategy_mode = @mode, permissions = @perms WHERE id = @id');
        
        res.json({ message: `Gebruikersrol bijgewerkt naar "${chosenRole.role_name}".` });
    } catch (error) {
        console.error('Fout bij updaten rol:', error);
        res.status(500).json({ message: 'Serverfout bij updaten rol.' });
    }
};

// Toegangsbeheer voor User 1 (Admin): pas rol, actief-status, e-mail of wachtwoord van een gebruiker aan (rechten komen algemeen uit de rol!)
const updateUserAccess = async (req, res) => {
    const id = Number(req.params.id);
    const { role, is_active, newPassword, email } = req.body;

    if (id === 1) {
        return res.status(400).json({ message: 'De hoofdbeheerder heeft altijd volledige toegang.' });
    }

    try {
        await ensureRolesTableAndColumns();
        const { byKey } = await fetchRolesMapFromDb();

        const curReq = new sql.Request();
        curReq.input('id', sql.Int, id);
        const curRes = await curReq.query('SELECT * FROM PF_Users WHERE id = @id');
        if (curRes.recordset.length === 0) {
            return res.status(404).json({ message: 'Gebruiker niet gevonden.' });
        }
        const current = curRes.recordset[0];

        const nextRoleKey = role || current.role || 'starter';
        const chosenRole = byKey.get(nextRoleKey) || byKey.get('starter') || SYSTEM_DEFAULT_ROLES[0];
        const resolvedPermissions = chosenRole.permissions;
        const nextMode = chosenRole.role_key === 'admin'
            ? 'full_access'
            : ((resolvedPermissions.canUseStockStrategy || resolvedPermissions.canUseEtfStrategy || resolvedPermissions.canViewDashboard) ? 'arne_advies' : 'portfolio_only');
        const nextActive = typeof is_active === 'boolean' ? is_active : (current.is_active !== false);

        const updateReq = new sql.Request();
        updateReq.input('id', sql.Int, id);
        updateReq.input('role', sql.NVarChar, chosenRole.role_key);
        updateReq.input('strategy_mode', sql.NVarChar, nextMode);
        updateReq.input('permissions', sql.NVarChar(sql.MAX), JSON.stringify(resolvedPermissions));
        updateReq.input('is_active', sql.Bit, nextActive ? 1 : 0);
        updateReq.input('email', sql.NVarChar, email !== undefined ? email : current.email);

        let query = `
            UPDATE PF_Users
            SET role = @role,
                strategy_mode = @strategy_mode,
                permissions = @permissions,
                is_active = @is_active,
                email = @email
        `;

        if (newPassword && String(newPassword).trim().length >= 6) {
            const hashed = await bcrypt.hash(String(newPassword).trim(), 10);
            updateReq.input('password', sql.NVarChar, hashed);
            query += `, password = @password, must_change_password = 1`;
        }

        query += ` WHERE id = @id`;
        await updateReq.query(query);

        res.json({
            message: 'Gebruikersrol en instellingen succesvol opgeslagen.',
            user: {
                id,
                role: chosenRole.role_key,
                role_name: chosenRole.role_name,
                strategy_mode: nextMode,
                permissions: resolvedPermissions,
                is_active: nextActive
            }
        });
    } catch (error) {
        console.error('Fout bij bijwerken toegangsrechten:', error);
        res.status(500).json({ message: 'Serverfout bij bijwerken toegangsrechten.' });
    }
};

// --- ROLLEN BEHEER ENDPOINTS (algemene rechten per rol) ---
const getRoles = async (req, res) => {
    try {
        const { roles } = await fetchRolesMapFromDb();
        // Tel ook hoeveel gebruikers elke rol hebben
        const countRes = await new sql.Request().query(`
            SELECT role, COUNT(*) as user_count FROM PF_Users GROUP BY role
        `);
        const countMap = {};
        (countRes.recordset || []).forEach(r => {
            countMap[r.role] = Number(r.user_count || 0);
        });
        const enriched = roles.map(r => ({
            ...r,
            user_count: countMap[r.role_key] || 0
        }));
        res.json(enriched);
    } catch (error) {
        console.error('Fout bij ophalen rollen:', error);
        res.status(500).json({ message: 'Serverfout bij ophalen rollen.' });
    }
};

const createRole = async (req, res) => {
    const { role_name, description = '', permissions = {} } = req.body;
    if (!role_name || !String(role_name).trim()) {
        return res.status(400).json({ message: 'Geef een naam op voor de nieuwe rol.' });
    }

    const cleanName = String(role_name).trim();
    const rawKey = req.body.role_key
        ? String(req.body.role_key).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_')
        : cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const roleKey = rawKey || `rol_${Date.now()}`;

    try {
        await ensureRolesTableAndColumns();
        const checkReq = new sql.Request();
        checkReq.input('key', sql.NVarChar, roleKey);
        const existing = await checkReq.query('SELECT role_id FROM PF_Roles WHERE role_key = @key');
        if (existing.recordset.length > 0) {
            return res.status(409).json({ message: 'Er bestaat al een rol met deze sleutel/naam.' });
        }

        const safePerms = {
            ...ALL_FALSE_PERMISSIONS,
            ...(permissions || {})
        };

        const insReq = new sql.Request();
        insReq.input('key', sql.NVarChar, roleKey);
        insReq.input('name', sql.NVarChar, cleanName);
        insReq.input('desc', sql.NVarChar, String(description || '').trim());
        insReq.input('perms', sql.NVarChar(sql.MAX), JSON.stringify(safePerms));

        await insReq.query(`
            INSERT INTO PF_Roles (role_key, role_name, description, permissions_json, is_system)
            VALUES (@key, @name, @desc, @perms, 0)
        `);

        const { roles } = await fetchRolesMapFromDb();
        res.status(201).json({
            message: `Nieuwe rol "${cleanName}" succesvol aangemaakt!`,
            roles
        });
    } catch (error) {
        console.error('Fout bij aanmaken rol:', error);
        res.status(500).json({ message: 'Serverfout bij aanmaken rol.' });
    }
};

const updateRole = async (req, res) => {
    const { roleKey } = req.params;
    const { role_name, description, permissions, is_active } = req.body;

    if (roleKey === 'admin') {
        return res.status(400).json({ message: 'De Beheerder (admin) rol heeft altijd volledige toegang en kan niet worden beperkt.' });
    }

    try {
        await ensureRolesTableAndColumns();
        const checkReq = new sql.Request();
        checkReq.input('key', sql.NVarChar, roleKey);
        const curRes = await checkReq.query('SELECT * FROM PF_Roles WHERE role_key = @key');
        if (curRes.recordset.length === 0) {
            return res.status(404).json({ message: 'Rol niet gevonden.' });
        }
        const cur = curRes.recordset[0];
        let curPerms = {};
        try { curPerms = JSON.parse(cur.permissions_json); } catch (e) {}

        const nextPerms = {
            ...ALL_FALSE_PERMISSIONS,
            ...curPerms,
            ...(permissions || {})
        };
        const nextName = role_name ? String(role_name).trim() : cur.role_name;
        const nextDesc = description !== undefined ? String(description).trim() : cur.description;
        const nextIsActive = roleKey === 'free'
            ? true
            : (typeof is_active === 'boolean' ? is_active : (cur.is_active !== false && cur.is_active !== 0));

        const updReq = new sql.Request();
        updReq.input('key', sql.NVarChar, roleKey);
        updReq.input('name', sql.NVarChar, nextName);
        updReq.input('desc', sql.NVarChar, nextDesc);
        updReq.input('perms', sql.NVarChar(sql.MAX), JSON.stringify(nextPerms));
        updReq.input('isActive', sql.Bit, nextIsActive ? 1 : 0);

        await updReq.query(`
            UPDATE PF_Roles
            SET role_name = @name,
                description = @desc,
                permissions_json = @perms,
                is_active = @isActive,
                updated_at = GETDATE()
            WHERE role_key = @key
        `);

        // Werk direct alle gebruikers met deze rol bij zodat iedereen met deze rol exact dezelfde rechten heeft
        const derivedMode = (nextPerms.canUseStockStrategy || nextPerms.canUseEtfStrategy || nextPerms.canViewDashboard) ? 'arne_advies' : 'portfolio_only';
        const syncUsersReq = new sql.Request();
        syncUsersReq.input('role', sql.NVarChar, roleKey);
        syncUsersReq.input('mode', sql.NVarChar, derivedMode);
        syncUsersReq.input('perms', sql.NVarChar(sql.MAX), JSON.stringify(nextPerms));
        await syncUsersReq.query(`
            UPDATE PF_Users
            SET strategy_mode = @mode,
                permissions = @perms
            WHERE role = @role AND id != 1
        `);

        const { roles } = await fetchRolesMapFromDb();
        const appCatalog = await getAppCatalog();
        const proFeatures = computeActiveProFeatures(roles, appCatalog);
        res.json({
            message: `Rechten voor rol "${nextName}" opgeslagen en toegepast op alle gekoppelde gebruikers!`,
            roles,
            pro_features: proFeatures
        });
    } catch (error) {
        console.error('Fout bij bijwerken rol:', error);
        res.status(500).json({ message: 'Serverfout bij bijwerken rol.' });
    }
};

const deleteRole = async (req, res) => {
    const { roleKey } = req.params;
    if (['admin', 'free', 'premium'].includes(roleKey)) {
        return res.status(400).json({ message: 'Standaard systeemrollen kunnen niet worden verwijderd (je kunt wel hun rechten aanpassen).' });
    }

    try {
        await ensureRolesTableAndColumns();
        // Zet eventuele gebruikers met deze rol veilig terug naar 'starter'
        const { byKey } = await fetchRolesMapFromDb();
        const starterRole = byKey.get('starter') || SYSTEM_DEFAULT_ROLES[0];

        const reassignReq = new sql.Request();
        reassignReq.input('oldRole', sql.NVarChar, roleKey);
        reassignReq.input('perms', sql.NVarChar(sql.MAX), JSON.stringify(starterRole.permissions));
        await reassignReq.query(`
            UPDATE PF_Users
            SET role = 'starter',
                strategy_mode = 'portfolio_only',
                permissions = @perms
            WHERE role = @oldRole AND id != 1
        `);

        const delReq = new sql.Request();
        delReq.input('key', sql.NVarChar, roleKey);
        await delReq.query('DELETE FROM PF_Roles WHERE role_key = @key AND is_system = 0');

        const { roles } = await fetchRolesMapFromDb();
        res.json({
            message: 'Rol verwijderd (gekoppelde gebruikers zijn overgezet naar Nieuwe Belegger).',
            roles
        });
    } catch (error) {
        console.error('Fout bij verwijderen rol:', error);
        res.status(500).json({ message: 'Serverfout bij verwijderen rol.' });
    }
};

const deleteUser = async (req, res) => {
    const id = Number(req.params.id);
    if (id === 1) {
        return res.status(400).json({ message: 'De hoofdbeheerder kan niet worden verwijderd.' });
    }

    try {
        const request = new sql.Request();
        request.input('id', sql.Int, id);
        await request.query(`
            DELETE FROM PF_User_Identities WHERE user_id = @id;
            DELETE FROM PF_User_Watchlist WHERE user_id = @id;
            DELETE FROM AvailableBalances WHERE user_id = @id;
            DELETE FROM PF_Notifications WHERE user_id = @id;
            DELETE FROM UserBrokerCredentials WHERE user_id = @id;
            DELETE FROM DailyPortfolioValue WHERE user_id = @id;
            DELETE FROM PF_transactions WHERE user_id = @id;
            DELETE FROM PF_Users WHERE id = @id;
        `);
        res.json({ message: 'Gebruiker en bijbehorende gegevens zijn verwijderd.' });
    } catch (error) {
        console.error('Fout bij verwijderen gebruiker:', error);
        res.status(500).json({ message: 'Serverfout bij verwijderen gebruiker.' });
    }
};

const logout = (req, res) => {
    res.json({ message: 'Succesvol uitgelogd' });
};

const verifyGoogleToken = async (idToken) => {
    try {
        const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${idToken}`);
        if (!response.ok) {
            throw new Error('Google token validatie mislukt');
        }
        const data = await response.json();
        if (process.env.GOOGLE_CLIENT_ID && data.aud !== process.env.GOOGLE_CLIENT_ID) {
            throw new Error('Google token client ID match mislukt');
        }
        return {
            providerId: data.sub,
            email: data.email
        };
    } catch (error) {
        console.error('Fout bij verifiëren Google token:', error);
        return null;
    }
};

const verifyMicrosoftToken = async (accessToken) => {
    try {
        const response = await fetch('https://graph.microsoft.com/v1.0/me', {
            headers: {
                'Authorization': `Bearer ${accessToken}`
            }
        });
        if (!response.ok) {
            throw new Error('Microsoft token validatie mislukt via Graph API');
        }
        const data = await response.json();
        return {
            providerId: data.id,
            email: data.mail || data.userPrincipalName
        };
    } catch (error) {
        console.error('Fout bij verifiëren Microsoft token:', error);
        return null;
    }
};

const loginProvider = async (req, res) => {
    const { provider, token } = req.body;
    
    if (!provider || !token) {
        return res.status(400).json({ message: 'Provider en token zijn verplicht.' });
    }
    
    let providerUserId = null;
    let providerEmail = null;
    
    if (provider === 'google') {
        const googleUser = await verifyGoogleToken(token);
        if (!googleUser) {
            return res.status(400).json({ message: 'Ongeldig Google-token.' });
        }
        providerUserId = googleUser.providerId;
        providerEmail = googleUser.email;
    } else if (provider === 'microsoft') {
        const msUser = await verifyMicrosoftToken(token);
        if (!msUser) {
            return res.status(400).json({ message: 'Ongeldig Microsoft-token.' });
        }
        providerUserId = msUser.providerId;
        providerEmail = msUser.email;
    } else {
        return res.status(400).json({ message: 'Ongeldige inlogprovider.' });
    }
    
    try {
        const checkReq = new sql.Request();
        checkReq.input('providerName', sql.NVarChar, provider);
        checkReq.input('providerKey', sql.NVarChar, providerUserId);
        const checkRes = await checkReq.query(
            'SELECT user_id FROM PF_User_Identities WHERE provider_name = @providerName AND provider_key = @providerKey'
        );
        
        let userID = checkRes.recordset[0]?.user_id || null;

        // Als nog niet gekoppeld in PF_User_Identities, kijk of er al een account met dit e-mailadres bestaat
        if (!userID && providerEmail) {
            const emailReq = new sql.Request();
            emailReq.input('email', sql.NVarChar, String(providerEmail).trim());
            const emailRes = await emailReq.query(
                'SELECT id FROM PF_Users WHERE LOWER(email) = LOWER(@email)'
            );
            if (emailRes.recordset.length > 0) {
                userID = emailRes.recordset[0].id;
                // Koppel direct automatisch aan dit uitgenodigde account
                const autoLinkReq = new sql.Request();
                autoLinkReq.input('userId', sql.Int, userID);
                autoLinkReq.input('providerName', sql.NVarChar, provider);
                autoLinkReq.input('providerKey', sql.NVarChar, providerUserId);
                await autoLinkReq.query(`
                    IF NOT EXISTS (SELECT 1 FROM PF_User_Identities WHERE user_id = @userId AND provider_name = @providerName)
                    INSERT INTO PF_User_Identities (user_id, provider_name, provider_key)
                    VALUES (@userId, @providerName, @providerKey)
                `);
            }
        }
        
        if (!userID) {
            return res.status(401).json({ 
                message: `Toegang geweigerd: dit ${provider === 'google' ? 'Google' : 'Microsoft'}-account (${providerEmail || 'onbekend'}) is niet uitgenodigd. Alleen gebruikers die door de beheerder zijn uitgenodigd hebben toegang.` 
            });
        }
        
        const userReq = new sql.Request();
        userReq.input('id', sql.Int, userID);
        const userRes = await userReq.query('SELECT * FROM PF_Users WHERE id = @id');
        
        if (userRes.recordset.length === 0) {
            return res.status(404).json({ message: 'Gekoppelde gebruiker bestaat niet meer.' });
        }
        
        const user = userRes.recordset[0];
        if (Number(user.id) !== 1 && user.is_active === false) {
            return res.status(403).json({ message: 'Dit account is gedeactiveerd door de beheerder.' });
        }

        const resolved = await resolvePermissionsForUserRow(user);
        if (resolved.role !== 'admin') {
            const loginEnabled = await isPublicLoginEnabled();
            if (!loginEnabled) {
                return res.status(403).json({
                    message: PUBLIC_LOGIN_DISABLED_MESSAGE,
                    code: 'PUBLIC_LOGIN_DISABLED'
                });
            }
        }
        const role = resolved.role;
        const strategyMode = resolved.strategy_mode;
        const permissions = resolved.permissions;
        const effectiveUserId = user.id;
        
        const updateReq = new sql.Request();
        updateReq.input('id', sql.Int, user.id);
        await updateReq.query('UPDATE PF_Users SET last_login = GETDATE() WHERE id = @id');
        
        const expiresIn = '30d';
        const jwtToken = jwt.sign(
            { username: user.username, userID: effectiveUserId, actualUserId: user.id, role, strategy_mode: strategyMode },
            process.env.JWT_SECRET,
            { expiresIn }
        );
        
        res.json({
            token: jwtToken,
            username: user.username,
            userID: effectiveUserId,
            role,
            role_name: resolved.role_name,
            strategy_mode: strategyMode,
            permissions,
            must_change_password: Boolean(user.must_change_password),
            default_currency: user.default_currency || 'EUR',
            expiresIn
        });
    } catch (error) {
        console.error('Fout bij provider login:', error);
        res.status(500).json({ message: 'Serverfout bij het inloggen via externe provider.' });
    }
};

const linkGoogle = async (req, res) => {
    const { token } = req.body;
    if (!token) {
        return res.status(400).json({ message: 'Token is verplicht.' });
    }
    
    const googleUser = await verifyGoogleToken(token);
    if (!googleUser) {
        return res.status(400).json({ message: 'Ongeldig Google-token.' });
    }
    
    try {
        const userID = req.user.actualUserId || req.user.userID;
        
        const checkReq = new sql.Request();
        checkReq.input('providerKey', sql.NVarChar, googleUser.providerId);
        const checkRes = await checkReq.query('SELECT user_id FROM PF_User_Identities WHERE provider_name = \'google\' AND provider_key = @providerKey');
        
        if (checkRes.recordset.length > 0) {
            return res.status(409).json({ message: 'Dit Google-account is al gekoppeld aan een andere gebruiker.' });
        }
        
        const insertReq = new sql.Request();
        insertReq.input('userId', sql.Int, userID);
        insertReq.input('providerKey', sql.NVarChar, googleUser.providerId);
        await insertReq.query('INSERT INTO PF_User_Identities (user_id, provider_name, provider_key) VALUES (@userId, \'google\', @providerKey)');
        
        res.json({ message: 'Google-account succesvol gekoppeld!' });
    } catch (error) {
        console.error('Fout bij koppelen Google:', error);
        res.status(500).json({ message: 'Serverfout bij het koppelen.' });
    }
};

const linkMicrosoft = async (req, res) => {
    const { token } = req.body;
    if (!token) {
        return res.status(400).json({ message: 'Token is verplicht.' });
    }
    
    const msUser = await verifyMicrosoftToken(token);
    if (!msUser) {
        return res.status(400).json({ message: 'Ongeldig Microsoft-token.' });
    }
    
    try {
        const userID = req.user.actualUserId || req.user.userID;
        
        const checkReq = new sql.Request();
        checkReq.input('providerKey', sql.NVarChar, msUser.providerId);
        const checkRes = await checkReq.query('SELECT user_id FROM PF_User_Identities WHERE provider_name = \'microsoft\' AND provider_key = @providerKey');
        
        if (checkRes.recordset.length > 0) {
            return res.status(409).json({ message: 'Dit Microsoft-account is al gekoppeld aan een andere gebruiker.' });
        }
        
        const insertReq = new sql.Request();
        insertReq.input('userId', sql.Int, userID);
        insertReq.input('providerKey', sql.NVarChar, msUser.providerId);
        await insertReq.query('INSERT INTO PF_User_Identities (user_id, provider_name, provider_key) VALUES (@userId, \'microsoft\', @providerKey)');
        
        res.json({ message: 'Microsoft-account succesvol gekoppeld!' });
    } catch (error) {
        console.error('Fout bij koppelen Microsoft:', error);
        res.status(500).json({ message: 'Serverfout bij het koppelen.' });
    }
};

const unlinkProvider = async (req, res) => {
    const { provider } = req.params;
    
    if (!['google', 'microsoft'].includes(provider)) {
        return res.status(400).json({ message: 'Ongeldige inlogmethode.' });
    }
    
    try {
        const userID = req.user.actualUserId || req.user.userID;
        
        const request = new sql.Request();
        request.input('id', sql.Int, userID);
        const userRes = await request.query('SELECT password FROM PF_Users WHERE id = @id');
        
        const otherIdentsReq = new sql.Request();
        otherIdentsReq.input('userId', sql.Int, userID);
        otherIdentsReq.input('providerName', sql.NVarChar, provider);
        const identsRes = await otherIdentsReq.query('SELECT id FROM PF_User_Identities WHERE user_id = @userId AND provider_name != @providerName');
        
        const hasPassword = userRes.recordset[0]?.password && userRes.recordset[0]?.password !== '__PLACEHOLDER__';
        const hasOtherIdentity = identsRes.recordset.length > 0;
        
        if (!hasPassword && !hasOtherIdentity) {
            return res.status(400).json({ message: 'Je kunt deze inlogmethode niet ontkoppelen, omdat je dan geen andere manier meer hebt om in te loggen.' });
        }
        
        const deleteReq = new sql.Request();
        deleteReq.input('userId', sql.Int, userID);
        deleteReq.input('providerName', sql.NVarChar, provider);
        await deleteReq.query('DELETE FROM PF_User_Identities WHERE user_id = @userId AND provider_name = @providerName');
        
        const userPrefRes = await request.query('SELECT preferred_login_method FROM PF_Users WHERE id = @id');
        if (userPrefRes.recordset[0]?.preferred_login_method === provider) {
            const updatePrefReq = new sql.Request();
            updatePrefReq.input('id', sql.Int, userID);
            await updatePrefReq.query('UPDATE PF_Users SET preferred_login_method = \'password\' WHERE id = @id');
        }
        
        res.json({ message: `${provider === 'google' ? 'Google' : 'Microsoft'}-account succesvol ontkoppeld.` });
    } catch (error) {
        console.error('Fout bij ontkoppelen:', error);
        res.status(500).json({ message: 'Serverfout bij het ontkoppelen.' });
    }
};

const updatePreference = async (req, res) => {
    const { preferredMethod } = req.body;
    
    if (!['password', 'google', 'microsoft'].includes(preferredMethod)) {
        return res.status(400).json({ message: 'Ongeldige inlogmethode.' });
    }
    
    try {
        const userID = req.user.actualUserId || req.user.userID;
        const request = new sql.Request();
        request.input('preferredMethod', sql.NVarChar, preferredMethod);
        request.input('id', sql.Int, userID);
        await request.query('UPDATE PF_Users SET preferred_login_method = @preferredMethod WHERE id = @id');
        
        res.json({ message: 'Inlogvoorkeur succesvol bijgewerkt.' });
    } catch (error) {
        console.error('Fout bij bijwerken inlogvoorkeur:', error);
        res.status(500).json({ message: 'Serverfout bij bijwerken inlogvoorkeur.' });
    }
};

const updateMyStrategyMode = async (req, res) => {
    const callerId = Number(req.user?.actualUserId || req.user?.userID);
    const { strategy_mode } = req.body;

    if (!['portfolio_only', 'arne_advies'].includes(strategy_mode)) {
        return res.status(400).json({ message: 'Ongeldige gebruiksmodus. Kies tussen "portfolio_only" (Modus 1) of "arne_advies" (Modus 2).' });
    }

    if (callerId === 1) {
        return res.status(400).json({ message: 'Als hoofdbeheerder (User 1) heb je altijd volledige ontwikkelaarstoegang.' });
    }

    try {
        const getReq = new sql.Request();
        getReq.input('id', sql.Int, callerId);
        const currentRes = await getReq.query('SELECT role, permissions FROM PF_Users WHERE id = @id');
        if (currentRes.recordset.length === 0) {
            return res.status(404).json({ message: 'Gebruiker niet gevonden.' });
        }

        const userRow = currentRes.recordset[0];
        const role = userRow.role || 'user';
        let existingPerms = {};
        if (userRow.permissions) {
            try {
                existingPerms = typeof userRow.permissions === 'string' ? JSON.parse(userRow.permissions) : userRow.permissions;
            } catch (e) {
                existingPerms = {};
            }
        }

        const isAdvies = strategy_mode === 'arne_advies';
        const updatedPermissions = buildUserPermissions(
            role,
            strategy_mode,
            {
                canViewDashboard: isAdvies,
                canViewPortfolio: true,
                canUseStockStrategy: isAdvies,
                canUseEtfStrategy: isAdvies,
                canViewAnalysis: true,
                canReceiveStrategyAlerts: isAdvies,
                // Zorg dat een reguliere gebruiker nooit zelf zijn rechten kan verhogen naar formule/screener/systeem-toegang
                canViewFormulas: false,
                canViewScreener: Boolean(existingPerms.canViewScreener),
                canEditSystemData: false
            },
            callerId
        );

        const updateReq = new sql.Request();
        updateReq.input('id', sql.Int, callerId);
        updateReq.input('strategy_mode', sql.NVarChar, strategy_mode);
        updateReq.input('permissions', sql.NVarChar, JSON.stringify(updatedPermissions));
        await updateReq.query(`
            UPDATE PF_Users
            SET strategy_mode = @strategy_mode,
                permissions = @permissions
            WHERE id = @id
        `);

        res.json({
            message: strategy_mode === 'portfolio_only'
                ? 'Modus 1 geactiveerd: Enkel Portfolio Tracking.'
                : 'Modus 2 geactiveerd: Portfolio + Strategie Advies (Black-Box).',
            strategy_mode,
            permissions: updatedPermissions
        });
    } catch (error) {
        console.error('Fout bij wijzigen gebruiksmodus:', error);
        res.status(500).json({ message: 'Serverfout bij wijzigen gebruiksmodus.' });
    }
};

// --- PUBLIEKE TOEGANG & GLOBALE APP-INSTELLINGEN (GESPLITSTE SCHAKELAARS) ---
const getPublicStatus = async (req, res) => {
    try {
        const [allowPublicLogin, allowPublicRegister] = await Promise.all([
            isPublicLoginEnabled(),
            isPublicRegisterEnabled()
        ]);
        res.json({
            allowPublicAccess: allowPublicLogin && allowPublicRegister,
            allowPublicLogin,
            allowPublicRegister,
            loginMessage: allowPublicLogin ? null : PUBLIC_LOGIN_DISABLED_MESSAGE,
            registerMessage: allowPublicRegister ? null : PUBLIC_REGISTER_DISABLED_MESSAGE,
            message: (!allowPublicLogin && !allowPublicRegister)
                ? PUBLIC_ACCESS_DISABLED_MESSAGE
                : (!allowPublicLogin ? PUBLIC_LOGIN_DISABLED_MESSAGE : (!allowPublicRegister ? PUBLIC_REGISTER_DISABLED_MESSAGE : null))
        });
    } catch (error) {
        console.error('Fout bij ophalen publieke status:', error);
        res.json({
            allowPublicAccess: false,
            allowPublicLogin: false,
            allowPublicRegister: false,
            loginMessage: PUBLIC_LOGIN_DISABLED_MESSAGE,
            registerMessage: PUBLIC_REGISTER_DISABLED_MESSAGE,
            message: PUBLIC_ACCESS_DISABLED_MESSAGE
        });
    }
};

const getAppSettingsHandler = async (req, res) => {
    try {
        const settings = await getAppSettings();
        res.json(settings);
    } catch (error) {
        console.error('Fout bij ophalen app-instellingen:', error);
        res.status(500).json({ message: 'Serverfout bij ophalen app-instellingen.' });
    }
};

const updateAppSettingsHandler = async (req, res) => {
    try {
        const { allowPublicAccess, allowPublicLogin, allowPublicRegister, appCatalog } = req.body;
        let updatedAny = false;
        let updatedCatalog = null;

        if (typeof allowPublicAccess === 'boolean') {
            await setPublicAccessEnabled(allowPublicAccess);
            updatedAny = true;
        }
        if (typeof allowPublicLogin === 'boolean') {
            await setPublicLoginEnabled(allowPublicLogin);
            updatedAny = true;
        }
        if (typeof allowPublicRegister === 'boolean') {
            await setPublicRegisterEnabled(allowPublicRegister);
            updatedAny = true;
        }
        if (appCatalog && typeof appCatalog === 'object') {
            updatedCatalog = await setAppCatalog(appCatalog);
            updatedAny = true;
            // Overkoepelend: zet alle uitgeschakelde app_catalog-onderdelen ook direct op false bij alle niet-admin rollen
            try {
                await ensureRolesTableAndColumns();
                const rolesRes = await new sql.Request().query("SELECT role_key, permissions_json FROM PF_Roles WHERE role_key != 'admin'");
                for (const r of (rolesRes.recordset || [])) {
                    let rp = {};
                    try { rp = r.permissions_json ? JSON.parse(r.permissions_json) : {}; } catch {}
                    let changed = false;
                    Object.keys(updatedCatalog).forEach((k) => {
                        if (updatedCatalog[k] === false && rp[k]) {
                            rp[k] = false;
                            changed = true;
                        }
                    });
                    if (changed) {
                        const updRoleReq = new sql.Request();
                        updRoleReq.input('key', sql.NVarChar, r.role_key);
                        updRoleReq.input('perms', sql.NVarChar(sql.MAX), JSON.stringify(rp));
                        await updRoleReq.query(`
                            UPDATE PF_Roles SET permissions_json = @perms, updated_at = GETDATE() WHERE role_key = @key;
                            UPDATE PF_Users SET permissions = @perms WHERE role = @key AND id != 1;
                        `);
                    }
                }
            } catch (syncErr) {
                console.warn('Waarschuwing bij synchroniseren rollen met app_catalog:', syncErr.message);
            }
        }

        if (!updatedAny) {
            return res.status(400).json({ message: 'Geen geldige instellingen opgegeven.' });
        }

        const latest = await getAppSettings();
        const { roles: latestRoles } = await fetchRolesMapFromDb();
        const proFeatures = computeActiveProFeatures(latestRoles, latest.appCatalog);
        let msg = 'Instellingen opgeslagen.';
        if (updatedCatalog !== null) {
            msg = 'App-beschikbaarheid opgeslagen! Enkel ingeschakelde onderdelen zijn nu beschikbaar voor rollen en gebruikers.';
        } else if (typeof allowPublicLogin === 'boolean') {
            msg = latest.allowPublicLogin
                ? 'Inloggen voor gebruikers staat nu AAN.'
                : 'Inloggen voor gebruikers staat nu UIT (enkel beheerders kunnen inloggen).';
        } else if (typeof allowPublicRegister === 'boolean') {
            msg = latest.allowPublicRegister
                ? 'Nieuwe registraties staan nu AAN.'
                : 'Nieuwe registraties staan nu UIT.';
        }
        res.json({
            ...latest,
            pro_features: proFeatures,
            message: msg
        });
    } catch (error) {
        console.error('Fout bij bijwerken app-instellingen:', error);
        res.status(500).json({ message: 'Serverfout bij opslaan app-instellingen.' });
    }
};

const publicRegister = async (req, res) => {
    try {
        const registerEnabled = await isPublicRegisterEnabled();
        if (!registerEnabled) {
            return res.status(403).json({
                message: PUBLIC_REGISTER_DISABLED_MESSAGE,
                code: 'PUBLIC_REGISTER_DISABLED'
            });
        }

        const { username, email, password } = req.body;
        const cleanUsername = String(username || '').trim();
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanPassword = String(password || '').trim();

        if (!cleanUsername || cleanUsername.length < 3) {
            return res.status(400).json({ message: 'Gebruikersnaam moet minimaal 3 tekens bevatten.' });
        }
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({ message: 'Vul een geldig e-mailadres in.' });
        }
        if (cleanPassword.length < 8) {
            return res.status(400).json({ message: 'Wachtwoord moet minimaal 8 tekens bevatten.' });
        }

        await ensureRolesTableAndColumns();
        const { byKey } = await fetchRolesMapFromDb();

        const checkReq = new sql.Request();
        checkReq.input('username', sql.NVarChar, cleanUsername);
        checkReq.input('email', sql.NVarChar, cleanEmail);
        const existingUser = await checkReq.query(
            'SELECT id FROM PF_Users WHERE LOWER(username) = LOWER(@username) OR LOWER(email) = LOWER(@email)'
        );
        if (existingUser.recordset.length > 0) {
            return res.status(409).json({ message: 'Deze gebruikersnaam of dit e-mailadres is al in gebruik.' });
        }

        const hashedPassword = await bcrypt.hash(cleanPassword, 10);
        const freeRole = byKey.get('free') || SYSTEM_DEFAULT_ROLES[0];
        const perms = freeRole.permissions;

        const insertReq = new sql.Request();
        insertReq.input('username', sql.NVarChar, cleanUsername);
        insertReq.input('email', sql.NVarChar, cleanEmail);
        insertReq.input('password', sql.NVarChar, hashedPassword);
        insertReq.input('role', sql.NVarChar, 'free');
        insertReq.input('strategy_mode', sql.NVarChar, 'portfolio_only');
        insertReq.input('permissions', sql.NVarChar(sql.MAX), JSON.stringify(perms));

        const insertRes = await insertReq.query(`
            INSERT INTO PF_Users (username, email, password, role, strategy_mode, permissions, is_active, must_change_password, onboarding_completed, default_currency, created_at)
            OUTPUT INSERTED.id
            VALUES (@username, @email, @password, @role, @strategy_mode, @permissions, 1, 0, 0, 'EUR', GETDATE())
        `);

        const newUserId = insertRes.recordset[0]?.id;
        const expiresIn = '30d';
        const token = jwt.sign(
            { username: cleanUsername, userID: newUserId, actualUserId: newUserId, role: 'free', strategy_mode: 'portfolio_only' },
            process.env.JWT_SECRET,
            { expiresIn }
        );

        res.status(201).json({
            message: 'Account succesvol aangemaakt!',
            token,
            username: cleanUsername,
            userID: newUserId,
            role: 'free',
            role_name: freeRole.role_name,
            strategy_mode: 'portfolio_only',
            permissions: perms,
            enabled_modules: { ...DEFAULT_USER_ENABLED_MODULES, order: [...DEFAULT_MODULE_ORDER] },
            onboarding_completed: false,
            must_change_password: false,
            default_currency: 'EUR',
            expiresIn
        });
    } catch (error) {
        console.error('Fout bij publieke registratie:', error);
        res.status(500).json({ message: 'Serverfout bij het aanmaken van je account.' });
    }
};

const updateMyModules = async (req, res) => {
    try {
        await ensureRolesTableAndColumns();
        const callerId = Number(req.user?.actualUserId || req.user?.userID);
        if (!callerId) {
            return res.status(401).json({ message: 'Niet geautoriseerd.' });
        }

        const incoming = req.body?.enabled_modules || {};
        const rawOrder = Array.isArray(incoming.order) ? incoming.order.filter(k => DEFAULT_MODULE_ORDER.includes(k)) : [...DEFAULT_MODULE_ORDER];
        DEFAULT_MODULE_ORDER.forEach(k => { if (!rawOrder.includes(k)) rawOrder.push(k); });
        const safeModules = {
            portfolio: incoming.portfolio !== false,
            budget: Boolean(incoming.budget),
            analysis: Boolean(incoming.analysis),
            strategy: Boolean(incoming.strategy),
            dashboard: Boolean(incoming.dashboard),
            order: rawOrder,
            defaultStart: DEFAULT_MODULE_ORDER.includes(incoming.defaultStart) ? incoming.defaultStart : 'portfolio',
        };
        if (!['portfolio', 'budget', 'analysis', 'strategy', 'dashboard'].some(k => safeModules[k])) {
            safeModules.portfolio = true;
        }
        if (!safeModules[safeModules.defaultStart]) {
            safeModules.defaultStart = ['portfolio', 'budget', 'analysis', 'strategy', 'dashboard'].find(k => safeModules[k]) || 'portfolio';
        }

        const updReq = new sql.Request();
        updReq.input('id', sql.Int, callerId);
        updReq.input('mods', sql.NVarChar(sql.MAX), JSON.stringify(safeModules));
        await updReq.query(`
            UPDATE PF_Users
            SET enabled_modules_json = @mods,
                onboarding_completed = 1
            WHERE id = @id
        `);

        res.json({
            message: 'Je module-voorkeuren zijn opgeslagen.',
            enabled_modules: safeModules,
            onboarding_completed: true
        });
    } catch (error) {
        console.error('Fout bij opslaan module-voorkeuren:', error);
        res.status(500).json({ message: 'Serverfout bij opslaan van je modules.' });
    }
};

// --- TWEESTAPSVERIFICATIE (2FA — AUTHENTICATOR APP / TOTP) ---
const setup2FA = async (req, res) => {
    try {
        await ensureRolesTableAndColumns();
        const callerId = Number(req.user?.actualUserId || req.user?.userID);
        const userReq = new sql.Request();
        userReq.input('id', sql.Int, callerId);
        const userRes = await userReq.query('SELECT id, username, email, totp_enabled FROM PF_Users WHERE id = @id');
        if (userRes.recordset.length === 0) {
            return res.status(404).json({ message: 'Gebruiker niet gevonden.' });
        }
        const user = userRes.recordset[0];
        const secret = generateTotpSecret(20);

        const saveReq = new sql.Request();
        saveReq.input('id', sql.Int, callerId);
        saveReq.input('secret', sql.NVarChar, secret);
        await saveReq.query('UPDATE PF_Users SET totp_secret = @secret WHERE id = @id');

        const { qrDataUrl } = await generateTotpQrDataUrl({
            secret,
            accountName: user.email || user.username,
            issuer: 'PortfolioVR'
        });

        res.json({
            secret,
            qrDataUrl,
            totp_enabled: Boolean(user.totp_enabled)
        });
    } catch (error) {
        console.error('Fout bij opzetten 2FA:', error);
        res.status(500).json({ message: 'Kon 2FA QR-code niet genereren.' });
    }
};

const enable2FA = async (req, res) => {
    try {
        await ensureRolesTableAndColumns();
        const callerId = Number(req.user?.actualUserId || req.user?.userID);
        const { code } = req.body;
        if (!code) {
            return res.status(400).json({ message: 'Vul de 6-cijferige code uit je Authenticator-app in.' });
        }

        const userReq = new sql.Request();
        userReq.input('id', sql.Int, callerId);
        const userRes = await userReq.query('SELECT totp_secret FROM PF_Users WHERE id = @id');
        const secret = userRes.recordset[0]?.totp_secret;
        if (!secret) {
            return res.status(400).json({ message: 'Start eerst de 2FA-instelling om een QR-code aan te maken.' });
        }

        if (!verifyTotpToken(secret, code)) {
            return res.status(401).json({ message: 'Ongeldige 6-cijferige code. Controleer de tijd op je toestel en probeer opnieuw.' });
        }

        const updReq = new sql.Request();
        updReq.input('id', sql.Int, callerId);
        await updReq.query('UPDATE PF_Users SET totp_enabled = 1 WHERE id = @id');

        res.json({
            message: 'Tweestapsverificatie (2FA) is nu actief voor je account!',
            totp_enabled: true
        });
    } catch (error) {
        console.error('Fout bij inschakelen 2FA:', error);
        res.status(500).json({ message: 'Serverfout bij inschakelen van 2FA.' });
    }
};

const disable2FA = async (req, res) => {
    try {
        await ensureRolesTableAndColumns();
        const callerId = Number(req.user?.actualUserId || req.user?.userID);
        const { code } = req.body;

        const userReq = new sql.Request();
        userReq.input('id', sql.Int, callerId);
        const userRes = await userReq.query('SELECT totp_secret, totp_enabled FROM PF_Users WHERE id = @id');
        const row = userRes.recordset[0];
        if (!row || !row.totp_enabled) {
            return res.json({ message: '2FA stond al uit.', totp_enabled: false });
        }

        if (!code || !verifyTotpToken(row.totp_secret, code)) {
            return res.status(401).json({ message: 'Vul een geldige 6-cijferige Authenticator-code in om 2FA uit te schakelen.' });
        }

        const updReq = new sql.Request();
        updReq.input('id', sql.Int, callerId);
        await updReq.query('UPDATE PF_Users SET totp_enabled = 0, totp_secret = NULL WHERE id = @id');

        res.json({
            message: 'Tweestapsverificatie (2FA) is uitgeschakeld.',
            totp_enabled: false
        });
    } catch (error) {
        console.error('Fout bij uitschakelen 2FA:', error);
        res.status(500).json({ message: 'Serverfout bij uitschakelen van 2FA.' });
    }
};

const verify2FALogin = async (req, res) => {
    try {
        await ensureRolesTableAndColumns();
        const { temp2faToken, code } = req.body;
        if (!temp2faToken || !code) {
            return res.status(400).json({ message: 'Sessie-token en 6-cijferige code zijn verplicht.' });
        }

        let payload;
        try {
            payload = jwt.verify(temp2faToken, process.env.JWT_SECRET);
        } catch {
            return res.status(401).json({ message: 'Je 2FA-sessie is verlopen. Log opnieuw in.' });
        }

        if (payload.purpose !== '2fa_verify' || !payload.userId) {
            return res.status(401).json({ message: 'Ongeldig 2FA-token.' });
        }

        const userReq = new sql.Request();
        userReq.input('id', sql.Int, Number(payload.userId));
        const userRes = await userReq.query('SELECT * FROM PF_Users WHERE id = @id');
        if (userRes.recordset.length === 0) {
            return res.status(404).json({ message: 'Gebruiker niet gevonden.' });
        }

        const user = userRes.recordset[0];
        if (!verifyTotpToken(user.totp_secret, code)) {
            return res.status(401).json({ message: 'Onjuiste 6-cijferige code. Probeer het opnieuw.' });
        }

        const resolved = await resolvePermissionsForUserRow(user);
        const expiresIn = payload.rememberMe ? '30d' : '12h';
        const token = jwt.sign(
            { username: user.username, userID: user.id, actualUserId: user.id, role: resolved.role, strategy_mode: resolved.strategy_mode },
            process.env.JWT_SECRET,
            { expiresIn }
        );

        const updateReq = new sql.Request();
        updateReq.input('id', sql.Int, user.id);
        await updateReq.query('UPDATE PF_Users SET last_login = GETDATE() WHERE id = @id');

        res.json({
            token,
            username: user.username,
            userID: user.id,
            role: resolved.role,
            role_name: resolved.role_name,
            strategy_mode: resolved.strategy_mode,
            permissions: resolved.permissions,
            must_change_password: Boolean(user.must_change_password),
            default_currency: user.default_currency || 'EUR',
            expiresIn
        });
    } catch (error) {
        console.error('Fout bij 2FA login verificatie:', error);
        res.status(500).json({ message: 'Serverfout bij 2FA verificatie.' });
    }
};

module.exports = { 
    loginStep1, 
    loginStep2, 
    getMe,
    register,
    publicRegister,
    getPublicStatus,
    getAppSettingsHandler,
    updateAppSettingsHandler,
    updateMyModules,
    setup2FA,
    enable2FA,
    disable2FA,
    verify2FALogin,
    getProfile, 
    updateProfile, 
    updatePassword, 
    getAllUsers, 
    updateUserRole, 
    updateUserAccess,
    deleteUser,
    getRoles,
    createRole,
    updateRole,
    deleteRole,
    logout,
    loginProvider,
    linkGoogle,
    linkMicrosoft,
    unlinkProvider,
    updatePreference,
    updateMyStrategyMode
};
