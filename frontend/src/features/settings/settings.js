import React, { useState, useEffect, useCallback, startTransition } from "react";
import http from "../../http-common";
import toast from "react-hot-toast";
import BrokersTable from "./BrokersTable";
import StockExchangeTable from "./StockExchangeTable";
import AddStockForm from "./AddStockForm";
import StocksManagementTable from "./StocksManagementTable";

// Hiërarchische boomstructuur: Hoofdtabbladen met hun deeltabbladen en functies direct eronder!
const PRIVILEGE_TREE = [
    {
        key: "canViewPortfolio",
        type: "tab",
        label: "Portfolio & Belgische Fiscus",
        desc: "Hoofdtabblad voor portefeuille, transacties en Belgische fiscus.",
        icon: "ph-briefcase",
        children: [
            { key: "canViewPortfolioOverview", type: "subtab", label: "Overzicht", desc: "Posities, totale waarde en vrije broker-cash.", icon: "ph-chart-pie" },
            { key: "canViewPortfolioTransactions", type: "subtab", label: "Transacties & Grootboek", desc: "Handmatige invoer en CSV/Excel-imports.", icon: "ph-list-dashes" },
            { key: "canViewPortfolioTaxes", type: "subtab", label: "Fiscus & TOB", desc: "TOB-beurstaks, dividenden, teruggave (1437) & meerwaardebelasting 2026.", icon: "ph-receipt" },
            { key: "canViewPortfolioDiversification", type: "subtab", label: "Spreiding", desc: "Verdeling per sector, regio en assettype.", icon: "ph-chart-polar" },
            { key: "canViewPortfolioDividends", type: "subtab", label: "Dividenden Kalender", desc: "Maandelijkse dividendkalender en uitkeringen.", icon: "ph-money" },
            { key: "canViewPortfolioGrowth", type: "subtab", label: "Groei & XIRR", desc: "Historisch rendement en benchmarkvergelijking.", icon: "ph-trend-up" },
            { key: "canViewPortfolioMetrics", type: "subtab", label: "Metrics", desc: "Geavanceerde portefeuille-statistieken.", icon: "ph-sliders" },
            { key: "canViewPortfolioIncome", type: "subtab", label: "Income", desc: "Passief inkomen projecties.", icon: "ph-coins" },
            { key: "canUseStockStrategy", type: "subtab", label: "Strategie Assistent (Aandelen/Crypto) & Doelen", desc: "Koop-/verkoopkansen en doelen/portefeuille-views.", icon: "ph-sparkle" },
            { key: "canUseEtfStrategy", type: "subtab", label: "Strategie Assistent (ETF DCA)", desc: "Maandelijks ETF aankoopschema & dip-buy signalen.", icon: "ph-chart-line" },
            { key: "canUseBrokerApiSync", type: "feature", label: "Functie: Broker API Koppelingen (eToro / DEGIRO Sync)", desc: "Automatische synchronisatie via API-sleutel. Uit = enkel handmatig & CSV.", icon: "ph-plug" },
            { key: "canUsePortfolioTimeline", type: "feature", label: "Functie: Tijdmachine & Geavanceerde Groepering", desc: "Terugkijken in de tijd op Overzicht en groeperen op Sector, Broker of Assettype.", icon: "ph-clock-counter-clockwise" },
            { key: "canExportTaxReports", type: "feature", label: "Functie: Fiscale PDF-rapporten & DivTax Invulkaart", desc: "Downloaden van ingevulde TOB 120-TA, DivTax bijlage, Dividend- en Meerwaarde-PDF's.", icon: "ph-file-pdf" },
        ]
    },
    {
        key: "canViewBudget",
        type: "tab",
        label: "Budget & Cashflow",
        desc: "Hoofdtabblad voor zicht-/spaarrekeningen, vaste kosten en gedeelde partnerrekening.",
        icon: "ph-wallet",
        children: []
    },
    {
        key: "canViewAnalysis",
        type: "tab",
        label: "Aandelen & ETF Analyse",
        desc: "Hoofdtabblad met koersgrafieken, MACD en aandelencatalogus.",
        icon: "ph-chart-line-up",
        children: [
            { key: "canViewScreener", type: "feature", label: "Functie: Aandelen Screener", desc: "Geavanceerde aandelen screener.", icon: "ph-funnel" },
            { key: "canViewFormulas", type: "feature", label: "Functie: Geheime DCF-Formules", desc: "Intrinsieke waarde formules (meestal enkel admin).", icon: "ph-lock-key" },
            { key: "canEditSystemData", type: "feature", label: "Functie: Systeemdata & SEC Import", desc: "SEC data-import en ruwe berekeningstabellen (enkel admin).", icon: "ph-database" },
        ]
    },
    {
        key: "canViewStrategyBuilder",
        type: "tab",
        label: "Strategie & Backtest",
        desc: "Hoofdtabblad om eigen beleggingsregels te bouwen en te backtesten.",
        icon: "ph-sliders-horizontal",
        children: []
    },
    {
        key: "canViewDashboard",
        type: "tab",
        label: "Watchlist & Markt Dashboard",
        desc: "Hoofdtabblad met watchlist en marktsignalen.",
        icon: "ph-squares-four",
        children: [
            { key: "canViewDataStatus", type: "feature", label: "Functie: Status-indicator (Actueel) in header", desc: "Toont de data-status badge in de bovenbalk.", icon: "ph-pulse" },
            { key: "canReceiveStrategyAlerts", type: "feature", label: "Functie: Strategie Meldingen (Belletje)", desc: "Notificatie-belletje rechtsboven voor marktsignalen.", icon: "ph-bell-ringing" },
        ]
    }
];

const DEFAULT_APP_CATALOG_FALLBACK = {
    canViewPortfolio: true,
    canViewBudget: false,
    canViewAnalysis: false,
    canViewStrategyBuilder: false,
    canViewDashboard: false,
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
    canUseBrokerApiSync: true,
    canUsePortfolioTimeline: true,
    canExportTaxReports: true,
    canViewDataStatus: false,
    canReceiveStrategyAlerts: false,
    canViewScreener: false,
    canViewFormulas: false,
    canEditSystemData: false,
};

const PERMISSION_ITEMS = [
    // --- 1. Tabbladen (Hoofdmodules) ---
    {
        key: "canViewPortfolio",
        group: "1. Tabbladen",
        label: "Tabblad: Portfolio & Fiscus",
        desc: "Hoofdtabblad voor portefeuille, transacties en Belgische fiscus. Uit = niet zichtbaar of kiesbaar voor deze rol.",
        icon: "ph-briefcase"
    },
    {
        key: "canViewBudget",
        group: "1. Tabbladen",
        label: "Tabblad: Budget & Cashflow",
        desc: "Hoofdtabblad voor zicht-/spaarrekeningen, vaste kosten en cashflow. Uit = niet zichtbaar of kiesbaar.",
        icon: "ph-wallet"
    },
    {
        key: "canViewAnalysis",
        group: "1. Tabbladen",
        label: "Tabblad: Aandelen Analyse",
        desc: "Hoofdtabblad met koersgrafieken, MACD en aandelencatalogus.",
        icon: "ph-chart-line-up"
    },
    {
        key: "canViewStrategyBuilder",
        group: "1. Tabbladen",
        label: "Tabblad: Strategie & Backtest",
        desc: "Hoofdtabblad om eigen beleggingsregels te bouwen en te backtesten.",
        icon: "ph-sliders-horizontal"
    },
    {
        key: "canViewDashboard",
        group: "1. Tabbladen",
        label: "Tabblad: Watchlist & Markt Dashboard",
        desc: "Hoofdtabblad met watchlist en marktsignalen.",
        icon: "ph-squares-four"
    },

    // --- 2. Deeltabbladen ---
    {
        key: "canViewPortfolioOverview",
        group: "2. Deeltabbladen",
        label: "Portfolio → Overzicht",
        desc: "Hoofdoverzicht met huidige posities, waarde en vrije broker-cash.",
        icon: "ph-chart-pie"
    },
    {
        key: "canViewPortfolioTransactions",
        group: "2. Deeltabbladen",
        label: "Portfolio → Transacties & Grootboek",
        desc: "Transactie-grootboek met handmatige invoer en CSV/Excel-imports.",
        icon: "ph-list-dashes"
    },
    {
        key: "canViewPortfolioTaxes",
        group: "2. Deeltabbladen",
        label: "Portfolio → Fiscus & TOB",
        desc: "Belgisch fiscaal dashboard (TOB, dividenden, dividend-teruggave & meerwaardebelasting 2026).",
        icon: "ph-receipt"
    },
    {
        key: "canViewPortfolioDiversification",
        group: "2. Deeltabbladen",
        label: "Portfolio → Spreiding (Diversification)",
        desc: "Verdeling per sector, regio en assettype (Premium deeltab).",
        icon: "ph-chart-polar"
    },
    {
        key: "canViewPortfolioDividends",
        group: "2. Deeltabbladen",
        label: "Portfolio → Dividenden Kalender",
        desc: "Uitgebreide dividenden-grafieken en maandelijkse kalender (Premium deeltab).",
        icon: "ph-money"
    },
    {
        key: "canViewPortfolioGrowth",
        group: "2. Deeltabbladen",
        label: "Portfolio → Groei (XIRR & Benchmark)",
        desc: "Historische rendementsgrafieken en benchmarkvergelijking (Premium deeltab).",
        icon: "ph-trend-up"
    },
    {
        key: "canViewPortfolioMetrics",
        group: "2. Deeltabbladen",
        label: "Portfolio → Metrics",
        desc: "Geavanceerde portefeuille-statistieken (Premium deeltab).",
        icon: "ph-sliders"
    },
    {
        key: "canViewPortfolioIncome",
        group: "2. Deeltabbladen",
        label: "Portfolio → Income",
        desc: "Passief inkomen projecties (Premium deeltab).",
        icon: "ph-coins"
    },
    {
        key: "canUseStockStrategy",
        group: "2. Deeltabbladen",
        label: "Portfolio → Strategie Assistent (Aandelen/Crypto) & Doelen",
        desc: "Toont de Strategie Assistent deeltab en doelen/portefeuille-views.",
        icon: "ph-sparkle"
    },
    {
        key: "canUseEtfStrategy",
        group: "2. Deeltabbladen",
        label: "Portfolio → Strategie Assistent (ETF DCA)",
        desc: "Maandelijks ETF aankoopschema en MACD dip-buy signalen.",
        icon: "ph-chart-line"
    },

    // --- 3. Functies ---
    {
        key: "canUseBrokerApiSync",
        group: "3. Functies",
        label: "Functie: Broker API Koppelingen (eToro API & DEGIRO Sync)",
        desc: "Automatische sync via API-sleutel (Premium). Uit = enkel handmatig en CSV-upload.",
        icon: "ph-plug"
    },
    {
        key: "canUsePortfolioTimeline",
        group: "3. Functies",
        label: "Functie: Tijdmachine & Geavanceerde Groepering",
        desc: "Terugkijken in de tijd op Overzicht en groeperen op Sector, Broker of Assettype.",
        icon: "ph-clock-counter-clockwise"
    },
    {
        key: "canExportTaxReports",
        group: "3. Functies",
        label: "Functie: Fiscale PDF-rapporten & DivTax Invulkaart",
        desc: "Downloaden van ingevulde TOB 120-TA, DivTax bijlage, Dividend- en Meerwaarde-PDF's.",
        icon: "ph-file-pdf"
    },
    {
        key: "canViewDataStatus",
        group: "3. Functies",
        label: "Functie: Status-indicator (Actueel) in header",
        desc: "Toont de data-status badge in de bovenbalk.",
        icon: "ph-pulse"
    },
    {
        key: "canReceiveStrategyAlerts",
        group: "3. Functies",
        label: "Functie: Automatische Strategie Meldingen (Belletje)",
        desc: "Toont het notificatie-belletje rechtsboven voor koop- of verkoopsignalen.",
        icon: "ph-bell-ringing"
    },
    {
        key: "canViewScreener",
        group: "3. Functies",
        label: "Beheerfunctie: Aandelen Screener",
        desc: "Toegang tot de geavanceerde aandelen screener.",
        icon: "ph-funnel"
    },
    {
        key: "canViewFormulas",
        group: "3. Functies",
        label: "Beheerfunctie: Geheime DCF-Formules & Intrinsieke Waarde",
        desc: "LET OP: Laat dit UIT voor normale rollen zodat intrinsieke waarde-formules beschermd blijven.",
        icon: "ph-lock-key"
    },
    {
        key: "canEditSystemData",
        group: "3. Functies",
        label: "Beheerfunctie: Systeemdata & SEC Berekeningen Beheren",
        desc: "Toegang tot SEC data-import, ruwe berekeningstabellen en systeeminstellingen.",
        icon: "ph-database"
    }
];

const DEFAULT_FALLBACK_ROLES = [
    {
        role_key: "starter",
        role_name: "📊 Nieuwe Belegger (Enkel Portfolio)",
        description: "Nieuwe gebruikers kunnen in het begin alleen hun eigen portfolio, transacties, dividenden en belastingen bijhouden (zonder Strategie Builder, Analyse of Dashboard).",
        is_system: true,
        permissions: {
            canViewPortfolio: true,
            canViewDashboard: false,
            canUseStockStrategy: false,
            canUseEtfStrategy: false,
            canViewStrategyBuilder: false,
            canViewAnalysis: false,
            canViewScreener: false,
            canViewFormulas: false,
            canEditSystemData: false,
            canReceiveStrategyAlerts: false,
        }
    },
    {
        role_key: "pro",
        role_name: "⚡ Portfolio + Strategie Advies (Black-Box)",
        description: "Gebruiker houdt eigen portfolio bij én krijgt koop/verkoop-advies, meldingen en inzage in Aandelen Analyse & Strategie Builder, zonder DCF-formules.",
        is_system: true,
        permissions: {
            canViewPortfolio: true,
            canViewDashboard: true,
            canUseStockStrategy: true,
            canUseEtfStrategy: true,
            canViewStrategyBuilder: true,
            canViewAnalysis: true,
            canViewScreener: false,
            canViewFormulas: false,
            canEditSystemData: false,
            canReceiveStrategyAlerts: true,
        }
    },
    {
        role_key: "admin",
        role_name: "👑 Beheerder (Volledige Toegang)",
        description: "Volledige toegang tot alle pagina's, formules en het beheerderspaneel.",
        is_system: true,
        permissions: {
            canViewPortfolio: true,
            canViewDashboard: true,
            canUseStockStrategy: true,
            canUseEtfStrategy: true,
            canViewStrategyBuilder: true,
            canViewAnalysis: true,
            canViewScreener: true,
            canViewFormulas: true,
            canEditSystemData: true,
            canReceiveStrategyAlerts: true,
        }
    }
];

const ADMIN_TABS = [
    { id: "users", label: "Gebruikers & Uitnodigen", icon: "ph-users-three" },
    { id: "roles", label: "Rollen & Rechten", icon: "ph-shield-check" },
    { id: "preview", label: "Gebruikersweergave", icon: "ph-eye" },
    { id: "stocks", label: "Aandelen Database", icon: "ph-chart-line-up" },
    { id: "brokers", label: "Brokers & Beurzen", icon: "ph-bank" },
    { id: "system", label: "Systeemacties", icon: "ph-gear-six" }
];

function Settings() {
    const [activeTab, setActiveTab] = useState(() => {
        return localStorage.getItem("adminActiveTab") || "users";
    });
    const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

    const handleTabSelect = (tabId) => {
        startTransition(() => {
            setActiveTab(tabId);
            localStorage.setItem("adminActiveTab", tabId);
        });
    };

    useEffect(() => {
        const handleToggleDrawer = () => setMobileDrawerOpen(prev => !prev);
        window.addEventListener("togglePortfolioDrawer", handleToggleDrawer);
        return () => window.removeEventListener("togglePortfolioDrawer", handleToggleDrawer);
    }, []);

    // Preview ("Bekijk als Gebruiker") state
    const [previewRoleKey, setPreviewRoleKey] = useState(() => localStorage.getItem("admin_preview_role") || "");

    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    // Globale app-instelling: aparte schakelaars voor inloggen en registreren + Niveau 1 App-beschikbaarheid (appCatalog)
    const [allowPublicLogin, setAllowPublicLogin] = useState(false);
    const [allowPublicRegister, setAllowPublicRegister] = useState(false);
    const [savingPublicAccess, setSavingPublicAccess] = useState(false);
    const [appCatalog, setAppCatalog] = useState(DEFAULT_APP_CATALOG_FALLBACK);
    const [savingCatalog, setSavingCatalog] = useState(false);
    const [rolesSubView, setRolesSubView] = useState("roles"); // 'catalog' | 'roles'

    // Gebruikers & Rollen states
    const [users, setUsers] = useState([]);
    const [roles, setRoles] = useState(DEFAULT_FALLBACK_ROLES);
    const [selectedRoleForEdit, setSelectedRoleForEdit] = useState("free");
    const [roleDetailTab, setRoleDetailTab] = useState("privileges"); // 'eigenschappen' | 'privileges' | 'gebruikers'
    const [privilegeSearch, setPrivilegeSearch] = useState("");
    const [assignUserIdToRole, setAssignUserIdToRole] = useState("");
    const [roleEditName, setRoleEditName] = useState("");
    const [roleEditDesc, setRoleEditDesc] = useState("");
    const [roleEditIsActive, setRoleEditIsActive] = useState(true);
    const [roleEditPerms, setRoleEditPerms] = useState(DEFAULT_FALLBACK_ROLES[0].permissions);
    const [savingRole, setSavingRole] = useState(false);

    // Nieuwe rol aanmaken modal
    const [showNewRoleModal, setShowNewRoleModal] = useState(false);
    const [newRoleName, setNewRoleName] = useState("");
    const [newRoleDesc, setNewRoleDesc] = useState("");
    const [newRolePerms, setNewRolePerms] = useState(DEFAULT_FALLBACK_ROLES[0].permissions);

    // Uitnodigen formulier (enkel Gebruikersnaam, E-mail, Wachtwoord en Rol!)
    const [regUsername, setRegUsername] = useState("");
    const [regEmail, setRegEmail] = useState("");
    const [regPassword, setRegPassword] = useState("");
    const [regRole, setRegRole] = useState("starter");
    const [sendInviteEmail, setSendInviteEmail] = useState(true);
    const [lastInviteSummary, setLastInviteSummary] = useState(null);
    const [regMessage, setRegMessage] = useState("");
    const [regError, setRegError] = useState("");

    // Geselecteerde gebruiker om rol/status/wachtwoord te wijzigen
    const [selectedUser, setSelectedUser] = useState(null);
    const [editRole, setEditRole] = useState("starter");
    const [editIsActive, setEditIsActive] = useState(true);
    const [editEmail, setEditEmail] = useState("");
    const [editNewPassword, setEditNewPassword] = useState("");
    const [savingAccess, setSavingAccess] = useState(false);

    const fetchUsersAndRoles = useCallback(async () => {
        try {
            const [usersRes, rolesRes, appSettingsRes] = await Promise.all([
                http.get("/auth/users"),
                http.get("/auth/roles").catch(() => ({ data: DEFAULT_FALLBACK_ROLES })),
                http.get("/auth/app-settings").catch(() => ({ data: { allowPublicAccess: false } }))
            ]);
            setUsers(usersRes.data || []);
            if (rolesRes.data && rolesRes.data.length > 0) {
                setRoles(rolesRes.data);
                localStorage.setItem("all_roles_cache", JSON.stringify(rolesRes.data));
            }
            if (appSettingsRes?.data) {
                if (typeof appSettingsRes.data.allowPublicLogin === "boolean") {
                    setAllowPublicLogin(appSettingsRes.data.allowPublicLogin);
                } else if (typeof appSettingsRes.data.allowPublicAccess === "boolean") {
                    setAllowPublicLogin(appSettingsRes.data.allowPublicAccess);
                }
                if (typeof appSettingsRes.data.allowPublicRegister === "boolean") {
                    setAllowPublicRegister(appSettingsRes.data.allowPublicRegister);
                } else if (typeof appSettingsRes.data.allowPublicAccess === "boolean") {
                    setAllowPublicRegister(appSettingsRes.data.allowPublicAccess);
                }
            }
            if (appSettingsRes?.data?.appCatalog) {
                setAppCatalog({ ...DEFAULT_APP_CATALOG_FALLBACK, ...appSettingsRes.data.appCatalog });
                localStorage.setItem("app_catalog", JSON.stringify({ ...DEFAULT_APP_CATALOG_FALLBACK, ...appSettingsRes.data.appCatalog }));
            }
        } catch (err) {
            console.error("Fout bij ophalen gebruikers en rollen:", err);
        }
    }, []);

    const handleSaveAppCatalog = async () => {
        setSavingCatalog(true);
        try {
            const res = await http.put("/auth/app-settings", { appCatalog });
            if (res.data?.appCatalog) {
                const updatedCat = res.data.appCatalog;
                setAppCatalog(updatedCat);
                localStorage.setItem("app_catalog", JSON.stringify(updatedCat));
                if (res.data?.pro_features) {
                    localStorage.setItem("pro_features", JSON.stringify(res.data.pro_features));
                }
                // Werk ook actieve admin-preview rechten direct bij met het nieuwe overkoepelende masker
                const currentPreviewRaw = localStorage.getItem("admin_preview_permissions");
                if (currentPreviewRaw) {
                    try {
                        const p = JSON.parse(currentPreviewRaw);
                        Object.keys(updatedCat).forEach((k) => {
                            if (updatedCat[k] === false) p[k] = false;
                        });
                        localStorage.setItem("admin_preview_permissions", JSON.stringify(p));
                    } catch {}
                }
                window.dispatchEvent(new Event("appCatalogUpdated"));
                window.dispatchEvent(new Event("adminPreviewChanged"));
            }
            await fetchUsersAndRoles();
            toast.success(res.data?.message || "App-beschikbaarheid opgeslagen!");
        } catch (err) {
            toast.error(err.response?.data?.message || "Kon app-beschikbaarheid niet opslaan.");
        } finally {
            setSavingCatalog(false);
        }
    };

    const handleTogglePublicLogin = async () => {
        const nextVal = !allowPublicLogin;
        setSavingPublicAccess(true);
        try {
            const res = await http.put("/auth/app-settings", { allowPublicLogin: nextVal });
            setAllowPublicLogin(Boolean(res.data?.allowPublicLogin));
            toast.success(res.data?.message || (nextVal ? "Inloggen voor gebruikers ingeschakeld." : "Inloggen voor gebruikers uitgeschakeld."));
        } catch (err) {
            toast.error(err.response?.data?.message || "Kon instelling niet opslaan.");
        } finally {
            setSavingPublicAccess(false);
        }
    };

    const handleTogglePublicRegister = async () => {
        const nextVal = !allowPublicRegister;
        setSavingPublicAccess(true);
        try {
            const res = await http.put("/auth/app-settings", { allowPublicRegister: nextVal });
            setAllowPublicRegister(Boolean(res.data?.allowPublicRegister));
            toast.success(res.data?.message || (nextVal ? "Nieuwe registraties ingeschakeld." : "Nieuwe registraties uitgeschakeld."));
        } catch (err) {
            toast.error(err.response?.data?.message || "Kon instelling niet opslaan.");
        } finally {
            setSavingPublicAccess(false);
        }
    };

    useEffect(() => {
        fetchUsersAndRoles();
    }, [fetchUsersAndRoles]);

    // Synchroniseer geselecteerde rol in het Rollen & Rechten tabblad
    useEffect(() => {
        const found = roles.find(r => r.role_key === selectedRoleForEdit) || roles[0];
        if (found) {
            setRoleEditName(found.role_name || "");
            setRoleEditDesc(found.description || "");
            setRoleEditIsActive(found.is_active !== false);
            setRoleEditPerms({
                ...DEFAULT_FALLBACK_ROLES[0].permissions,
                ...(found.permissions || {})
            });
        }
    }, [selectedRoleForEdit, roles]);

    // Luister naar externe wijzigingen van de preview-modus (bv. vanuit de balk bovenaan)
    useEffect(() => {
        const onPreviewChange = () => {
            setPreviewRoleKey(localStorage.getItem("admin_preview_role") || "");
        };
        window.addEventListener("adminPreviewChanged", onPreviewChange);
        return () => window.removeEventListener("adminPreviewChanged", onPreviewChange);
    }, []);

    const activatePreviewRole = (roleKey) => {
        if (!roleKey) {
            localStorage.removeItem("admin_preview_role");
            localStorage.removeItem("admin_preview_permissions");
            localStorage.removeItem("admin_preview_role_name");
            setPreviewRoleKey("");
            window.dispatchEvent(new Event("adminPreviewChanged"));
            toast.success("Teruggeschakeld naar je normale Beheerder-weergave!");
            return;
        }
        const roleObj = roles.find(r => r.role_key === roleKey) || DEFAULT_FALLBACK_ROLES[0];
        const maskedPerms = { ...(roleObj.permissions || {}) };
        Object.keys(appCatalog || {}).forEach((k) => {
            if (appCatalog[k] === false) maskedPerms[k] = false;
        });
        localStorage.setItem("admin_preview_role", roleObj.role_key);
        localStorage.setItem("admin_preview_role_name", roleObj.role_name);
        localStorage.setItem("admin_preview_permissions", JSON.stringify(maskedPerms));
        setPreviewRoleKey(roleObj.role_key);
        window.dispatchEvent(new Event("adminPreviewChanged"));
        toast.success(`Gebruikersweergave actief: je bekijkt de app nu als "${roleObj.role_name}"!`);
    };

    const handleRegisterUser = async (e) => {
        e.preventDefault();
        setRegMessage("");
        setRegError("");
        setLastInviteSummary(null);

        try {
            const response = await http.post("/auth/register", {
                username: regUsername,
                email: regEmail,
                password: regPassword,
                role: regRole,
                sendInviteEmail
            });
            setRegMessage(response.data.message);
            if (response.data.inviteSummary) {
                setLastInviteSummary(response.data.inviteSummary);
            }
            toast.success(`Account voor ${regUsername} aangemaakt!`);
            setRegUsername("");
            setRegEmail("");
            setRegPassword("");
            setRegRole("starter");
            fetchUsersAndRoles();
        } catch (err) {
            setRegError(err.response?.data?.message || "Fout bij het uitnodigen/aanmaken.");
        }
    };

    const handleCopyInvite = () => {
        if (!lastInviteSummary) return;
        const appUrl = window.location.origin;
        const text = `Hoi! Ik heb een persoonlijk account voor je aangemaakt op PortfolioVR (${appUrl}/login).\n\n👤 Gebruikersnaam: ${lastInviteSummary.username}\n🔑 Tijdelijk wachtwoord: ${lastInviteSummary.temporaryPassword}\n📧 Gekoppeld e-mailadres: ${lastInviteSummary.email}\n\nNa het inloggen kun je meteen je eigen wachtwoord kiezen!`;
        navigator.clipboard.writeText(text);
        toast.success("Uitnodigingstekst gekopieerd naar klembord!");
    };

    const openUserEditModal = (user) => {
        setSelectedUser(user);
        setEditRole(user.role || "starter");
        setEditIsActive(user.is_active !== false);
        setEditEmail(user.email || "");
        setEditNewPassword("");
    };

    const handleSaveUserAccess = async (e) => {
        e.preventDefault();
        if (!selectedUser) return;
        setSavingAccess(true);
        try {
            const payload = {
                role: editRole,
                is_active: editIsActive,
                email: editEmail
            };
            if (editNewPassword && editNewPassword.trim().length > 0) {
                payload.newPassword = editNewPassword.trim();
            }
            const res = await http.put(`/auth/users/${selectedUser.id}/access`, payload);
            toast.success(res.data.message || "Gebruiker bijgewerkt!");
            setSelectedUser(null);
            fetchUsersAndRoles();
        } catch (err) {
            toast.error(err.response?.data?.message || "Fout bij opslaan van gebruiker.");
        } finally {
            setSavingAccess(false);
        }
    };

    const handleQuickRoleChange = async (user, nextRoleKey) => {
        try {
            const res = await http.put(`/auth/users/${user.id}/role`, { role: nextRoleKey });
            toast.success(res.data.message || "Rol aangepast!");
            fetchUsersAndRoles();
        } catch (err) {
            toast.error(err.response?.data?.message || "Kon rol niet wijzigen.");
        }
    };

    const handleDeleteUser = async (user) => {
        if (Number(user.id) === 1) return;
        if (!window.confirm(`Weet je zeker dat je gebruiker "${user.username}" en al zijn/haar gekoppelde portfolio-data definitief wilt verwijderen?`)) {
            return;
        }
        try {
            const res = await http.delete(`/auth/users/${user.id}`);
            toast.success(res.data.message || "Gebruiker verwijderd.");
            if (selectedUser?.id === user.id) setSelectedUser(null);
            fetchUsersAndRoles();
        } catch (err) {
            toast.error(err.response?.data?.message || "Kon gebruiker niet verwijderen.");
        }
    };

    // Rollen opslaan / aanmaken / verwijderen
    const handleSaveRolePermissions = async (e) => {
        e.preventDefault();
        if (!selectedRoleForEdit || selectedRoleForEdit === "admin") return;
        setSavingRole(true);
        try {
            const res = await http.put(`/auth/roles/${selectedRoleForEdit}`, {
                role_name: roleEditName,
                description: roleEditDesc,
                is_active: roleEditIsActive,
                permissions: roleEditPerms
            });
            if (res.data?.pro_features) {
                localStorage.setItem("pro_features", JSON.stringify(res.data.pro_features));
                window.dispatchEvent(new Event("appCatalogUpdated"));
            }
            toast.success(res.data.message || "Rol en rechten opgeslagen!");
            await fetchUsersAndRoles();
            // Als deze rol momenteel in preview staat, werk de preview-rechten direct bij
            if (previewRoleKey === selectedRoleForEdit) {
                localStorage.setItem("admin_preview_permissions", JSON.stringify(roleEditPerms));
                localStorage.setItem("admin_preview_role_name", roleEditName);
                window.dispatchEvent(new Event("adminPreviewChanged"));
            }
        } catch (err) {
            toast.error(err.response?.data?.message || "Fout bij opslaan van rol.");
        } finally {
            setSavingRole(false);
        }
    };

    const handleCreateNewRole = async (e) => {
        e.preventDefault();
        if (!newRoleName.trim()) return;
        setSavingRole(true);
        try {
            const res = await http.post("/auth/roles", {
                role_name: newRoleName.trim(),
                description: newRoleDesc.trim(),
                permissions: newRolePerms
            });
            toast.success(res.data.message || "Nieuwe rol aangemaakt!");
            setShowNewRoleModal(false);
            setNewRoleName("");
            setNewRoleDesc("");
            await fetchUsersAndRoles();
        } catch (err) {
            toast.error(err.response?.data?.message || "Kon rol niet aanmaken.");
        } finally {
            setSavingRole(false);
        }
    };

    const handleDeleteRole = async (roleObj) => {
        if (roleObj.is_system) return;
        if (!window.confirm(`Weet je zeker dat je de rol "${roleObj.role_name}" wilt verwijderen? Gebruikers met deze rol worden overgezet naar Nieuwe Belegger.`)) {
            return;
        }
        try {
            const res = await http.delete(`/auth/roles/${roleObj.role_key}`);
            toast.success(res.data.message || "Rol verwijderd.");
            setSelectedRoleForEdit("starter");
            await fetchUsersAndRoles();
        } catch (err) {
            toast.error(err.response?.data?.message || "Kon rol niet verwijderen.");
        }
    };

    const handleGenerateSellAlerts = async () => {
        if (!window.confirm("Weet je zeker dat je alle verkoopsignalen opnieuw wilt genereren op basis van de huidige waardeverdelingen?")) {
            return;
        }
        setLoading(true);
        setMessage("");
        setError("");
        try {
            const response = await http.post("/calculations/generate-sell-alerts");
            setMessage(response.data.message);
        } catch (err) {
            setError(err.response?.data?.message || "Er is een fout opgetreden bij het genereren van de signalen.");
        } finally {
            setLoading(false);
        }
    };

    const isOnline = (lastLoginDate) => {
        if (!lastLoginDate) return false;
        const lastLogin = new Date(lastLoginDate);
        const now = new Date();
        return (now - lastLogin) < (2 * 60 * 60 * 1000);
    };

    const activeRoleObj = roles.find(r => r.role_key === selectedRoleForEdit) || roles[0];
    const selectedInviteRoleObj = roles.find(r => r.role_key === regRole) || roles[0];

    return (
        <div className="font-sans text-gray-900 w-full">
            {/* Twee-koloms indeling exact zoals bij Portfolio - Common (Links zijmenu zonder kader, Rechts inhoud) */}
            <div className="flex flex-col md:flex-row items-start gap-4 lg:gap-5 w-full -mt-1">
                {/* Linkse deel: Deeltabs Navigatie (Desktop) - Zonder kader, op achtergrond, sticky en intern scrollbaar */}
                <aside className="hidden md:flex flex-col w-52 lg:w-56 shrink-0 sticky top-14 h-[calc(100vh-4.8rem)] max-h-[calc(100vh-4.8rem)] justify-between -ml-1 lg:-ml-2 pb-1">
                    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-0.5 pr-1">
                        <div className="px-3 py-1 text-[11px] font-black uppercase tracking-wider text-gray-400">
                            Beheerpaneel
                        </div>
                        {ADMIN_TABS.map(tab => {
                            const isActive = activeTab === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => handleTabSelect(tab.id)}
                                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-sm transition-all text-left ${
                                        isActive
                                            ? "font-black text-blue-600 bg-blue-50/90 shadow-2xs"
                                            : "font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100/70"
                                    }`}
                                >
                                    <div className="flex items-center gap-2.5 truncate">
                                        <i className={`ph-fill ${tab.icon} text-lg ${isActive ? "text-blue-600" : "text-gray-400"}`}></i>
                                        <span className="truncate">{tab.label}</span>
                                    </div>
                                    {tab.id === "preview" && previewRoleKey && (
                                        <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0"></span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {/* Onderste vaste sectie in de zijbalk: Snelknop voor Gebruikersweergave (Preview) */}
                    <div className="shrink-0 mt-auto pt-2.5 border-t border-gray-200/80 space-y-2 pb-1">
                        <div className="px-1">
                            <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                                Live Weergave Testen
                            </span>
                            {previewRoleKey ? (
                                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                                    <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1.5">
                                        <i className="ph-fill ph-eye text-amber-600 text-sm"></i>
                                        <span className="truncate">
                                            {roles.find(r => r.role_key === previewRoleKey)?.role_name || previewRoleKey}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => activatePreviewRole("")}
                                        className="w-full py-1.5 px-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-black transition-all flex items-center justify-center gap-1.5 shadow-2xs"
                                    >
                                        <i className="ph-bold ph-arrow-counter-clockwise"></i>
                                        <span>Stop Weergave</span>
                                    </button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => activatePreviewRole("starter")}
                                    className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white rounded-xl text-xs font-black transition-all shadow-xs"
                                    title="Bekijk de app exact zoals een nieuwe gebruiker"
                                >
                                    <i className="ph-bold ph-eye text-sm"></i>
                                    <span>Bekijk als Gebruiker</span>
                                </button>
                            )}
                        </div>
                        <div className="text-[10px] text-gray-400 text-center font-medium">
                            👑 Hoofdbeheerder (User #1)
                        </div>
                    </div>
                </aside>

                {/* Mobiele Deeltabs Drawer (als ☰ geklikt is) */}
                {mobileDrawerOpen && (
                    <div className="md:hidden fixed top-14 bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 z-40 flex">
                        <div className="w-72 max-w-[85vw] bg-white h-full shadow-2xl flex flex-col p-4 z-40 animate-slide-in overflow-y-auto min-h-0 border-r border-gray-200">
                            <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-3 shrink-0">
                                <span className="font-black text-gray-900 text-base">Beheerpaneel</span>
                                <button
                                    type="button"
                                    onClick={() => setMobileDrawerOpen(false)}
                                    className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                                >
                                    <i className="ph-bold ph-x text-lg"></i>
                                </button>
                            </div>

                            <div className="space-y-1 shrink-0">
                                {ADMIN_TABS.map(tab => {
                                    const isActive = activeTab === tab.id;
                                    return (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            onClick={() => {
                                                handleTabSelect(tab.id);
                                                setMobileDrawerOpen(false);
                                            }}
                                            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm transition-all text-left ${
                                                isActive
                                                    ? "font-black text-blue-600 bg-blue-50/90 shadow-2xs"
                                                    : "font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-50"
                                            }`}
                                        >
                                            <i className={`ph-fill ${tab.icon} text-lg ${isActive ? "text-blue-600" : "text-gray-400"}`}></i>
                                            <span>{tab.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="mt-4 pt-3 border-t border-gray-100 space-y-2">
                                {previewRoleKey ? (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            activatePreviewRole("");
                                            setMobileDrawerOpen(false);
                                        }}
                                        className="w-full py-2.5 px-3 bg-amber-600 text-white rounded-xl text-xs font-black"
                                    >
                                        Stop Gebruikersweergave
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            activatePreviewRole("starter");
                                            setMobileDrawerOpen(false);
                                        }}
                                        className="w-full py-2.5 px-3 bg-indigo-600 text-white rounded-xl text-xs font-black"
                                    >
                                        👁️ Bekijk als Gebruiker
                                    </button>
                                )}
                            </div>
                        </div>
                        <div
                            className="flex-1 bg-black/40 backdrop-blur-xs cursor-pointer"
                            onClick={() => setMobileDrawerOpen(false)}
                        />
                    </div>
                )}

                {/* Rechtse deel: Inhoud van het geselecteerde Beheer-tabblad */}
                <div className="flex-1 min-w-0 w-full space-y-5 pb-10">
                    {/* Mobiele horizontale snelle tab-chips zodat je ook zonder ☰ snel kunt wisselen */}
                    <div className="md:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                        {ADMIN_TABS.map(tab => {
                            const isActive = activeTab === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => handleTabSelect(tab.id)}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition-all ${
                                        isActive
                                            ? "bg-blue-600 text-white shadow-2xs"
                                            : "bg-white text-gray-600 border border-gray-200"
                                    }`}
                                >
                                    <i className={`ph-fill ${tab.icon}`}></i>
                                    <span>{tab.label}</span>
                                </button>
                            );
                        })}
                    </div>

                    {/* Top Header Card met directe "Bekijk als Gebruiker" schakelaar */}
                    <div className="bg-white p-4 sm:p-5 rounded-2xl border border-gray-200/90 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div>
                            <div className="flex items-center gap-2">
                                <h1 className="text-xl sm:text-2xl font-black text-gray-900 flex items-center gap-2">
                                    <i className="ph-fill ph-shield-check text-blue-600"></i>
                                    <span>Beheerderspaneel</span>
                                </h1>
                                <span className="text-[11px] font-extrabold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                                    👑 Beheerder
                                </span>
                            </div>
                            <p className="text-xs text-gray-500 mt-0.5">
                                Beheer gebruikersaccounts, stel algemene rechten per rol in en test met één klik wat andere gebruikers zien.
                            </p>
                        </div>
                        {/* Aparte schakelaars: Gebruikers kunnen inloggen & Nieuwe registraties */}
                        <div className="flex flex-wrap items-center gap-2.5">
                            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border bg-slate-50/80 border-slate-200">
                                <div>
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-xs font-extrabold text-slate-900">Inloggen</span>
                                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${
                                            allowPublicLogin
                                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                : "bg-rose-50 text-rose-700 border-rose-200"
                                        }`}>
                                            {allowPublicLogin ? "Open" : "Enkel admins"}
                                        </span>
                                    </div>
                                    <p className="text-[10px] text-slate-500 mt-0.5">Bestaande gebruikers</p>
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={allowPublicLogin}
                                    disabled={savingPublicAccess}
                                    onClick={handleTogglePublicLogin}
                                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
                                        allowPublicLogin ? "bg-emerald-600" : "bg-slate-300"
                                    }`}
                                    title="Schakel inloggen voor reguliere gebruikers in of uit"
                                >
                                    <span
                                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                            allowPublicLogin ? "translate-x-5" : "translate-x-0"
                                        }`}
                                    />
                                </button>
                            </div>

                            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border bg-slate-50/80 border-slate-200">
                                <div>
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-xs font-extrabold text-slate-900">Registreren</span>
                                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${
                                            allowPublicRegister
                                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                : "bg-rose-50 text-rose-700 border-rose-200"
                                        }`}>
                                            {allowPublicRegister ? "Open" : "Gesloten"}
                                        </span>
                                    </div>
                                    <p className="text-[10px] text-slate-500 mt-0.5">Nieuwe accounts</p>
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={allowPublicRegister}
                                    disabled={savingPublicAccess}
                                    onClick={handleTogglePublicRegister}
                                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
                                        allowPublicRegister ? "bg-emerald-600" : "bg-slate-300"
                                    }`}
                                    title="Schakel nieuwe registraties in of uit"
                                >
                                    <span
                                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                            allowPublicRegister ? "translate-x-5" : "translate-x-0"
                                        }`}
                                    />
                                </button>
                            </div>
                        </div>

                        {/* Snelkiezer: Bekijk app als rol */}
                        <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200/80">
                            <span className="text-xs font-bold text-gray-700 flex items-center gap-1.5 px-1">
                                <i className="ph-fill ph-eye text-indigo-600 text-base"></i>
                                <span>Weergave testen:</span>
                            </span>
                            <select
                                value={previewRoleKey}
                                onChange={(e) => activatePreviewRole(e.target.value)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border outline-none transition-all cursor-pointer ${
                                    previewRoleKey
                                        ? "bg-amber-100 text-amber-950 border-amber-300 ring-2 ring-amber-400/30"
                                        : "bg-white text-gray-800 border-gray-300"
                                }`}
                            >
                                <option value="">👑 Normaal (Beheerder - Alles zichtbaar)</option>
                                {roles.filter(r => r.role_key !== "admin").map(r => (
                                    <option key={r.role_key} value={r.role_key}>
                                        👁️ Bekijk als: {r.role_name}
                                    </option>
                                ))}
                            </select>
                            {previewRoleKey && (
                                <button
                                    type="button"
                                    onClick={() => activatePreviewRole("")}
                                    className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold rounded-lg transition-colors"
                                >
                                    Reset
                                </button>
                            )}
                        </div>
                    </div>

                    {/* ========================================================= */}
                    {/* TAB 1: GEBRUIKERS & UITNODIGEN                            */}
                    {/* ========================================================= */}
                    {activeTab === "users" && (
                        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
                            {/* Linkerkolom (2/3): Gebruikerstabel */}
                            <div className="xl:col-span-2 bg-white p-5 rounded-2xl shadow-2xs border border-gray-200/90 flex flex-col justify-between">
                                <div>
                                    <div className="flex items-center justify-between mb-4">
                                        <div>
                                            <h3 className="text-base sm:text-lg font-black text-gray-900 flex items-center gap-2">
                                                <i className="ph-fill ph-users-three text-blue-600 text-xl"></i>
                                                <span>Geregistreerde Gebruikers</span>
                                            </h3>
                                            <p className="text-xs text-gray-500">
                                                Elke gebruiker heeft een volledig afgeschermd eigen portfolio. Rechten worden bepaald door de gekoppelde <strong>Rol</strong>.
                                            </p>
                                        </div>
                                        <span className="text-xs font-extrabold bg-gray-100 text-gray-700 px-3 py-1 rounded-full">
                                            {users.length} accounts
                                        </span>
                                    </div>

                                    <div className="overflow-x-auto">
                                        <table className="min-w-full divide-y divide-gray-200 text-left">
                                            <thead className="bg-slate-50">
                                                <tr>
                                                    <th className="px-3.5 py-3 text-[11px] font-black text-gray-500 uppercase">Gebruiker</th>
                                                    <th className="px-3.5 py-3 text-[11px] font-black text-gray-500 uppercase">Gekoppelde Rol</th>
                                                    <th className="px-3.5 py-3 text-[11px] font-black text-gray-500 uppercase">Zichtbare Pagina&apos;s</th>
                                                    <th className="px-3.5 py-3 text-[11px] font-black text-gray-500 uppercase">Status</th>
                                                    <th className="px-3.5 py-3 text-right text-[11px] font-black text-gray-500 uppercase">Actie</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                                {users.map(user => {
                                                    const isDeveloper = Number(user.id) === 1;
                                                    const perms = user.permissions || {};

                                                    return (
                                                        <tr key={user.id} className={`hover:bg-slate-50/80 transition-colors ${user.is_active === false ? "opacity-60 bg-rose-50/30" : ""}`}>
                                                            <td className="px-3.5 py-3">
                                                                <div className="flex items-center gap-2.5">
                                                                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-black text-xs ${
                                                                        isDeveloper ? "bg-amber-100 text-amber-800 border border-amber-300" : "bg-blue-50 text-blue-700 border border-blue-100"
                                                                    }`}>
                                                                        {isDeveloper ? "👑" : (user.username || "U").slice(0, 2).toUpperCase()}
                                                                    </div>
                                                                    <div>
                                                                        <div className="text-xs sm:text-sm font-bold text-gray-900 flex items-center gap-1.5">
                                                                            <span>{user.username}</span>
                                                                            <span className="text-[10px] font-mono text-gray-400">#{user.id}</span>
                                                                            {user.must_change_password && (
                                                                                <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded font-bold" title="Gebruiker heeft tijdelijk wachtwoord nog niet gewijzigd">
                                                                                    Tijdelijk WW
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <div className="text-[11px] text-gray-500">{user.email}</div>
                                                                    </div>
                                                                </div>
                                                            </td>

                                                            <td className="px-3.5 py-3">
                                                                {isDeveloper ? (
                                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-extrabold bg-amber-50 text-amber-900 border border-amber-200">
                                                                        👑 Hoofdbeheerder
                                                                    </span>
                                                                ) : (
                                                                    <select
                                                                        value={user.role || "starter"}
                                                                        onChange={(e) => handleQuickRoleChange(user, e.target.value)}
                                                                        className="px-2.5 py-1 text-xs font-bold bg-white border border-gray-300 rounded-lg text-gray-800 focus:ring-2 focus:ring-blue-500 outline-none cursor-pointer"
                                                                    >
                                                                        {roles.map(r => (
                                                                            <option key={r.role_key} value={r.role_key}>
                                                                                {r.role_name}
                                                                            </option>
                                                                        ))}
                                                                    </select>
                                                                )}
                                                            </td>

                                                            <td className="px-3.5 py-3">
                                                                <div className="flex flex-wrap gap-1 text-[10px]">
                                                                    {perms.canViewPortfolio && (
                                                                        <span className="bg-blue-50 text-blue-700 border border-blue-200 px-1.5 py-0.5 rounded font-bold">
                                                                            Portfolio
                                                                        </span>
                                                                    )}
                                                                    {(perms.canUseStockStrategy || perms.canUseEtfStrategy) && (
                                                                        <span className="bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded font-bold">
                                                                            Assistent
                                                                        </span>
                                                                    )}
                                                                    {perms.canViewStrategyBuilder && (
                                                                        <span className="bg-purple-50 text-purple-700 border border-purple-200 px-1.5 py-0.5 rounded font-bold">
                                                                            Strategie Builder
                                                                        </span>
                                                                    )}
                                                                    {perms.canViewAnalysis && (
                                                                        <span className="bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded font-bold">
                                                                            Analyse
                                                                        </span>
                                                                    )}
                                                                    {perms.canViewDashboard && (
                                                                        <span className="bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded font-bold">
                                                                            Dashboard
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>

                                                            <td className="px-3.5 py-3">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className={`w-2 h-2 rounded-full ${isOnline(user.last_login) ? "bg-green-500" : "bg-gray-300"}`}></span>
                                                                    {user.is_active === false ? (
                                                                        <span className="px-2 py-0.5 bg-rose-100 text-rose-800 rounded-full text-[11px] font-bold">
                                                                            Geblokkeerd
                                                                        </span>
                                                                    ) : (
                                                                        <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full text-[11px] font-bold">
                                                                            Actief
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </td>

                                                            <td className="px-3.5 py-3 text-right">
                                                                {isDeveloper ? (
                                                                    <span className="text-xs text-gray-400 italic">Vast</span>
                                                                ) : (
                                                                    <div className="flex items-center justify-end gap-1">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => openUserEditModal(user)}
                                                                            className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-lg transition-colors flex items-center gap-1"
                                                                            title="Accountgegevens of wachtwoord aanpassen"
                                                                        >
                                                                            <i className="ph-bold ph-pencil-simple"></i>
                                                                            <span>Bewerken</span>
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleDeleteUser(user)}
                                                                            className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                                                                            title="Gebruiker verwijderen"
                                                                        >
                                                                            <i className="ph-bold ph-trash text-sm"></i>
                                                                        </button>
                                                                    </div>
                                                                )}
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>

                                <div className="mt-5 p-3.5 bg-slate-50 text-slate-700 rounded-xl text-xs border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 font-bold text-slate-800">
                                        <i className="ph-fill ph-lock-key text-base text-emerald-600"></i>
                                        <span>100% Portfolio Isolatie actief:</span>
                                    </div>
                                    <span className="text-[11px] text-slate-600">
                                        Elke ingelogde gebruiker kan uitsluitend zijn eigen transacties en holdings zien (op basis van het versleutelde sessie-token).
                                    </span>
                                </div>
                            </div>

                            {/* Rechterkolom (1/3): Nieuw Account Aanmaken (simpel: enkel Rol selecteren!) */}
                            <div className="bg-white p-5 rounded-2xl shadow-2xs border border-gray-200/90">
                                <h3 className="text-base sm:text-lg font-black text-gray-900 mb-1 flex items-center gap-2">
                                    <i className="ph-fill ph-user-plus text-emerald-600 text-xl"></i>
                                    <span>Nieuw Account Aanmaken</span>
                                </h3>
                                <p className="text-xs text-gray-500 mb-4">
                                    Maak een account aan (bijv. voor je vriendin). Je kiest enkel een <strong>Rol</strong>; alle rechten worden automatisch door die rol bepaald.
                                </p>

                                <form onSubmit={handleRegisterUser} className="space-y-3.5">
                                    {regMessage && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold">{regMessage}</div>}
                                    {regError && <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-semibold">{regError}</div>}

                                    {lastInviteSummary && (
                                        <div className="p-3.5 bg-indigo-50/90 border border-indigo-200 rounded-xl space-y-2 text-xs">
                                            <div className="font-bold text-indigo-950 flex items-center justify-between gap-2">
                                                <span>🎟️ Gegevens voor {lastInviteSummary.username}</span>
                                                <button
                                                    type="button"
                                                    onClick={handleCopyInvite}
                                                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-[11px] flex items-center gap-1 shadow-2xs shrink-0"
                                                >
                                                    <i className="ph-bold ph-copy"></i>
                                                    <span>Kopieer tekst</span>
                                                </button>
                                            </div>
                                            <div className="text-indigo-900 space-y-0.5 font-mono text-[11px] bg-white/90 p-2.5 rounded-lg border border-indigo-100">
                                                <div>Gebruikersnaam: <strong>{lastInviteSummary.username}</strong></div>
                                                <div>E-mailadres: <strong>{lastInviteSummary.email}</strong></div>
                                                <div>Tijdelijk wachtwoord: <strong>{lastInviteSummary.temporaryPassword}</strong></div>
                                                <div>Rol: <strong>{lastInviteSummary.role_name || lastInviteSummary.role}</strong></div>
                                            </div>
                                            <p className="text-[11px] text-indigo-700">
                                                💡 Bij de eerste keer inloggen krijgt {lastInviteSummary.username} direct een melding om zelf een nieuw wachtwoord te kiezen.
                                            </p>
                                        </div>
                                    )}

                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Gebruikersnaam</label>
                                        <input
                                            type="text"
                                            required
                                            placeholder="Bijv. voornaam vriendin"
                                            value={regUsername}
                                            onChange={(e) => setRegUsername(e.target.value)}
                                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">E-mailadres</label>
                                        <input
                                            type="email"
                                            required
                                            placeholder="naam@gmail.com"
                                            value={regEmail}
                                            onChange={(e) => setRegEmail(e.target.value)}
                                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                                            Gebruikersrol
                                        </label>
                                        <select
                                            value={regRole}
                                            onChange={(e) => setRegRole(e.target.value)}
                                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none font-bold text-gray-900 bg-white"
                                        >
                                            {roles.map(r => (
                                                <option key={r.role_key} value={r.role_key}>
                                                    {r.role_name}
                                                </option>
                                            ))}
                                        </select>
                                        {selectedInviteRoleObj && (
                                            <div className="mt-1.5 p-2.5 rounded-xl bg-gray-50 border border-gray-200 text-[11px] text-gray-600 space-y-1">
                                                <div className="font-semibold text-gray-800">{selectedInviteRoleObj.description}</div>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedRoleForEdit(selectedInviteRoleObj.role_key);
                                                        handleTabSelect("roles");
                                                    }}
                                                    className="text-blue-600 hover:underline font-bold inline-flex items-center gap-1"
                                                >
                                                    <span>Rechten van deze rol bekijken/aanpassen →</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                                            Tijdelijk Wachtwoord <span className="text-gray-400 font-normal lowercase">(leeg = automatisch aanmaken)</span>
                                        </label>
                                        <input
                                            type="text"
                                            value={regPassword}
                                            onChange={(e) => setRegPassword(e.target.value)}
                                            className="w-full px-3 py-2 text-sm border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                                            placeholder="Automatisch wachtwoord genereren..."
                                        />
                                    </div>

                                    <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer pt-1">
                                        <input
                                            type="checkbox"
                                            checked={sendInviteEmail}
                                            onChange={(e) => setSendInviteEmail(e.target.checked)}
                                            className="w-4 h-4 text-blue-600 rounded border-gray-300"
                                        />
                                        <span>Stuur ook automatisch per e-mail (indien mailserver actief)</span>
                                    </label>

                                    <button
                                        type="submit"
                                        className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold py-2.5 rounded-xl transition-all shadow-sm text-sm flex items-center justify-center gap-2"
                                    >
                                        <i className="ph-bold ph-user-plus"></i>
                                        <span>Account Aanmaken</span>
                                    </button>
                                </form>
                            </div>
                        </div>
                    )}

                    {/* ========================================================= */}
                    {/* TAB 2: ROLLEN & RECHTEN BEHEREN                           */}
                    {/* ========================================================= */}
                    {activeTab === "roles" && (
                        <div className="space-y-4">
                            {/* Schakelaar tussen Niveau 1 (App-beschikbaarheid) en Niveau 2 (Rollen & Privileges) */}
                            <div className="bg-white p-2 rounded-2xl border border-slate-200 shadow-2xs flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setRolesSubView("catalog")}
                                    className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
                                        rolesSubView === "catalog"
                                            ? "bg-emerald-600 text-white shadow-xs"
                                            : "text-slate-600 hover:bg-slate-100"
                                    }`}
                                >
                                    <i className="ph-fill ph-globe-hemisphere-west text-base"></i>
                                    <span>1. App-beschikbaarheid (Publiek vs. Enkel Admin)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setRolesSubView("roles")}
                                    className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
                                        rolesSubView === "roles"
                                            ? "bg-emerald-600 text-white shadow-xs"
                                            : "text-slate-600 hover:bg-slate-100"
                                    }`}
                                >
                                    <i className="ph-fill ph-shield-check text-base"></i>
                                    <span>2. Rollen &amp; Privileges per Abonnement</span>
                                </button>
                            </div>

                            {/* NIVEAU 1: APP-BESCHIKBAARHEID (WELKE TABBLADEN/DEELTABBLADEN/FUNCTIES MOGEN IN DE APP?) */}
                            {rolesSubView === "catalog" && (
                                <div className="bg-white p-5 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-5">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                                        <div>
                                            <h3 className="text-lg font-extrabold text-slate-900">
                                                App-beschikbaarheid (Zichtbaar in de app vs. Enkel Admin)
                                            </h3>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                                Vink aan welke tabbladen, deeltabbladen en functies klaar zijn voor gebruikers. Alles wat <strong>uit</strong> staat blijft 100% zichtbaar voor jou als Admin, maar verdwijnt uit de rollen en uit de app voor alle andere gebruikers.
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={savingCatalog}
                                            onClick={handleSaveAppCatalog}
                                            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold rounded-xl shadow-sm transition-all shrink-0 disabled:opacity-50"
                                        >
                                            {savingCatalog ? "Opslaan..." : "Beschikbaarheid Opslaan"}
                                        </button>
                                    </div>

                                    <div className="space-y-3">
                                        {PRIVILEGE_TREE.map(tab => {
                                            const tabEnabled = Boolean(appCatalog[tab.key]);
                                            return (
                                                <div key={tab.key} className={`rounded-2xl border overflow-hidden ${tabEnabled ? "border-emerald-200 bg-white" : "border-slate-200 bg-slate-50/70"}`}>
                                                    <label className="flex items-center justify-between p-3.5 cursor-pointer hover:bg-slate-50/80">
                                                        <div className="flex items-start gap-3">
                                                            <input
                                                                type="checkbox"
                                                                checked={tabEnabled}
                                                                onChange={() => setAppCatalog(prev => ({ ...prev, [tab.key]: !prev[tab.key] }))}
                                                                className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-slate-300"
                                                            />
                                                            <div>
                                                                <div className="text-sm font-extrabold text-slate-900 flex items-center gap-2 flex-wrap">
                                                                    <i className={`ph-fill ${tab.icon} text-base ${tabEnabled ? "text-emerald-600" : "text-slate-400"}`}></i>
                                                                    <span>{tab.label}</span>
                                                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${tabEnabled ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-200 text-slate-600"}`}>
                                                                        {tabEnabled ? "In de app" : "Enkel Admin"}
                                                                    </span>
                                                                </div>
                                                                <div className="text-xs text-slate-500 mt-0.5">{tab.desc}</div>
                                                            </div>
                                                        </div>
                                                    </label>

                                                    {tab.children.length > 0 && (
                                                        <div className="pl-8 pr-3.5 pb-3 pt-1 space-y-1.5 border-t border-slate-100 bg-slate-50/40">
                                                            {tab.children.map(child => {
                                                                const childEnabled = Boolean(appCatalog[child.key]);
                                                                return (
                                                                    <label
                                                                        key={child.key}
                                                                        className={`flex items-center justify-between p-2.5 rounded-xl border cursor-pointer transition-colors ${
                                                                            childEnabled ? "bg-white border-slate-200" : "bg-slate-100/60 border-transparent"
                                                                        }`}
                                                                    >
                                                                        <div className="flex items-start gap-2.5">
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={childEnabled}
                                                                                onChange={() => setAppCatalog(prev => ({ ...prev, [child.key]: !prev[child.key] }))}
                                                                                className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-slate-300"
                                                                            />
                                                                            <div>
                                                                                <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                                                                                    <i className={`ph-fill ${child.icon} text-sm ${childEnabled ? "text-emerald-600" : "text-slate-400"}`}></i>
                                                                                    <span>{child.label}</span>
                                                                                    <span className="text-[9px] uppercase font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                                                                        {child.type === "subtab" ? "Deeltab" : "Functie"}
                                                                                    </span>
                                                                                </div>
                                                                                <div className="text-[11px] text-slate-500">{child.desc}</div>
                                                                            </div>
                                                                        </div>
                                                                        <span className={`text-[10px] font-bold shrink-0 ${childEnabled ? "text-emerald-700" : "text-slate-400"}`}>
                                                                            {childEnabled ? "In de app" : "Enkel Admin"}
                                                                        </span>
                                                                    </label>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* NIVEAU 2: ROLLEN & PRIVILEGES (TOONT ENKEL ONDERDELEN DIE IN NIVEAU 1 AAN STAAN!) */}
                            {rolesSubView === "roles" && (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                            {/* Linkerkolom: Lijst van rollen + Nieuwe Rol knop */}
                            <div className="bg-white p-5 rounded-2xl shadow-2xs border border-gray-200/90 space-y-4">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <h3 className="text-base font-black text-gray-900">Gebruikersrollen</h3>
                                        <p className="text-xs text-gray-500">
                                            Iedereen met dezelfde rol krijgt automatisch dezelfde rechten.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setNewRoleName("");
                                            setNewRoleDesc("");
                                            setNewRolePerms(DEFAULT_FALLBACK_ROLES[0].permissions);
                                            setShowNewRoleModal(true);
                                        }}
                                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold rounded-xl shadow-2xs flex items-center gap-1"
                                    >
                                        <i className="ph-bold ph-plus"></i>
                                        <span>Nieuwe Rol</span>
                                    </button>
                                </div>

                                <div className="space-y-2">
                                    {roles.map(role => {
                                        const isSelected = selectedRoleForEdit === role.role_key;
                                        const isRoleInactive = role.is_active === false;
                                        return (
                                            <div
                                                key={role.role_key}
                                                onClick={() => setSelectedRoleForEdit(role.role_key)}
                                                className={`p-3.5 rounded-xl border cursor-pointer transition-all ${
                                                    isSelected
                                                        ? "border-emerald-600 bg-emerald-50/50 ring-2 ring-emerald-500/20"
                                                        : "border-gray-200 hover:border-gray-300 bg-white"
                                                } ${isRoleInactive ? "opacity-75" : ""}`}
                                            >
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span className="font-black text-xs sm:text-sm text-gray-900">
                                                            {role.role_name}
                                                        </span>
                                                        {isRoleInactive && (
                                                            <span className="text-[9px] font-extrabold uppercase bg-slate-200 text-slate-600 px-1.5 py-0.5 rounded-full">
                                                                Non-actief
                                                            </span>
                                                        )}
                                                    </div>
                                                    <span className="text-[10px] font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full shrink-0">
                                                        {role.user_count || 0} gebruiker(s)
                                                    </span>
                                                </div>
                                                <p className="text-[11px] text-gray-500 mt-1 line-clamp-2">
                                                    {role.description}
                                                </p>
                                                <div className="mt-2.5 flex items-center justify-between">
                                                    <span className="text-[10px] font-mono text-gray-400">
                                                        Sleutel: {role.role_key}
                                                    </span>
                                                    {role.role_key !== "admin" && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                activatePreviewRole(role.role_key);
                                                            }}
                                                            className="text-[11px] font-extrabold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                                                        >
                                                            <i className="ph-bold ph-eye"></i>
                                                            <span>Test weergave</span>
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Rechterkolom (2/3): GeoDynamics-stijl Rolbeheer (Eigenschappen / Privileges / Gebruikers) */}
                            <div className="lg:col-span-2 bg-white p-5 rounded-2xl shadow-2xs border border-gray-200/90">
                                {activeRoleObj && (
                                    <form onSubmit={handleSaveRolePermissions} className="space-y-4">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
                                            <div>
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <h3 className="text-lg font-black text-gray-900">
                                                        {activeRoleObj.role_name}
                                                    </h3>
                                                    {activeRoleObj.is_system && (
                                                        <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                                                            Systeemrol
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-xs text-gray-500 mt-0.5">
                                                    Wijzigingen gelden direct voor alle gebruikers met deze rol (inclusief bij abonnement-downgrade).
                                                </p>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                {activeRoleObj.role_key !== "admin" && (
                                                    <button
                                                        type="button"
                                                        onClick={() => activatePreviewRole(activeRoleObj.role_key)}
                                                        className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-extrabold flex items-center gap-1.5"
                                                    >
                                                        <i className="ph-bold ph-eye"></i>
                                                        <span>Bekijk als deze rol</span>
                                                    </button>
                                                )}
                                                {!activeRoleObj.is_system && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteRole(activeRoleObj)}
                                                        className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-extrabold flex items-center gap-1"
                                                    >
                                                        <i className="ph-bold ph-trash"></i>
                                                        <span>Verwijder</span>
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* GeoDynamics-stijl sub-tabs: Eigenschappen | Privileges | Gebruikers */}
                                        <div className="flex items-center gap-1 border-b border-gray-200 pb-2 overflow-x-auto">
                                            {[
                                                { id: "eigenschappen", label: "Eigenschappen", icon: "ph-sliders-horizontal" },
                                                { id: "privileges", label: "Privileges", icon: "ph-check-square-offset" },
                                                { id: "gebruikers", label: `Gebruikers (${users.filter(u => u.role === activeRoleObj.role_key).length})`, icon: "ph-users" }
                                            ].map(sub => (
                                                <button
                                                    key={sub.id}
                                                    type="button"
                                                    onClick={() => setRoleDetailTab(sub.id)}
                                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-all ${
                                                        roleDetailTab === sub.id
                                                            ? "bg-blue-600 text-white shadow-2xs"
                                                            : "text-gray-600 hover:bg-gray-100"
                                                    }`}
                                                >
                                                    <i className={`ph-bold ${sub.icon}`}></i>
                                                    <span>{sub.label}</span>
                                                </button>
                                            ))}
                                        </div>

                                        {/* SUB-TAB 1: EIGENSCHAPPEN */}
                                        {roleDetailTab === "eigenschappen" && (
                                            <div className="space-y-4 pt-1">
                                                <div>
                                                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Naam van de rol</label>
                                                    <input
                                                        type="text"
                                                        disabled={activeRoleObj.role_key === "admin"}
                                                        value={roleEditName}
                                                        onChange={(e) => setRoleEditName(e.target.value)}
                                                        className="w-full px-3 py-2 text-xs sm:text-sm font-bold border border-gray-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Beschrijving</label>
                                                    <textarea
                                                        rows={3}
                                                        disabled={activeRoleObj.role_key === "admin"}
                                                        value={roleEditDesc}
                                                        onChange={(e) => setRoleEditDesc(e.target.value)}
                                                        className="w-full px-3 py-2 text-xs sm:text-sm border border-gray-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                                                    />
                                                </div>
                                                <div className="text-xs text-gray-500 bg-gray-50 p-3 rounded-xl border border-gray-200">
                                                    <strong>Systeem-sleutel:</strong> <code className="font-mono text-gray-800">{activeRoleObj.role_key}</code>
                                                </div>

                                                {/* Actief / Non-actief schakelaar voor abonnementsrollen zoals Premium */}
                                                {activeRoleObj.role_key !== "admin" && activeRoleObj.role_key !== "free" && (
                                                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/80 flex items-center justify-between gap-4">
                                                        <div>
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-xs font-extrabold text-slate-900">
                                                                    Status van deze rol
                                                                </span>
                                                                <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                                                                    roleEditIsActive
                                                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                                        : "bg-slate-200 text-slate-600 border-slate-300"
                                                                }`}>
                                                                    {roleEditIsActive ? "Actief" : "Non-actief"}
                                                                </span>
                                                            </div>
                                                            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                                                                Zet deze rol op <strong>Non-actief</strong> zolang dit abonnement nog niet bestaat (bv. tijdens de gratis bèta). Gratis gebruikers zien dan géén vergrendelde PRO-slotjes of PRO-deeltabs meer voor deze rol.
                                                            </p>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            role="switch"
                                                            aria-checked={roleEditIsActive}
                                                            onClick={() => setRoleEditIsActive(prev => !prev)}
                                                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                                                                roleEditIsActive ? "bg-emerald-600" : "bg-slate-300"
                                                            }`}
                                                        >
                                                            <span
                                                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                                                                    roleEditIsActive ? "translate-x-5" : "translate-x-0"
                                                                }`}
                                                            />
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {/* SUB-TAB 2: PRIVILEGES (MET ZOEKVELD & CATEGORIEËN) */}
                                        {roleDetailTab === "privileges" && (
                                            <div className="space-y-4">
                                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                                    <div className="relative flex-1">
                                                        <i className="ph-bold ph-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm"></i>
                                                        <input
                                                            type="text"
                                                            value={privilegeSearch}
                                                            onChange={(e) => setPrivilegeSearch(e.target.value)}
                                                            placeholder="Zoek privilege (bv. Fiscus, API, Budget, Groei)..."
                                                            className="w-full pl-9 pr-3 py-2 text-xs border border-gray-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
                                                        />
                                                    </div>
                                                    {activeRoleObj.role_key !== "admin" && (
                                                        <div className="flex items-center gap-2 shrink-0">
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    const allOn = {};
                                                                    PERMISSION_ITEMS.forEach(i => { allOn[i.key] = true; });
                                                                    setRoleEditPerms(allOn);
                                                                }}
                                                                className="px-2.5 py-1.5 text-[11px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg"
                                                            >
                                                                Alles aan
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    const allOff = {};
                                                                    PERMISSION_ITEMS.forEach(i => { allOff[i.key] = false; });
                                                                    setRoleEditPerms(allOff);
                                                                }}
                                                                className="px-2.5 py-1.5 text-[11px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg"
                                                            >
                                                                Alles uit
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Hiërarchische Privileges-boom: toont enkel onderdelen die in Stap 1 (App-beschikbaarheid) aan staan! */}
                                                {PRIVILEGE_TREE.filter(tab => activeRoleObj.role_key === "admin" || appCatalog[tab.key]).map(tab => {
                                                    const visibleChildren = tab.children.filter(child =>
                                                        (activeRoleObj.role_key === "admin" || appCatalog[child.key]) &&
                                                        (!privilegeSearch.trim() ||
                                                            child.label.toLowerCase().includes(privilegeSearch.toLowerCase()) ||
                                                            child.desc.toLowerCase().includes(privilegeSearch.toLowerCase()) ||
                                                            tab.label.toLowerCase().includes(privilegeSearch.toLowerCase()))
                                                    );
                                                    const tabMatches = !privilegeSearch.trim() ||
                                                        tab.label.toLowerCase().includes(privilegeSearch.toLowerCase()) ||
                                                        tab.desc.toLowerCase().includes(privilegeSearch.toLowerCase()) ||
                                                        visibleChildren.length > 0;
                                                    if (!tabMatches) return null;

                                                    const tabChecked = activeRoleObj.role_key === "admin" ? true : !!roleEditPerms[tab.key];
                                                    return (
                                                        <div key={tab.key} className="rounded-xl border border-slate-200 overflow-hidden bg-white">
                                                            {/* Hoofdtabblad */}
                                                            <label className={`flex items-center justify-between p-3 cursor-pointer ${tabChecked ? "bg-emerald-50/40" : "bg-slate-50/70"} hover:bg-slate-50`}>
                                                                <div className="flex items-start gap-3 pr-3">
                                                                    <input
                                                                        type="checkbox"
                                                                        disabled={activeRoleObj.role_key === "admin"}
                                                                        checked={tabChecked}
                                                                        onChange={() =>
                                                                            setRoleEditPerms(prev => ({
                                                                                ...prev,
                                                                                [tab.key]: !prev[tab.key]
                                                                            }))
                                                                        }
                                                                        className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 shrink-0"
                                                                    />
                                                                    <div>
                                                                        <div className="text-xs sm:text-sm font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                                                                            <i className={`ph-fill ${tab.icon} text-base ${tabChecked ? "text-emerald-600" : "text-slate-400"}`}></i>
                                                                            <span>{tab.label}</span>
                                                                            <span className="text-[9px] uppercase font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                                                                Hoofdtab
                                                                            </span>
                                                                        </div>
                                                                        <div className="text-[11px] text-slate-500">{tab.desc}</div>
                                                                    </div>
                                                                </div>
                                                            </label>

                                                            {/* Deeltabbladen & Functies direct ingesprongen onder dit Hoofdtabblad */}
                                                            {visibleChildren.length > 0 && (
                                                                <div className="pl-8 pr-3 py-2 space-y-1 border-t border-slate-100 bg-slate-50/40">
                                                                    {visibleChildren.map(child => {
                                                                        const childChecked = activeRoleObj.role_key === "admin" ? true : !!roleEditPerms[child.key];
                                                                        return (
                                                                            <label
                                                                                key={child.key}
                                                                                className={`flex items-center justify-between p-2.5 rounded-lg cursor-pointer transition-colors ${
                                                                                    childChecked ? "bg-white border border-slate-200/80" : "hover:bg-white/60"
                                                                                }`}
                                                                            >
                                                                                <div className="flex items-start gap-2.5 pr-3">
                                                                                    <input
                                                                                        type="checkbox"
                                                                                        disabled={activeRoleObj.role_key === "admin"}
                                                                                        checked={childChecked}
                                                                                        onChange={() =>
                                                                                            setRoleEditPerms(prev => ({
                                                                                                ...prev,
                                                                                                [child.key]: !prev[child.key]
                                                                                            }))
                                                                                        }
                                                                                        className="w-4 h-4 mt-0.5 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 shrink-0"
                                                                                    />
                                                                                    <div>
                                                                                        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                                                                                            <i className={`ph-fill ${child.icon} text-sm ${childChecked ? "text-emerald-600" : "text-slate-400"}`}></i>
                                                                                            <span>{child.label}</span>
                                                                                            <span className="text-[9px] uppercase font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                                                                                {child.type === "subtab" ? "Deeltab" : "Functie"}
                                                                                            </span>
                                                                                        </div>
                                                                                        <div className="text-[11px] text-slate-500 leading-snug">{child.desc}</div>
                                                                                    </div>
                                                                                </div>
                                                                            </label>
                                                                        );
                                                                    })}
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}

                                        {/* SUB-TAB 3: GEBRUIKERS MET DEZE ROL */}
                                        {roleDetailTab === "gebruikers" && (
                                            <div className="space-y-4 pt-1">
                                                {activeRoleObj.role_key !== "admin" && (
                                                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-3 bg-gray-50 rounded-xl border border-gray-200">
                                                        <select
                                                            value={assignUserIdToRole}
                                                            onChange={(e) => setAssignUserIdToRole(e.target.value)}
                                                            className="flex-1 px-3 py-2 text-xs bg-white border border-gray-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
                                                        >
                                                            <option value="">Kies een gebruiker om toe te wijzen aan deze rol...</option>
                                                            {users
                                                                .filter(u => u.id !== 1 && u.role !== activeRoleObj.role_key)
                                                                .map(u => (
                                                                    <option key={u.id} value={u.id}>
                                                                        {u.username} ({u.email || "geen e-mail"}) — nu: {u.role_name || u.role}
                                                                    </option>
                                                                ))}
                                                        </select>
                                                        <button
                                                            type="button"
                                                            disabled={!assignUserIdToRole}
                                                            onClick={async () => {
                                                                if (!assignUserIdToRole) return;
                                                                try {
                                                                    await http.put(`/auth/users/${assignUserIdToRole}/role`, { role: activeRoleObj.role_key });
                                                                    toast.success("Gebruiker toegewezen aan deze rol!");
                                                                    setAssignUserIdToRole("");
                                                                    fetchUsersAndRoles();
                                                                } catch (err) {
                                                                    toast.error(err.response?.data?.message || "Kon rol niet wijzigen.");
                                                                }
                                                            }}
                                                            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold rounded-xl disabled:opacity-40 shrink-0"
                                                        >
                                                            + Toevoegen aan rol
                                                        </button>
                                                    </div>
                                                )}

                                                <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
                                                    {users.filter(u => u.role === activeRoleObj.role_key).length === 0 ? (
                                                        <div className="p-6 text-center text-xs text-gray-500">
                                                            Nog geen gebruikers met deze rol.
                                                        </div>
                                                    ) : (
                                                        users
                                                            .filter(u => u.role === activeRoleObj.role_key)
                                                            .map(u => (
                                                                <div key={u.id} className="p-3.5 flex items-center justify-between gap-3 bg-white hover:bg-gray-50/70">
                                                                    <div className="min-w-0">
                                                                        <div className="text-xs sm:text-sm font-bold text-gray-900 truncate flex items-center gap-2">
                                                                            <span>{u.username}</span>
                                                                            <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${u.is_active ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
                                                                                {u.is_active ? "Actief" : "Geblokkeerd"}
                                                                            </span>
                                                                        </div>
                                                                        <div className="text-[11px] text-gray-500 truncate">
                                                                            {u.email || "Geen e-mail"} • {u.tx_count || 0} transacties
                                                                        </div>
                                                                    </div>
                                                                    {u.id !== 1 && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => openUserEditModal(u)}
                                                                            className="px-3 py-1.5 text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg shrink-0"
                                                                        >
                                                                            Beheren
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            ))
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {activeRoleObj.role_key !== "admin" && roleDetailTab !== "gebruikers" && (
                                            <div className="flex items-center justify-end gap-3 pt-2 border-t border-gray-100">
                                                <button
                                                    type="submit"
                                                    disabled={savingRole}
                                                    className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold rounded-xl shadow-sm transition-all flex items-center gap-2 disabled:opacity-50"
                                                >
                                                    <i className="ph-bold ph-floppy-disk"></i>
                                                    <span>{savingRole ? "Opslaan..." : `Wijzigingen voor "${roleEditName}" Opslaan`}</span>
                                                </button>
                                            </div>
                                        )}
                                    </form>
                                )}
                            </div>
                        </div>
                            )}
                        </div>
                    )}

                    {/* ========================================================= */}
                    {/* TAB 3: GEBRUIKERSWEERGAVE TESTEN ("BEKIJK ALS GEBRUIKER") */}
                    {/* ========================================================= */}
                    {activeTab === "preview" && (
                        <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-2xs border border-gray-200/90 space-y-5">
                            <div>
                                <h3 className="text-lg font-black text-gray-900 flex items-center gap-2">
                                    <i className="ph-fill ph-eye text-indigo-600 text-xl"></i>
                                    <span>Gebruikersweergave Testen (&ldquo;Bekijk als Gebruiker&rdquo;)</span>
                                </h3>
                                <p className="text-xs text-gray-500 mt-1 max-w-2xl">
                                    Schakel hieronder met één klik over naar de weergave van een specifieke rol. Je ziet de hele applicatie (navigatiebalk, tabbladen, grafieken en formulieren) exact zoals een gebruiker met die rol dat ziet. Het <strong>Beheerderspaneel</strong> blijft voor jou altijd bereikbaar zodat je de weergave weer kunt uitzetten.
                                </p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                {roles.filter(r => r.role_key !== "admin").map(role => {
                                    const isCurrentPreview = previewRoleKey === role.role_key;
                                    const perms = role.permissions || {};
                                    return (
                                        <div
                                            key={role.role_key}
                                            className={`p-4 rounded-2xl border flex flex-col justify-between transition-all ${
                                                isCurrentPreview
                                                    ? "border-amber-500 bg-amber-50/60 ring-2 ring-amber-400/30"
                                                    : "border-gray-200 bg-white hover:border-blue-300"
                                            }`}
                                        >
                                            <div className="space-y-2">
                                                <div className="flex items-center justify-between">
                                                    <span className="font-black text-sm text-gray-900">{role.role_name}</span>
                                                    {isCurrentPreview && (
                                                        <span className="text-[10px] font-black uppercase bg-amber-500 text-white px-2 py-0.5 rounded-full">
                                                            Nu Actief
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-xs text-gray-500 leading-relaxed">{role.description}</p>
                                                <div className="pt-2 flex flex-wrap gap-1 text-[10px]">
                                                    <span className={`px-2 py-0.5 rounded font-bold ${perms.canViewPortfolio ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-400 line-through"}`}>
                                                        Portfolio
                                                    </span>
                                                    <span className={`px-2 py-0.5 rounded font-bold ${perms.canViewStrategyBuilder ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-400 line-through"}`}>
                                                        Strategie Builder
                                                    </span>
                                                    <span className={`px-2 py-0.5 rounded font-bold ${perms.canViewAnalysis ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-400 line-through"}`}>
                                                        Analyse
                                                    </span>
                                                    <span className={`px-2 py-0.5 rounded font-bold ${perms.canViewDashboard ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-400 line-through"}`}>
                                                        Dashboard
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="mt-4 pt-3 border-t border-gray-100">
                                                {isCurrentPreview ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => activatePreviewRole("")}
                                                        className="w-full py-2 px-3 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-extrabold transition-colors"
                                                    >
                                                        Weergave Uitzetten (Terug naar Admin)
                                                    </button>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => activatePreviewRole(role.role_key)}
                                                        className="w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5"
                                                    >
                                                        <i className="ph-bold ph-eye"></i>
                                                        <span>Activeer deze Weergave</span>
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* ========================================================= */}
                    {/* TAB 4: AANDELEN DATABASE                                  */}
                    {/* ========================================================= */}
                    {activeTab === "stocks" && (
                        <div className="bg-white p-5 rounded-2xl shadow-2xs border border-gray-200/90 space-y-4">
                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-gray-100 pb-4">
                                <div>
                                    <h3 className="text-base sm:text-lg font-black text-gray-900">Aandelen, ETF &amp; Crypto Database</h3>
                                    <p className="text-xs text-gray-500">
                                        Alle gekende instrumenten in de centrale catalogus. Wanneer een gebruiker een onbekend aandeel toevoegt in zijn portfolio, wordt deze automatisch via Yahoo Finance opgezocht en hier toegevoegd (zonder jouw persoonlijke Watchlist te vervuilen).
                                    </p>
                                </div>
                                <AddStockForm />
                            </div>
                            <StocksManagementTable />
                        </div>
                    )}

                    {/* ========================================================= */}
                    {/* TAB 5: BROKERS & BEURZEN                                  */}
                    {/* ========================================================= */}
                    {activeTab === "brokers" && (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                            <div className="bg-white p-5 rounded-2xl shadow-2xs border border-gray-200/90">
                                <BrokersTable />
                            </div>
                            <div className="bg-white p-5 rounded-2xl shadow-2xs border border-gray-200/90">
                                <StockExchangeTable />
                            </div>
                        </div>
                    )}

                    {/* ========================================================= */}
                    {/* TAB 6: SYSTEEMACTIES                                      */}
                    {/* ========================================================= */}
                    {activeTab === "system" && (
                        <div className="bg-red-50 p-5 rounded-2xl shadow-2xs border border-red-200 space-y-4">
                            <h3 className="text-base sm:text-lg font-black text-red-900">Geavanceerde Systeemacties</h3>
                            <div className="bg-white p-5 rounded-xl border border-red-100 flex flex-col md:flex-row justify-between items-center gap-4">
                                <div className="flex-1">
                                    <h4 className="font-bold text-gray-900 text-sm">Verkoopsignalen Genereren (Historie)</h4>
                                    <p className="text-xs text-gray-600 mt-1">
                                        Loopt door de volledige historie van alle aandelenberekeningen. Als de waardeverdeling van een kwartaal lager is dan het voorgaande kwartaal, wordt er een verkoopsignaal aangemaakt.
                                    </p>
                                </div>
                                <button
                                    onClick={handleGenerateSellAlerts}
                                    disabled={loading}
                                    className="whitespace-nowrap px-4 py-2 bg-red-600 text-white text-xs font-extrabold rounded-xl shadow-sm hover:bg-red-700 disabled:opacity-50 transition-colors"
                                >
                                    {loading ? "Bezig met genereren..." : "Genereer Signalen"}
                                </button>
                            </div>
                            {message && <div className="p-3 bg-green-100 text-green-800 rounded-xl text-xs font-bold">{message}</div>}
                            {error && <div className="p-3 bg-red-200 text-red-900 rounded-xl text-xs font-bold">{error}</div>}
                        </div>
                    )}
                </div>
            </div>

            {/* Modal: Gebruiker Bewerken (Enkel Rol, Status, E-mail en Wachtwoord Reset) */}
            {selectedUser && (
                <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 max-w-md w-full p-6 space-y-4">
                        <div className="flex items-start justify-between border-b border-gray-100 pb-3">
                            <div>
                                <h3 className="text-lg font-black text-gray-900">
                                    Account Bewerken: {selectedUser.username}
                                </h3>
                                <p className="text-xs text-gray-500">
                                    Wijzig de gekoppelde rol, e-mail of stel een nieuw tijdelijk wachtwoord in.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedUser(null)}
                                className="p-1 text-gray-400 hover:text-gray-700 rounded-lg"
                            >
                                <i className="ph-bold ph-x text-lg"></i>
                            </button>
                        </div>

                        <form onSubmit={handleSaveUserAccess} className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Gebruikersrol</label>
                                <select
                                    value={editRole}
                                    onChange={(e) => setEditRole(e.target.value)}
                                    className="w-full px-3 py-2 text-xs sm:text-sm font-bold border border-gray-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
                                >
                                    {roles.map(r => (
                                        <option key={r.role_key} value={r.role_key}>
                                            {r.role_name}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Account Status</label>
                                <select
                                    value={editIsActive ? "active" : "blocked"}
                                    onChange={(e) => setEditIsActive(e.target.value === "active")}
                                    className="w-full px-3 py-2 text-xs sm:text-sm font-bold border border-gray-300 rounded-xl outline-none"
                                >
                                    <option value="active">🟢 Actief (Kan inloggen)</option>
                                    <option value="blocked">🔴 Geblokkeerd (Geen toegang)</option>
                                </select>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">E-mailadres</label>
                                <input
                                    type="email"
                                    value={editEmail}
                                    onChange={(e) => setEditEmail(e.target.value)}
                                    className="w-full px-3 py-2 text-xs sm:text-sm border border-gray-300 rounded-xl outline-none"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                                    Nieuw Tijdelijk Wachtwoord (Optioneel)
                                </label>
                                <input
                                    type="text"
                                    value={editNewPassword}
                                    onChange={(e) => setEditNewPassword(e.target.value)}
                                    placeholder="Laat leeg om huidig wachtwoord te behouden"
                                    className="w-full px-3 py-2 text-xs sm:text-sm border border-gray-300 rounded-xl outline-none"
                                />
                                <p className="text-[11px] text-gray-400 mt-1">
                                    Als je een nieuw wachtwoord invult, krijgt de gebruiker bij de volgende login een melding om zelf een nieuw wachtwoord te kiezen.
                                </p>
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                                <button
                                    type="button"
                                    onClick={() => setSelectedUser(null)}
                                    className="px-4 py-2 text-xs font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl"
                                >
                                    Annuleren
                                </button>
                                <button
                                    type="submit"
                                    disabled={savingAccess}
                                    className="px-5 py-2 text-xs font-extrabold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-sm disabled:opacity-50"
                                >
                                    {savingAccess ? "Opslaan..." : "Wijzigingen Opslaan"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal: Nieuwe Rol Aanmaken */}
            {showNewRoleModal && (
                <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto">
                    <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
                        <div className="flex items-start justify-between border-b border-gray-100 pb-3">
                            <div>
                                <h3 className="text-lg font-black text-gray-900">Nieuwe Gebruikersrol Aanmaken</h3>
                                <p className="text-xs text-gray-500">
                                    Kies een naam en vink aan welke onderdelen gebruikers met deze rol mogen zien.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowNewRoleModal(false)}
                                className="p-1 text-gray-400 hover:text-gray-700 rounded-lg"
                            >
                                <i className="ph-bold ph-x text-lg"></i>
                            </button>
                        </div>

                        <form onSubmit={handleCreateNewRole} className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Rolnaam</label>
                                <input
                                    type="text"
                                    required
                                    placeholder="Bijv. Familie & Vrienden (Portfolio + Strategie)"
                                    value={newRoleName}
                                    onChange={(e) => setNewRoleName(e.target.value)}
                                    className="w-full px-3 py-2 text-xs sm:text-sm font-bold border border-gray-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Beschrijving</label>
                                <input
                                    type="text"
                                    placeholder="Korte omschrijving van deze rol..."
                                    value={newRoleDesc}
                                    onChange={(e) => setNewRoleDesc(e.target.value)}
                                    className="w-full px-3 py-2 text-xs sm:text-sm border border-gray-300 rounded-xl outline-none focus:ring-2 focus:ring-blue-500"
                                />
                            </div>

                            <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden max-h-64 overflow-y-auto">
                                {PERMISSION_ITEMS.map(item => {
                                    const checked = !!newRolePerms[item.key];
                                    return (
                                        <label key={item.key} className="flex items-center justify-between p-3 cursor-pointer hover:bg-slate-50">
                                            <div className="pr-3">
                                                <div className="text-xs font-bold text-gray-900">{item.label}</div>
                                                <div className="text-[11px] text-gray-500">{item.desc}</div>
                                            </div>
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => setNewRolePerms(prev => ({ ...prev, [item.key]: !prev[item.key] }))}
                                                className="w-4 h-4 text-blue-600 rounded border-gray-300"
                                            />
                                        </label>
                                    );
                                })}
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                                <button
                                    type="button"
                                    onClick={() => setShowNewRoleModal(false)}
                                    className="px-4 py-2 text-xs font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl"
                                >
                                    Annuleren
                                </button>
                                <button
                                    type="submit"
                                    disabled={savingRole}
                                    className="px-5 py-2 text-xs font-extrabold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-sm"
                                >
                                    {savingRole ? "Aanmaken..." : "Rol Aanmaken"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}

export default Settings;
