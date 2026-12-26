import React, { useState, useEffect } from 'react';
import { Routes, Route, Link, useLocation, Navigate, useNavigate } from 'react-router-dom';
import toast, { Toaster } from 'react-hot-toast';

// Feature-gebaseerde component imports
import http from './http-common';
import Dashboard from './features/dashboard/Dashboard.js';
import Analysis from './features/analysis/Analysis.js';
import StrategyStudioPage from './features/strategy/StrategyStudioPage.js';
import PortfolioManager from './features/portfolio/PortfolioManager.js';
import CashflowBudgetPage from './features/budget/CashflowBudgetPage.js';
import Settings from './features/settings/settings.js';
import PortfolioSettings from './features/settings/PortfolioSettings.js';
import Profile from './features/profile/Profile.js';
import LoginPageTest from './features/auth/components/loginTest.js';
import MicrosoftCallback from './features/auth/components/MicrosoftCallback.js';
import LandingPage from './pages/LandingPage.js';
import ModuleOnboardingModal from './components/ui/ModuleOnboardingModal.js';
import { BrandLogoMark } from './components/ui/BrandVisuals.js';

import SearchModal from './components/ui/SearchModal.js';
import FeedbackModal from './components/ui/FeedbackModal.js';
import HeaderBalanceDisplay from './features/dashboard/HeaderBalanceDisplay.js';
import NotificationBell from './components/ui/NotificationBell.js';
import DataStatusIndicator from './components/ui/DataStatusIndicator.js';

// Protected Route Component om onbevoegde toegang te blokkeren
const ProtectedRoute = ({ children }) => {
  // Controleer of de gebruiker is ingelogd d.m.v. het token
  const token = localStorage.getItem('token');
  if (!token) {
    return <Navigate to="/login" replace />;
  }
  return children;
};

const SidebarLink = ({ to, iconClass, children, isActive, onClick, isSidebarPinned }) => {
  return (
    <Link
      to={to}
      onClick={onClick}
      className={`group relative flex items-center transition-all duration-300 ease-in-out ${isActive
        ? 'bg-blue-600 text-white shadow-md'
        : 'text-gray-600 hover:bg-gray-100 hover:text-blue-600'
        } ${isSidebarPinned
          ? 'justify-start px-4 py-3 mx-4 rounded-xl'
          : 'justify-center w-12 h-12 mx-auto rounded-xl'
        }`}
    >
      <i className={`${iconClass} text-2xl flex-shrink-0 flex items-center justify-center`}></i>

      {isSidebarPinned ? (
        <span className="ml-3 font-medium whitespace-nowrap">{children}</span>
      ) : (
        <span className="absolute left-14 bg-white text-gray-700 border border-gray-200 shadow-md px-3 py-1 rounded-md text-sm font-medium opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 pointer-events-none">
          {children}
        </span>
      )}
    </Link>
  );
};

const MobileBottomLink = ({ to, iconClass, children, isActive, onClick }) => {
  return (
    <Link
      to={to}
      onClick={onClick}
      className={`relative flex flex-col items-center justify-center flex-1 h-full py-1 ${isActive ? 'text-blue-600 bg-blue-50/50' : 'text-gray-500 hover:bg-gray-50 hover:text-blue-600'
        }`}
    >
      <div className={`absolute top-0 left-0 right-0 h-1 bg-blue-600 ${isActive ? 'block' : 'hidden'}`}></div>
      <i className={`${iconClass} text-2xl mb-1 flex-shrink-0 flex items-center justify-center`}></i>
      <span className="text-[10px] font-medium leading-none">{children}</span>
    </Link>
  );
};

const applyAppCatalogMask = (perms) => {
  try {
    const rawCat = localStorage.getItem('app_catalog');
    if (!rawCat) return perms;
    const cat = JSON.parse(rawCat);
    const masked = { ...perms };
    Object.keys(cat).forEach((k) => {
      if (cat[k] === false) {
        masked[k] = false;
      }
    });
    return masked;
  } catch {
    return perms;
  }
};

const getStoredPermissions = () => {
  const uid = Number(localStorage.getItem('userID'));
  const role = localStorage.getItem('role') || 'starter';
  const isRealAdmin = uid === 1 || role === 'admin';
  const previewRole = localStorage.getItem('admin_preview_role');

  if (isRealAdmin && previewRole) {
    try {
      const previewPerms = localStorage.getItem('admin_preview_permissions');
      if (previewPerms) return applyAppCatalogMask(JSON.parse(previewPerms));
    } catch (e) { }
    return applyAppCatalogMask({
      canViewBudget: false,
      canViewDashboard: false,
      canViewPortfolio: true,
      canUseStockStrategy: false,
      canUseEtfStrategy: false,
      canViewStrategyBuilder: false,
      canViewAnalysis: false,
      canViewScreener: false,
      canViewFormulas: false,
      canEditSystemData: false,
      canReceiveStrategyAlerts: false,
    });
  }

  if (isRealAdmin) {
    return {
      canViewBudget: true,
      canViewDashboard: true,
      canViewPortfolio: true,
      canUseStockStrategy: true,
      canUseEtfStrategy: true,
      canViewStrategyBuilder: true,
      canViewAnalysis: true,
      canViewScreener: true,
      canViewFormulas: true,
      canEditSystemData: true,
      canReceiveStrategyAlerts: true,
    };
  }
  try {
    const raw = localStorage.getItem('user_permissions');
    if (raw) {
      const parsed = JSON.parse(raw);
      return applyAppCatalogMask({
        canViewBudget: false,
        canViewDashboard: false,
        canViewPortfolio: true,
        canUseStockStrategy: false,
        canUseEtfStrategy: false,
        canViewStrategyBuilder: false,
        canViewAnalysis: false,
        canViewScreener: false,
        canViewFormulas: false,
        canEditSystemData: false,
        canReceiveStrategyAlerts: false,
        ...parsed
      });
    }
  } catch (e) { }
  return applyAppCatalogMask({
    canViewBudget: false,
    canViewDashboard: false,
    canViewPortfolio: true,
    canUseStockStrategy: false,
    canUseEtfStrategy: false,
    canViewStrategyBuilder: false,
    canViewAnalysis: false,
    canViewScreener: false,
    canViewFormulas: false,
    canEditSystemData: false,
    canReceiveStrategyAlerts: false,
  });
};

function App() {
  const [userID, setUserID] = useState(() => Number(localStorage.getItem('userID')) || 0);
  const [userRole, setUserRole] = useState(() => localStorage.getItem('role') || 'starter');
  const [permissions, setPermissions] = useState(getStoredPermissions);
  const [previewRole, setPreviewRole] = useState(() => localStorage.getItem('admin_preview_role') || '');
  const [previewRoleName, setPreviewRoleName] = useState(() => localStorage.getItem('admin_preview_role_name') || 'Nieuwe Belegger');
  const [mustChangePassword, setMustChangePassword] = useState(() => localStorage.getItem('must_change_password') === 'true');
  const [enabledModules, setEnabledModules] = useState(() => {
    try {
      const raw = localStorage.getItem('enabled_modules');
      return raw ? JSON.parse(raw) : { portfolio: true, budget: false, analysis: false, strategy: false, dashboard: false };
    } catch {
      return { portfolio: true, budget: false, analysis: false, strategy: false, dashboard: false };
    }
  });
  const [appCatalog, setAppCatalog] = useState(() => {
    try {
      const raw = localStorage.getItem('app_catalog');
      return raw ? JSON.parse(raw) : { canViewPortfolio: true, canViewBudget: false, canViewAnalysis: false, canViewStrategyBuilder: false, canViewDashboard: false };
    } catch {
      return { canViewPortfolio: true, canViewBudget: false, canViewAnalysis: false, canViewStrategyBuilder: false, canViewDashboard: false };
    }
  });
  const [proFeatures, setProFeatures] = useState(() => {
    try {
      const raw = localStorage.getItem('pro_features');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [showModuleOnboarding, setShowModuleOnboarding] = useState(false);

  const isDemo = userRole === 'demo';
  const isRealAdmin = userID === 1 || userRole === 'admin';
  const isPreviewMode = isRealAdmin && Boolean(previewRole);
  // Wanneer de beheerder 'Bekijk als Gebruiker' aanzet, volgt heel de app de rechten van die rol (behalve toegang tot het Beheerpaneel zelf!)
  const isAdmin = isRealAdmin && !isPreviewMode;

  const [activeTab, setActiveTab] = useState('');
  const [activePortfolioTab, setActivePortfolioTab] = useState(() => localStorage.getItem('portfolioActiveTab') || 'common');
  const [hasFiscusAlert, setHasFiscusAlert] = useState(() => localStorage.getItem('fiscus_has_alert') === 'true');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [isSidebarPinned, setIsSidebarPinned] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [isIncognito, setIsIncognito] = useState(isDemo || localStorage.getItem('incognito') === 'true');
  const location = useLocation();
  const navigate = useNavigate();

  // Synchroniseer bij laden van de app altijd de actuele rechten van de gebruiker vanaf de server
  useEffect(() => {
    const syncAuthSession = async () => {
      const token = localStorage.getItem('token');
      if (!token) return;
      try {
        const res = await http.get('/auth/me');
        if (res.data) {
          const { userID: uid, role, strategy_mode, permissions: perms, username, default_currency, must_change_password, enabled_modules, onboarding_completed, app_catalog, pro_features } = res.data;
          localStorage.setItem('userID', uid);
          localStorage.setItem('role', role);
          if (username) localStorage.setItem('username', username);
          if (strategy_mode) localStorage.setItem('strategy_mode', strategy_mode);
          if (default_currency) localStorage.setItem('preferred_currency', default_currency);
          if (perms) localStorage.setItem('user_permissions', JSON.stringify(perms));
          if (app_catalog) {
            localStorage.setItem('app_catalog', JSON.stringify(app_catalog));
            setAppCatalog(app_catalog);
          }
          if (pro_features) {
            localStorage.setItem('pro_features', JSON.stringify(pro_features));
            setProFeatures(pro_features);
          }
          if (enabled_modules) {
            localStorage.setItem('enabled_modules', JSON.stringify(enabled_modules));
            setEnabledModules(enabled_modules);
          }
          localStorage.setItem('onboarding_completed', String(Boolean(onboarding_completed)));
          localStorage.setItem('must_change_password', String(Boolean(must_change_password)));
          setUserID(Number(uid));
          setUserRole(role);
          setMustChangePassword(Boolean(must_change_password));
          setPermissions(getStoredPermissions());
          if (Number(uid) !== 1 && role !== 'admin' && onboarding_completed === false) {
            setShowModuleOnboarding(true);
          }
          window.dispatchEvent(new Event('permissionsUpdated'));
        }
      } catch (err) {
        if (err.response?.status === 401 || err.response?.status === 403) {
          localStorage.removeItem('token');
          navigate('/login');
        }
      }
    };

    syncAuthSession();
    const onAuthChanged = () => {
      setUserID(Number(localStorage.getItem('userID')) || 0);
      setUserRole(localStorage.getItem('role') || 'starter');
      setMustChangePassword(localStorage.getItem('must_change_password') === 'true');
      setPermissions(getStoredPermissions());
      syncAuthSession();
    };
    const onAdminPreviewChanged = () => {
      setPreviewRole(localStorage.getItem('admin_preview_role') || '');
      setPreviewRoleName(localStorage.getItem('admin_preview_role_name') || 'Nieuwe Belegger');
      setPermissions(getStoredPermissions());
      window.dispatchEvent(new Event('permissionsUpdated'));
    };
    const onOpenModuleChooser = () => setShowModuleOnboarding(true);
    const onAppCatalogUpdated = () => {
      try {
        const rawCat = localStorage.getItem('app_catalog');
        if (rawCat) setAppCatalog(JSON.parse(rawCat));
        const rawPro = localStorage.getItem('pro_features');
        if (rawPro) setProFeatures(JSON.parse(rawPro));
      } catch {}
      setPermissions(getStoredPermissions());
      window.dispatchEvent(new Event('permissionsUpdated'));
    };
    window.addEventListener('authChanged', onAuthChanged);
    window.addEventListener('adminPreviewChanged', onAdminPreviewChanged);
    window.addEventListener('openModuleChooser', onOpenModuleChooser);
    window.addEventListener('appCatalogUpdated', onAppCatalogUpdated);
    return () => {
      window.removeEventListener('authChanged', onAuthChanged);
      window.removeEventListener('adminPreviewChanged', onAdminPreviewChanged);
      window.removeEventListener('openModuleChooser', onOpenModuleChooser);
      window.removeEventListener('appCatalogUpdated', onAppCatalogUpdated);
    };
  }, [navigate]);

  useEffect(() => {
    const onPortfolioTabChanged = (e) => {
      const nextTab = e?.detail || localStorage.getItem('portfolioActiveTab') || 'common';
      setActivePortfolioTab(nextTab);
    };
    const onFiscusAlert = (e) => {
      const next = typeof e?.detail === 'boolean' ? e.detail : localStorage.getItem('fiscus_has_alert') === 'true';
      setHasFiscusAlert(next);
    };
    window.addEventListener('portfolioTabChanged', onPortfolioTabChanged);
    window.addEventListener('fiscusAlertStateChanged', onFiscusAlert);
    return () => {
      window.removeEventListener('portfolioTabChanged', onPortfolioTabChanged);
      window.removeEventListener('fiscusAlertStateChanged', onFiscusAlert);
    };
  }, []);

  const handleMobilePortfolioTabClick = (tabId) => {
    localStorage.setItem('portfolioActiveTab', tabId);
    setActivePortfolioTab(tabId);
    if (!location.pathname.startsWith('/portfolio')) {
      navigate('/portfolio');
    }
    window.dispatchEvent(new CustomEvent('setPortfolioTab', { detail: tabId }));
  };

  const canShowPortfolio = isAdmin || (permissions.canViewPortfolio !== false && enabledModules.portfolio !== false);
  const canShowBudget = isAdmin || (Boolean(permissions.canViewBudget) && Boolean(enabledModules.budget));
  const canShowStrategy = isAdmin || (Boolean(permissions.canViewStrategyBuilder) && Boolean(enabledModules.strategy));
  const canShowAnalysis = isAdmin || (Boolean(permissions.canViewAnalysis) && Boolean(enabledModules.analysis));
  const canShowDashboard = isAdmin || (Boolean(permissions.canViewDashboard) && Boolean(enabledModules.dashboard));

  const isPortfolioOnlyMobile =
    !isAdmin &&
    canShowPortfolio &&
    !canShowBudget &&
    !canShowStrategy &&
    !canShowAnalysis &&
    !canShowDashboard;

  // Functies voor zoekmodal
  const handleOpenSearchModal = () => setShowSearchModal(true);
  const handleCloseSearchModal = () => setShowSearchModal(false);

  // Functie om de actieve tab in te stellen op basis van de URL
  useEffect(() => {
    const path = location.pathname;
    if (path.startsWith('/dashboard')) setActiveTab('Dashboard');
    else if (path.startsWith('/analysis')) setActiveTab('Analysis');
    else if (path.startsWith('/strategy-builder')) setActiveTab('StrategyBuilder');
    else if (path.startsWith('/portfolio-settings')) setActiveTab('PortfolioSettings');
    else if (path.startsWith('/portfolio')) setActiveTab('Portfolio');
    else if (path.startsWith('/settings') || path.startsWith('/admin')) setActiveTab('AdminSettings');
    else if (path.startsWith('/profile')) setActiveTab('Profile');
    else setActiveTab('/dashboard');
  }, [location]);

  // Functie om de gebruiker uit te loggen
  const handleLogout = async () => {
    localStorage.removeItem('token');
    localStorage.removeItem('userID');
    localStorage.removeItem('role');
    localStorage.removeItem('username');
    localStorage.removeItem('strategy_mode');
    localStorage.removeItem('user_permissions');
    localStorage.removeItem('must_change_password');
    localStorage.removeItem('admin_preview_role');
    localStorage.removeItem('admin_preview_role_name');
    localStorage.removeItem('admin_preview_permissions');
    setPreviewRole('');
    setMustChangePassword(false);
    setDropdownOpen(false);
    navigate('/login');
  };

  const stopAdminPreview = () => {
    localStorage.removeItem('admin_preview_role');
    localStorage.removeItem('admin_preview_role_name');
    localStorage.removeItem('admin_preview_permissions');
    setPreviewRole('');
    setPermissions(getStoredPermissions());
    window.dispatchEvent(new Event('adminPreviewChanged'));
    toast.success('Gebruikersweergave uitgeschakeld. Je ziet weer alles als Beheerder!');
  };

  // Nieuwe functie om incognito te togglen en een signaal uit te zenden naar de hele app
  const toggleIncognito = () => {
    const newValue = !isIncognito;
    setIsIncognito(newValue);
    if (!isDemo) {
      localStorage.setItem('incognito', String(newValue));
    }
    window.dispatchEvent(new Event('privacyToggle'));
  };

  // Incognito modus CSS klasse toepassen op de body
  useEffect(() => {
    if (isIncognito || isDemo) {
      document.body.classList.add('incognito-active');
    } else {
      document.body.classList.remove('incognito-active');
    }
  }, [isIncognito, isDemo]);

  const isAuthenticated = Boolean(localStorage.getItem('token'));
  const isLoginPage = location.pathname === '/login' || location.pathname === '/welcome' || (!isAuthenticated && location.pathname === '/');
  const user = { name: localStorage.getItem('username') || 'Gebruiker' }; // Ophalen uit auth data

  return (
    <div className="flex flex-col h-screen bg-[#F7F8FA] font-sans text-slate-900 overflow-hidden">
      {/* Globale CSS voor de incognito modus en scrollbars */}
      <style>{`
        html, body, #root {
          overflow-x: hidden;
          max-width: 100vw;
        }
        .incognito-active .privacy-blur {
          opacity: 0.6;
          pointer-events: none;
          user-select: none;
          transition: opacity 0.3s ease;
        }
        .incognito-active .incognito-hide {
          display: none !important;
        }
        .incognito-active .incognito-show {
          display: flex !important;
        }
        .incognito-show {
          display: none;
        }
        .no-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .no-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
      `}</style>

      <Toaster position="top-center" reverseOrder={false} />

      {!isLoginPage && (
        /* Header */
        <header className="flex-shrink-0 z-50 w-full bg-white/90 backdrop-blur-md border-b border-gray-200 transition-all duration-300">
          <div className="w-full flex h-14 items-center justify-between px-3 sm:px-6">
            {/* Linkerzone: Mobiel = ☰ (Deeltabs) + 🔍 | Desktop = Hoofdtabbladen */}
            <div className="flex items-center gap-1 sm:gap-2">
              {/* Mobiele Hamburger Knop (opent deelmenu) */}
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('togglePortfolioDrawer'))}
                className="md:hidden p-2 text-gray-700 hover:text-blue-600 hover:bg-gray-100 rounded-xl transition-colors"
                title="Deelmenu openen"
                aria-label="Deelmenu"
              >
                <i className="ph-bold ph-list text-2xl"></i>
              </button>

              {/* Mobiele Zoekknop (enkel voor gebruikers met Portfolio/Analyse toegang) */}
              {(isAdmin || permissions.canViewPortfolio !== false) && (
                <button
                  type="button"
                  onClick={handleOpenSearchModal}
                  className="md:hidden p-2 text-gray-600 hover:text-blue-600 hover:bg-gray-100 rounded-xl transition-colors"
                  title="Zoeken"
                  aria-label="Zoeken"
                >
                  <i className="ph-bold ph-magnifying-glass text-xl"></i>
                </button>
              )}

              {/* Desktop Hoofdtabbladen */}
              <nav className="hidden md:flex items-center gap-1 lg:gap-2" aria-label="Hoofdnavigatie">
                {(isAdmin || permissions.canViewPortfolio !== false) && (
                  <Link
                    to="/portfolio"
                    className={`px-3.5 py-1.5 rounded-xl text-sm font-bold transition-all flex items-center gap-1.5 ${
                      location.pathname === '/portfolio' || location.pathname.startsWith('/portfolio/')
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <i className="ph-fill ph-briefcase text-base"></i>
                    <span>Portfolio</span>
                  </Link>
                )}
                {(isAdmin || Boolean(permissions.canViewBudget)) && (
                  <Link
                    to="/budget"
                    className={`px-3.5 py-1.5 rounded-xl text-sm font-bold transition-all flex items-center gap-1.5 ${
                      location.pathname.startsWith('/budget')
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <i className="ph-fill ph-wallet text-base"></i>
                    <span>Budget</span>
                  </Link>
                )}
                {(isAdmin || Boolean(permissions.canViewStrategyBuilder)) && (
                  <Link
                    to="/strategy-builder"
                    className={`px-3.5 py-1.5 rounded-xl text-sm font-bold transition-all flex items-center gap-1.5 ${
                      location.pathname.startsWith('/strategy-builder')
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <i className="ph-fill ph-sliders-horizontal text-base"></i>
                    <span>Strategie builder</span>
                  </Link>
                )}
                {(isAdmin || Boolean(permissions.canViewAnalysis)) && (
                  <Link
                    to="/analysis"
                    className={`px-3.5 py-1.5 rounded-xl text-sm font-bold transition-all flex items-center gap-1.5 ${
                      location.pathname.startsWith('/analysis')
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <i className="ph-fill ph-chart-line-up text-base"></i>
                    <span>Analyse</span>
                  </Link>
                )}
                {(isAdmin || Boolean(permissions.canViewDashboard)) && (
                  <Link
                    to="/dashboard"
                    className={`px-3.5 py-1.5 rounded-xl text-sm font-bold transition-all flex items-center gap-1.5 ${
                      location.pathname === '/dashboard' || location.pathname === '/'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <i className="ph-fill ph-squares-four text-base"></i>
                    <span>Dashboard</span>
                  </Link>
                )}
                {/* Beheerpaneel altijd zichtbaar voor de echte beheerder als gebruikersweergave aan staat zodat deze altijd terug afgezet kan worden */}
                {isPreviewMode && (
                  <Link
                    to="/admin"
                    className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 border ${
                      location.pathname.startsWith('/admin') || location.pathname.startsWith('/settings')
                        ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                        : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    }`}
                    title="Het Beheerderspaneel blijft voor jou als beheerder altijd bereikbaar"
                  >
                    <i className="ph-fill ph-shield-check text-sm"></i>
                    <span>Beheerpaneel</span>
                  </Link>
                )}
              </nav>
            </div>

            {/* Middenzone: PortfolioVR Logo (Desktop) */}
            <div className="hidden md:flex items-center justify-center">
              <Link
                to={(isAdmin || Boolean(permissions.canViewDashboard)) ? '/dashboard' : (isAdmin || permissions.canViewPortfolio !== false) ? '/portfolio' : '/budget'}
                className="flex items-center gap-2.5 group"
              >
                <BrandLogoMark className="w-8 h-8 transition-transform group-hover:scale-105" />
                <span className="text-slate-900 font-extrabold text-lg lg:text-xl tracking-tight">
                  Portfolio<span className="text-emerald-600">VR</span>
                </span>
              </Link>
            </div>

            {/* Rechterzone: Zoekfunctie, Vermogensdisplay, Meldingen, Gebruikersprofiel */}
            <div className="flex items-center gap-1.5 sm:gap-3 md:gap-4">
              {/* Desktop Zoekfunctie (enkel voor gebruikers met Portfolio/Analyse toegang) */}
              {(isAdmin || permissions.canViewPortfolio !== false) && (
                <button
                  type="button"
                  onClick={handleOpenSearchModal}
                  className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full border border-gray-200 bg-gray-100 hover:bg-gray-200/80 text-gray-500 hover:text-gray-700 text-xs font-medium transition-all"
                  title="Zoeken"
                >
                  <i className="ph-bold ph-magnifying-glass text-sm"></i>
                  <span>Zoeken</span>
                </button>
              )}

              {/* Incognito Knop */}
              {!isDemo && (
                <button
                  onClick={toggleIncognito}
                  className={`p-1.5 sm:p-2 rounded-full transition-colors duration-200 ${
                    isIncognito ? 'bg-blue-100 text-blue-600 shadow-inner' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-600'
                  }`}
                  title={isIncognito ? "Privacy modus uitschakelen" : "Privacy modus inschakelen"}
                >
                  <i className={`ph-fill ${isIncognito ? 'ph-eye-slash' : 'ph-eye'} text-lg`}></i>
                </button>
              )}

              {/* Belegd bedrag + Beschikbare cash (enkel voor gebruikers met budget/admin toegang) */}
              {(isAdmin || Boolean(permissions.canViewBudget)) && (
                <div className="flex items-center space-x-1 sm:space-x-3">
                  <HeaderBalanceDisplay budgetOnly={!isAdmin && permissions.canViewPortfolio === false} />
                </div>
              )}

              {/* Data & Sync Status Indicator (enkel 1 plek: in de header, beheerd via canViewDataStatus) */}
              {!isDemo && (isAdmin || Boolean(permissions.canViewDataStatus)) && (
                <div className="hidden lg:flex items-center">
                  <DataStatusIndicator />
                </div>
              )}

              {/* Meldingen element (enkel voor admin of gebruikers met meldingen/budget) */}
              {!isDemo && (isAdmin || Boolean(permissions.canReceiveStrategyAlerts) || Boolean(permissions.canViewBudget)) && (
                <NotificationBell
                  budgetOnly={!isAdmin && permissions.canViewPortfolio === false}
                  showStrategyAlerts={isAdmin || permissions.canReceiveStrategyAlerts !== false}
                />
              )}

              {/* Gebruikersprofiel en dropdown */}
              <div className="relative">
                {/* Onzichtbare overlay om het menu te sluiten als je ernaast klikt */}
                {dropdownOpen && (
                  <div className="fixed inset-0 z-40" onClick={() => setDropdownOpen(false)}></div>
                )}

                {/* Knop met gebruikersnaam en avatar */}
                <div
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDropdownOpen(!dropdownOpen); }}
                  className="relative z-50 flex cursor-pointer items-center space-x-1.5 sm:space-x-2 py-1 sm:py-1.5 px-2 sm:px-3 rounded-full hover:bg-gray-100 border border-gray-200 bg-white shadow-2xs transition-all duration-200 select-none"
                  role="button"
                  id="userDropdown"
                  aria-expanded={dropdownOpen}
                  title="Accountmenu & instellingen"
                >
                  <img
                    className="h-6 w-6 sm:h-7 sm:w-7 rounded-full object-cover ring-2 ring-blue-500/20 shadow-xs"
                    src={`https://ui-avatars.com/api/?name=${user.name.replace(' ', '+')}&background=2563eb&color=fff&bold=true`}
                    alt="User avatar"
                  />
                  <span className="hidden sm:inline font-semibold text-gray-800 text-sm tracking-tight">{user.name}</span>
                  <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" className={`bi bi-chevron-down text-gray-400 transition-transform duration-200 ${dropdownOpen ? 'rotate-180 text-blue-600' : ''}`} viewBox="0 0 16 16">
                    <path fillRule="evenodd" d="M1.646 4.646a.5.5 0 0 1 .708 0L8 10.293l5.646-5.647a.5.5 0 0 1 .708.708l-6 6a.5.5 0 0 1-.708 0l-6-6a.5.5 0 0 1 0-.708z" />
                  </svg>
                </div>

                {/* Dropdown menu */}
                <div
                  className={`absolute right-0 mt-2 w-64 sm:w-72 origin-top-right rounded-2xl bg-white shadow-2xl ring-1 ring-black/5 divide-y divide-gray-100 focus:outline-none transition-all duration-200 transform z-50 overflow-hidden ${
                    dropdownOpen ? 'opacity-100 translate-y-0 scale-100 pointer-events-auto' : 'opacity-0 -translate-y-2 scale-95 pointer-events-none'
                  }`}
                  aria-labelledby="userDropdown"
                >
                  {/* Header: Gebruikersnaam + rol (zonder dubbele uitloglink) */}
                  <div className="px-4 py-3 bg-[#F7F8FA]">
                    <div className="font-extrabold text-slate-900 text-sm leading-tight">{user.name}</div>
                    <div className="text-[11px] text-slate-500 font-medium mt-0.5">
                      {isAdmin ? '👑 Beheerder' : isDemo ? 'Demo-account' : permissions.canViewPortfolio === false ? '💳 Budget gebruiker' : 'Belegger'}
                    </div>
                  </div>

                  {/* Menu Items */}
                  <div className="p-2 space-y-1">
                    {/* Persoonlijk */}
                    <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Persoonlijk
                    </div>
                    <Link
                      to="/profile?tab=gegevens"
                      onClick={() => setDropdownOpen(false)}
                      className="flex items-center gap-3 px-2.5 py-2 rounded-xl text-slate-700 hover:bg-slate-100 transition-colors text-xs sm:text-sm font-medium"
                    >
                      <i className="ph-fill ph-user text-slate-500 text-base flex-shrink-0"></i>
                      <span>Profiel</span>
                    </Link>

                    {(isAdmin || permissions.canViewPortfolio !== false) && (
                      <Link
                        to="/profile?tab=portfolio_settings"
                        onClick={() => setDropdownOpen(false)}
                        className="flex items-center gap-3 px-2.5 py-2 rounded-xl text-slate-700 hover:bg-slate-100 transition-colors text-xs sm:text-sm font-medium"
                      >
                        <i className="ph-fill ph-sliders text-slate-500 text-base flex-shrink-0"></i>
                        <span>Beleggingsinstellingen</span>
                      </Link>
                    )}

                    {/* Help & feedback */}
                    <div className="pt-2 px-2.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t border-slate-100 mt-1">
                      Help &amp; Feedback
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDropdownOpen(false);
                        setShowFeedbackModal(true);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-emerald-700 hover:bg-emerald-50/80 transition-colors text-xs sm:text-sm font-semibold text-left"
                    >
                      <div className="flex items-center gap-3">
                        <i className="ph-fill ph-lightbulb text-amber-500 text-base flex-shrink-0"></i>
                        <span>Feedback &amp; Roadmap</span>
                      </div>
                      <span className="text-[10px] bg-emerald-100 text-emerald-700 font-bold px-2 py-0.5 rounded-full">
                        Ideeën
                      </span>
                    </button>

                    {/* Beheerderspaneel (ALTIJD zichtbaar voor echte Admin, óók tijdens Gebruikersweergave!) */}
                    {isRealAdmin && (
                      <>
                        <div className="pt-2 px-2.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-500 border-t border-gray-100 mt-1">
                          Beheer
                        </div>
                        <Link 
                          to="/admin" 
                          onClick={() => setDropdownOpen(false)} 
                          className="flex items-center justify-between px-2.5 py-2 rounded-xl text-indigo-700 hover:bg-indigo-50 transition-colors text-xs sm:text-sm font-semibold"
                        >
                          <div className="flex items-center gap-3">
                            <i className="ph-fill ph-shield-check text-indigo-600 text-base flex-shrink-0"></i>
                            <span>Beheerderspaneel</span>
                          </div>
                          {isPreviewMode && (
                            <span className="text-[9px] font-black bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">
                              Weergave Actief
                            </span>
                          )}
                        </Link>
                        {isPreviewMode && (
                          <button
                            type="button"
                            onClick={() => {
                              setDropdownOpen(false);
                              stopAdminPreview();
                            }}
                            className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-amber-800 bg-amber-50 hover:bg-amber-100 transition-colors text-xs font-extrabold text-left mt-1"
                          >
                            <i className="ph-bold ph-eye-slash text-amber-600 text-base flex-shrink-0"></i>
                            <span>Stop Gebruikersweergave</span>
                          </button>
                        )}
                      </>
                    )}

                    {/* Uitloggen onderaan */}
                    <div className="pt-1.5 border-t border-gray-100 mt-1">
                      <button
                        onClick={() => {
                          setDropdownOpen(false);
                          handleLogout();
                        }}
                        className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors text-xs sm:text-sm font-medium text-left"
                      >
                        <i className="ph-fill ph-sign-out text-red-500 text-base flex-shrink-0"></i>
                        <span>Uitloggen</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </header>
      )}

      {/* Banner voor nieuwe gebruikers met een tijdelijk wachtwoord */}
      {!isLoginPage && mustChangePassword && !isRealAdmin && (
        <div className="bg-indigo-600 text-white px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold shadow-xs z-40 shrink-0">
          <div className="flex items-center gap-2">
            <i className="ph-fill ph-key text-base text-amber-300"></i>
            <span>
              Welkom bij PortfolioVR! Je bent ingelogd met een tijdelijk wachtwoord. Kies direct je eigen wachtwoord op je profielpagina.
            </span>
          </div>
          <Link
            to="/profile#security-password-section"
            className="px-3 py-1 bg-white text-indigo-900 hover:bg-indigo-50 rounded-lg text-[11px] font-black transition-colors shadow-2xs"
          >
            Nu Wachtwoord Kiezen →
          </Link>
        </div>
      )}

      {/* Hoofdinhoud Layout (Geen desktop aside meer, hoofdnavigatie staat nu in de header) */}
      <div className="flex flex-col flex-1 overflow-hidden">
        {/* Main Content Scroll Area - compactere padding zodat navigatiemenu hoger en strak links staat */}
        <main className={`flex-1 overflow-y-auto overflow-x-hidden min-h-0 ${isLoginPage ? 'bg-[#F7F8FA]' : 'bg-[#F7F8FA]'}`}>
          <div className={isLoginPage ? 'w-full' : 'px-2 sm:px-3 md:px-4 py-2 max-w-[1680px] mx-auto w-full'}>
            <Routes>
              <Route
                path='/'
                element={
                  isAuthenticated
                    ? <Navigate to={canShowDashboard ? "/dashboard" : canShowPortfolio ? "/portfolio" : "/budget"} replace />
                    : <LandingPage />
                }
              />
              <Route path='/welcome' element={<LandingPage />} />
              <Route path='/login' element={<LoginPageTest />} />
              <Route path='/microsoft-callback' element={<MicrosoftCallback />} />
              <Route path='/dashboard' element={<ProtectedRoute>{(isAdmin || Boolean(permissions.canViewDashboard)) ? <Dashboard /> : <Navigate to={(isAdmin || permissions.canViewPortfolio !== false) ? "/portfolio" : "/budget"} replace />}</ProtectedRoute>} />
              <Route path='/analysis/*' element={<ProtectedRoute>{(isAdmin || Boolean(permissions.canViewAnalysis)) ? <Analysis /> : <Navigate to={(isAdmin || permissions.canViewPortfolio !== false) ? "/portfolio" : "/budget"} replace />}</ProtectedRoute>} />
              <Route path='/strategy-builder/*' element={<ProtectedRoute>{(isAdmin || Boolean(permissions.canViewStrategyBuilder)) ? <StrategyStudioPage /> : <Navigate to={(isAdmin || permissions.canViewPortfolio !== false) ? "/portfolio" : "/budget"} replace />}</ProtectedRoute>} />
              <Route path='/portfolio' element={<ProtectedRoute>{(isAdmin || permissions.canViewPortfolio !== false) ? <PortfolioManager /> : <Navigate to="/budget" replace />}</ProtectedRoute>} />
              <Route path='/budget' element={<ProtectedRoute>{(isAdmin || Boolean(permissions.canViewBudget)) ? <CashflowBudgetPage /> : <Navigate to="/portfolio" replace />}</ProtectedRoute>} />
              <Route path='/portfolio-settings' element={<ProtectedRoute><Navigate to="/profile?tab=portfolio_settings" replace /></ProtectedRoute>} />
              <Route path='/admin' element={<ProtectedRoute>{isRealAdmin ? <Settings /> : <Navigate to="/portfolio" replace />}</ProtectedRoute>} />
              <Route path='/settings' element={<ProtectedRoute>{isRealAdmin ? <Settings /> : <Navigate to="/portfolio" replace />}</ProtectedRoute>} />
              <Route path='/profile' element={<ProtectedRoute><Profile /></ProtectedRoute>} />
              {/* Fallback route voor onbekende urls */}
              <Route path='*' element={<Navigate to={(isAdmin || Boolean(permissions.canViewDashboard)) ? "/dashboard" : (isAdmin || permissions.canViewPortfolio !== false) ? "/portfolio" : "/budget"} replace />} />
            </Routes>
          </div>
        </main>

        {/* Mobile Bottom Navigation */}
        {!isLoginPage && (
          <nav className="md:hidden bg-white border-t border-gray-200 flex flex-row justify-around z-50 w-full h-[calc(4rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] shadow-xs">
            {isPortfolioOnlyMobile ? (
              <>
                {permissions.canViewPortfolioOverview !== false && (
                  <button
                    type="button"
                    onClick={() => handleMobilePortfolioTabClick('common')}
                    className={`relative flex flex-col items-center justify-center flex-1 h-full py-1 ${
                      location.pathname.startsWith('/portfolio') && activePortfolioTab === 'common'
                        ? 'text-emerald-600 bg-emerald-50/50'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-emerald-600'
                    }`}
                  >
                    <div className={`absolute top-0 left-0 right-0 h-1 bg-emerald-600 ${location.pathname.startsWith('/portfolio') && activePortfolioTab === 'common' ? 'block' : 'hidden'}`}></div>
                    <i className="ph-fill ph-chart-pie text-2xl mb-1 flex-shrink-0 flex items-center justify-center"></i>
                    <span className="text-[10px] font-bold leading-none">Overzicht</span>
                  </button>
                )}
                {permissions.canViewPortfolioTransactions !== false && (
                  <button
                    type="button"
                    onClick={() => handleMobilePortfolioTabClick('transactions')}
                    className={`relative flex flex-col items-center justify-center flex-1 h-full py-1 ${
                      location.pathname.startsWith('/portfolio') && activePortfolioTab === 'transactions'
                        ? 'text-emerald-600 bg-emerald-50/50'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-emerald-600'
                    }`}
                  >
                    <div className={`absolute top-0 left-0 right-0 h-1 bg-emerald-600 ${location.pathname.startsWith('/portfolio') && activePortfolioTab === 'transactions' ? 'block' : 'hidden'}`}></div>
                    <i className="ph-fill ph-list-dashes text-2xl mb-1 flex-shrink-0 flex items-center justify-center"></i>
                    <span className="text-[10px] font-bold leading-none">Transacties</span>
                  </button>
                )}
                {permissions.canViewPortfolioTaxes !== false && (
                  <button
                    type="button"
                    onClick={() => handleMobilePortfolioTabClick('taxes')}
                    className={`relative flex flex-col items-center justify-center flex-1 h-full py-1 ${
                      location.pathname.startsWith('/portfolio') && activePortfolioTab === 'taxes'
                        ? 'text-emerald-600 bg-emerald-50/50'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-emerald-600'
                    }`}
                  >
                    <div className={`absolute top-0 left-0 right-0 h-1 bg-emerald-600 ${location.pathname.startsWith('/portfolio') && activePortfolioTab === 'taxes' ? 'block' : 'hidden'}`}></div>
                    <div className="relative">
                      <i className="ph-fill ph-receipt text-2xl mb-1 flex-shrink-0 flex items-center justify-center"></i>
                      {hasFiscusAlert && (
                        <span className="absolute -top-0.5 -right-1.5 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white animate-pulse"></span>
                      )}
                    </div>
                    <span className="text-[10px] font-bold leading-none">Belastingen</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {(isAdmin || permissions.canViewPortfolio !== false) && (
                  <MobileBottomLink to="/portfolio" iconClass="ph-fill ph-briefcase" isActive={location.pathname.startsWith('/portfolio')}>
                    Portfolio
                  </MobileBottomLink>
                )}
                {(isAdmin || Boolean(permissions.canViewBudget)) && (
                  <MobileBottomLink to="/budget" iconClass="ph-fill ph-wallet" isActive={location.pathname.startsWith('/budget')}>
                    Budget
                  </MobileBottomLink>
                )}
                {(isAdmin || Boolean(permissions.canViewStrategyBuilder)) && (
                  <MobileBottomLink to="/strategy-builder" iconClass="ph-fill ph-sliders-horizontal" isActive={location.pathname.startsWith('/strategy-builder')}>
                    Strategie builder
                  </MobileBottomLink>
                )}
                {(isAdmin || Boolean(permissions.canViewAnalysis)) && (
                  <MobileBottomLink to="/analysis" iconClass="ph-fill ph-chart-line-up" isActive={location.pathname.startsWith('/analysis')}>
                    Analyse
                  </MobileBottomLink>
                )}
                {(isAdmin || Boolean(permissions.canViewDashboard)) && (
                  <MobileBottomLink to="/dashboard" iconClass="ph-fill ph-squares-four" isActive={location.pathname === '/dashboard' || location.pathname === '/'}>
                    Dashboard
                  </MobileBottomLink>
                )}
              </>
            )}
          </nav>
        )}
      </div>

      {/* Zoekmodal component */}
      {showSearchModal && <SearchModal onClose={handleCloseSearchModal} />}

      {/* Feedback & Roadmap Modal */}
      {showFeedbackModal && (
        <FeedbackModal
          show={showFeedbackModal}
          onCancel={() => setShowFeedbackModal(false)}
        />
      )}

      {/* Eerste-login Module Kiezer & Mijn Modules Modal */}
      <ModuleOnboardingModal
        isOpen={showModuleOnboarding && isAuthenticated && !isLoginPage}
        permissions={permissions}
        appCatalog={appCatalog}
        proFeatures={proFeatures}
        initialModules={enabledModules}
        onComplete={(nextMods) => {
          setEnabledModules(nextMods);
          setShowModuleOnboarding(false);
        }}
      />
    </div>
  );
}

export default App;
