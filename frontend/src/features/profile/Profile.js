import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import http from '../../http-common';
import toast from 'react-hot-toast';
import DataStatusIndicator from '../../components/ui/DataStatusIndicator';
import PortfolioSettings from '../settings/PortfolioSettings';

const ROLE_LABELS = {
  admin: '👑 Beheerder (Volledige toegang)',
  pro: '⚡ Pro (Budget, Portfolio & Strategie Advies)',
  starter: '📊 Starter (Budget & Portfolio)',
  budget_only: '💳 Enkel Budget & Cashflow',
  demo: '👁️ Demo Account (Alleen-lezen)'
};

const Profile = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const [username, setUsername] = useState(localStorage.getItem('username') || '');
  const [email, setEmail] = useState('');
  const [editingField, setEditingField] = useState(null); // 'name' | 'email' | null
  const [tempVal, setTempVal] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [mustChangePassword, setMustChangePassword] = useState(() => localStorage.getItem('must_change_password') === 'true');

  // 2FA (Authenticator App / TOTP) state
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpSetupData, setTotpSetupData] = useState(null); // { qrDataUrl, secret }
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [totpDisableCode, setTotpDisableCode] = useState('');
  const [totpLoading, setTotpLoading] = useState(false);

  const [linkedProviders, setLinkedProviders] = useState([]);
  const [preferredMethod, setPreferredMethod] = useState('password');
  const [role, setRole] = useState(localStorage.getItem('role') || 'budget_only');

  const normalizeProfileTab = (rawTab) => {
    if (rawTab === 'providers') return 'security';
    if (rawTab === 'region') return 'gegevens';
    if (['gegevens', 'portfolio_settings', 'security'].includes(rawTab)) return rawTab;
    return null;
  };

  const [activeTab, setActiveTab] = useState(() => {
    const urlTab = normalizeProfileTab(new URLSearchParams(window.location.search).get('tab'));
    if (urlTab) return urlTab;
    if (localStorage.getItem('must_change_password') === 'true' || window.location.hash === '#security-password-section') {
      return 'security';
    }
    return 'gegevens';
  });
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const userId = localStorage.getItem('userID') || 1;
  const isAdmin = Number(userId) === 1 || role === 'admin';
  const [userPerms] = useState(() => {
    try {
      const raw = localStorage.getItem('user_permissions');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const selectableModulesCount = isAdmin
    ? 5
    : ['canViewPortfolio', 'canViewBudget', 'canViewAnalysis', 'canViewStrategyBuilder', 'canViewDashboard']
        .filter((k) => Boolean(userPerms[k])).length;

  // Luister naar de ☰ hamburger-knop in de header (identiek aan Budget & Portfolio)
  useEffect(() => {
    const handleToggleDrawer = () => setMobileDrawerOpen(prev => !prev);
    window.addEventListener('togglePortfolioDrawer', handleToggleDrawer);
    return () => window.removeEventListener('togglePortfolioDrawer', handleToggleDrawer);
  }, []);

  useEffect(() => {
    const urlTab = normalizeProfileTab(new URLSearchParams(location.search).get('tab'));
    if (urlTab) {
      setActiveTab(urlTab);
    } else if (location.hash === '#security-password-section') {
      setActiveTab('security');
    }
  }, [location.hash, location.search]);

  const fetchProfile = useCallback(async () => {
    try {
      const res = await http.get(`/auth/profile/${userId}`);
      setUsername(res.data.username || '');
      setEmail(res.data.email || '');
      setPreferredMethod(res.data.preferred_login_method || 'password');
      setLinkedProviders(res.data.linkedProviders || []);
      setTotpEnabled(Boolean(res.data.totp_enabled));
      if (res.data.must_change_password !== undefined) {
        const mustChange = Boolean(res.data.must_change_password);
        setMustChangePassword(mustChange);
        localStorage.setItem('must_change_password', String(mustChange));
        if (mustChange) setActiveTab('security');
      }
      if (res.data.role) {
        setRole(res.data.role);
        localStorage.setItem('role', res.data.role);
      }
    } catch (err) {
      console.error('Fout bij laden profiel:', err);
      toast.error('Fout bij laden van profielgegevens.', { id: 'profile-load-error' });
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  const handleGoogleLinkResponse = useCallback(async (response) => {
    if (!response.credential) return;
    setUpdating(true);
    try {
      const res = await http.post(`/auth/google/link`, { token: response.credential });
      toast.success(res.data.message || 'Google-account gekoppeld.');
      await fetchProfile();
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.message || 'Fout bij koppelen Google-account.');
    } finally {
      setUpdating(false);
    }
  }, [fetchProfile]);

  // Google SDK initialisatie wanneer het tabblad Inloggen & Beveiliging open staat
  useEffect(() => {
    if (loading || activeTab !== 'security') return;

    const isGoogleLinked = linkedProviders.includes('google');
    if (!isGoogleLinked && window.google) {
      try {
        window.google.accounts.id.initialize({
          client_id: process.env.REACT_APP_GOOGLE_CLIENT_ID || 'your_google_client_id.apps.googleusercontent.com',
          callback: handleGoogleLinkResponse
        });

        setTimeout(() => {
          const container = document.getElementById('google-link-btn-container');
          if (container) {
            container.innerHTML = '';
            window.google.accounts.id.renderButton(
              container,
              {
                theme: 'outline',
                size: 'medium',
                text: 'continue_with',
                shape: 'rectangular'
              }
            );
          }
        }, 100);
      } catch (err) {
        console.error('Fout bij initialiseren Google SDK:', err);
      }
    }
  }, [linkedProviders, loading, activeTab, handleGoogleLinkResponse]);

  const handleMicrosoftLink = () => {
    const clientId = process.env.REACT_APP_MICROSOFT_CLIENT_ID || 'your_microsoft_client_id';
    const redirectUri = encodeURIComponent(window.location.origin + '/microsoft-callback');
    const authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${clientId}&response_type=token&redirect_uri=${redirectUri}&scope=openid%20profile%20User.Read`;

    const width = 600;
    const height = 650;
    const left = window.screen.width / 2 - width / 2;
    const top = window.screen.height / 2 - height / 2;

    const popup = window.open(
      authUrl,
      'MicrosoftLinkPopup',
      `width=${width},height=${height},left=${left},top=${top},status=no,resizable=yes`
    );

    if (!popup) {
      toast.error('Popup blocker is actief. Sta popups toe voor deze website.');
      return;
    }

    const handleMessage = async (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data && event.data.type === 'microsoft-token') {
        const token = event.data.token;
        window.removeEventListener('message', handleMessage);

        setUpdating(true);
        try {
          const res = await http.post(`/auth/microsoft/link`, { token });
          toast.success(res.data.message || 'Microsoft-account gekoppeld.');
          await fetchProfile();
        } catch (err) {
          console.error(err);
          toast.error(err.response?.data?.message || 'Fout bij koppelen Microsoft-account.');
        } finally {
          setUpdating(false);
        }
      } else if (event.data && event.data.type === 'microsoft-error') {
        window.removeEventListener('message', handleMessage);
        toast.error(event.data.description || 'Koppelen geannuleerd.');
      }
    };

    window.addEventListener('message', handleMessage);
  };

  const handleUnlink = async (provider) => {
    if (!window.confirm(`Weet je zeker dat je jouw ${provider === 'google' ? 'Google' : 'Microsoft'}-account wilt ontkoppelen?`)) {
      return;
    }
    setUpdating(true);
    try {
      const res = await http.delete(`/auth/provider/${provider}`);
      toast.success(res.data.message || 'Account ontkoppeld.');
      await fetchProfile();
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.message || 'Fout bij ontkoppelen.');
    } finally {
      setUpdating(false);
    }
  };

  const handlePreferenceChange = async (method) => {
    setUpdating(true);
    try {
      await http.put(`/auth/preference`, { preferredMethod: method });
      toast.success('Inlogvoorkeur bijgewerkt.');
      localStorage.setItem('preferredLoginMethod', method);
      setPreferredMethod(method);
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.message || 'Fout bij bijwerken voorkeur.');
    } finally {
      setUpdating(false);
    }
  };

  const handleQuickSaveField = async (field) => {
    setUpdating(true);
    try {
      const updatedUsername = field === 'name' ? tempVal.trim() : username;
      const updatedEmail = field === 'email' ? tempVal.trim() : email;

      await http.put(`/auth/profile/${userId}`, {
        username: updatedUsername,
        email: updatedEmail
      });
      if (field === 'name') {
        setUsername(updatedUsername);
        localStorage.setItem('username', updatedUsername);
        window.dispatchEvent(new Event('authChanged'));
      }
      if (field === 'email') {
        setEmail(updatedEmail);
      }
      setEditingField(null);
      toast.success(`${field === 'name' ? 'Naam' : 'E-mailadres'} succesvol bijgewerkt!`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Fout bij opslaan.');
    } finally {
      setUpdating(false);
    }
  };

  const handleSavePassword = async (e) => {
    e.preventDefault();
    if (confirmPassword && newPassword !== confirmPassword) {
      toast.error('De nieuwe wachtwoorden komen niet overeen.');
      return;
    }
    if (newPassword.length < 6) {
      toast.error('Kies een wachtwoord van minstens 6 tekens.');
      return;
    }
    setUpdating(true);
    try {
      const wasFirstLogin = mustChangePassword;
      await http.put(`/auth/password/${userId}`, { currentPassword, newPassword });
      toast.success('Wachtwoord succesvol gewijzigd!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMustChangePassword(false);
      localStorage.setItem('must_change_password', 'false');
      window.dispatchEvent(new Event('authChanged'));
      if (wasFirstLogin) {
        navigate(role === 'budget_only' ? '/budget' : '/portfolio');
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Fout bij wijzigen wachtwoord.');
    } finally {
      setUpdating(false);
    }
  };

  const handleStart2FASetup = async () => {
    setTotpLoading(true);
    try {
      const res = await http.post('/auth/2fa/setup');
      setTotpSetupData({ qrDataUrl: res.data.qrDataUrl, secret: res.data.secret });
      setTotpCodeInput('');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon 2FA QR-code niet genereren.');
    } finally {
      setTotpLoading(false);
    }
  };

  const handleEnable2FA = async (e) => {
    e.preventDefault();
    if (!totpCodeInput.trim()) return;
    setTotpLoading(true);
    try {
      const res = await http.post('/auth/2fa/enable', { code: totpCodeInput.trim() });
      setTotpEnabled(true);
      setTotpSetupData(null);
      setTotpCodeInput('');
      toast.success(res.data?.message || 'Tweestapsverificatie (2FA) is geactiveerd!');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Ongeldige 6-cijferige code.');
    } finally {
      setTotpLoading(false);
    }
  };

  const handleDisable2FA = async (e) => {
    e.preventDefault();
    if (!totpDisableCode.trim()) return;
    setTotpLoading(true);
    try {
      const res = await http.post('/auth/2fa/disable', { code: totpDisableCode.trim() });
      setTotpEnabled(false);
      setTotpDisableCode('');
      toast.success(res.data?.message || 'Tweestapsverificatie (2FA) is uitgeschakeld.');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Kon 2FA niet uitschakelen.');
    } finally {
      setTotpLoading(false);
    }
  };

  const PROFILE_TABS = [
    { id: 'gegevens', label: 'Profiel & Voorkeuren', icon: 'ph-user-circle', badge: null },
    { id: 'portfolio_settings', label: 'Beleggingsinstellingen', icon: 'ph-sliders', badge: null },
    { id: 'security', label: 'Inloggen & Beveiliging', icon: 'ph-shield-check', badge: mustChangePassword ? '!' : (totpEnabled ? '2FA' : null) }
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm font-bold text-gray-500">
        <i className="ph-bold ph-spinner animate-spin text-xl mr-2 text-blue-600"></i>
        Profiel laden...
      </div>
    );
  }

  return (
    <div className="font-sans text-gray-900 w-full">
      <div className="flex flex-col md:flex-row items-start gap-4 lg:gap-5 w-full -mt-1">
        {/* Linkse Zijkolom (Desktop — zelfde stijl als Budget & Portfolio) */}
        <aside className="hidden md:flex flex-col w-52 lg:w-56 shrink-0 sticky top-2 h-[calc(100vh-7.5rem)] max-h-[calc(100vh-7.5rem)] justify-between -ml-1 lg:-ml-2 pb-1">
          <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-0.5 pr-1">
            <div className="px-3 py-1 text-[11px] font-black uppercase tracking-wider text-slate-400">
              Instellingen
            </div>
            {PROFILE_TABS.map(tab => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-sm transition-all text-left ${
                    isActive
                      ? 'font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/70 shadow-2xs'
                      : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <i className={`ph-fill ${tab.icon} text-lg shrink-0 ${isActive ? 'text-emerald-600' : 'text-slate-400'}`}></i>
                    <span className="truncate">{tab.label}</span>
                  </div>
                  {tab.badge !== null && (
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                      tab.badge === '!'
                        ? 'bg-amber-500 text-white'
                        : isActive
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}>
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

        </aside>

        {/* Mobiele Deeltabs Drawer (via ☰ in header) */}
        {mobileDrawerOpen && (
          <div className="md:hidden fixed top-14 bottom-[calc(4rem+env(safe-area-inset-bottom))] left-0 right-0 z-40 flex">
            <div className="w-72 max-w-[85vw] bg-white h-full shadow-2xl flex flex-col p-4 z-40 animate-slide-in overflow-y-auto min-h-0 border-r border-gray-200">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100 mb-3 shrink-0">
                <span className="font-black text-gray-900 text-base">Mijn Profiel</span>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                >
                  <i className="ph-bold ph-x text-lg"></i>
                </button>
              </div>
              <div className="space-y-1 shrink-0">
                {PROFILE_TABS.map(tab => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(tab.id);
                        setMobileDrawerOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm transition-all text-left ${
                        isActive
                          ? 'font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/70 shadow-2xs'
                          : 'font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <i className={`ph-fill ${tab.icon} text-lg ${isActive ? 'text-emerald-600' : 'text-slate-400'}`}></i>
                        <span className="truncate">{tab.label}</span>
                      </div>
                      {tab.badge !== null && (
                        <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                          tab.badge === '!' ? 'bg-amber-500 text-white' : 'bg-gray-200 text-gray-700'
                        }`}>
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex-1 bg-slate-900/40 backdrop-blur-[1px]" onClick={() => setMobileDrawerOpen(false)} />
          </div>
        )}

        {/* Rechtse Inhoud */}
        <div className="flex-1 min-w-0 w-full space-y-4 pb-10">
          {mustChangePassword && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-sm font-black text-amber-950 flex items-center gap-2">
                  <i className="ph-fill ph-key text-amber-600 text-lg"></i>
                  <span>Kies direct je eigen wachtwoord</span>
                </div>
                <p className="text-xs text-amber-900 leading-relaxed">
                  Je bent ingelogd met een tijdelijk wachtwoord. Stel hieronder je persoonlijke wachtwoord in — daarna ga je meteen verder naar je Budget-overzicht.
                </p>
              </div>
              {activeTab !== 'security' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('security')}
                  className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-extrabold whitespace-nowrap shadow-2xs"
                >
                  Wachtwoord kiezen →
                </button>
              )}
            </div>
          )}

          {/* TAB 1: PROFIEL & VOORKEUREN */}
          {activeTab === 'gegevens' && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/80 shadow-sm space-y-5">
                <div className="flex items-center gap-4 pb-5 border-b border-slate-100">
                  <img
                    className="h-16 w-16 rounded-full object-cover shadow-inner ring-4 ring-emerald-100 shrink-0"
                    src={`https://ui-avatars.com/api/?name=${(username || 'User').replace(' ', '+')}&background=059669&color=fff&size=128&bold=true`}
                    alt="Avatar"
                  />
                  <div className="min-w-0">
                    <h2 className="text-lg font-extrabold text-slate-900 truncate">{username || 'Gebruiker'}</h2>
                    <span className="inline-block mt-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
                      {ROLE_LABELS[role] || role}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 text-xs">
                  {/* Naam */}
                  <div className="flex items-center justify-between py-3.5 gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Gebruikersnaam</div>
                      {editingField === 'name' ? (
                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                          <input
                            type="text"
                            value={tempVal}
                            onChange={e => setTempVal(e.target.value)}
                            className="px-3 py-1.5 text-sm border border-emerald-400 rounded-xl outline-none ring-2 ring-emerald-100 bg-white font-semibold"
                          />
                          <button
                            disabled={updating}
                            onClick={() => handleQuickSaveField('name')}
                            className="px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700"
                          >
                            Opslaan
                          </button>
                          <button
                            onClick={() => setEditingField(null)}
                            className="px-3 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-700"
                          >
                            Annuleren
                          </button>
                        </div>
                      ) : (
                        <div className="text-sm font-extrabold text-slate-900 mt-0.5">{username || 'Niet ingesteld'}</div>
                      )}
                    </div>
                    {editingField !== 'name' && (
                      <button
                        onClick={() => { setEditingField('name'); setTempVal(username); }}
                        className="text-xs font-bold text-emerald-700 hover:underline shrink-0"
                      >
                        Bewerken
                      </button>
                    )}
                  </div>

                  {/* E-mailadres */}
                  <div className="flex items-center justify-between py-3.5 gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">E-mailadres</div>
                      {editingField === 'email' ? (
                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                          <input
                            type="email"
                            value={tempVal}
                            onChange={e => setTempVal(e.target.value)}
                            className="px-3 py-1.5 text-sm border border-emerald-400 rounded-xl outline-none ring-2 ring-emerald-100 bg-white font-semibold"
                          />
                          <button
                            disabled={updating}
                            onClick={() => handleQuickSaveField('email')}
                            className="px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700"
                          >
                            Opslaan
                          </button>
                          <button
                            onClick={() => setEditingField(null)}
                            className="px-3 py-1.5 text-xs font-bold text-slate-500 hover:text-slate-700"
                          >
                            Annuleren
                          </button>
                        </div>
                      ) : (
                        <div className="text-sm font-extrabold text-slate-900 mt-0.5">{email || 'Nog geen e-mailadres ingesteld'}</div>
                      )}
                    </div>
                    {editingField !== 'email' && (
                      <button
                        onClick={() => { setEditingField('email'); setTempVal(email); }}
                        className="text-xs font-bold text-emerald-700 hover:underline shrink-0"
                      >
                        Bewerken
                      </button>
                    )}
                  </div>

                  {/* Taal & Regio compact ingebouwd */}
                  <div className="flex items-center justify-between py-3.5 gap-3">
                    <div>
                      <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Taal &amp; Regio</div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5">Nederlands (BE / NL) • EUR (€)</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('portfolio_settings')}
                      className="text-xs font-bold text-emerald-700 hover:underline shrink-0"
                    >
                      Valuta wijzigen →
                    </button>
                  </div>

                  {/* Snelkoppeling naar Inloggen & Beveiliging */}
                  <div className="flex items-center justify-between py-3.5 gap-3">
                    <div>
                      <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Beveiliging &amp; Inlogmethodes</div>
                      <div className="text-sm font-bold text-slate-900 mt-0.5 flex items-center gap-2">
                        <span>Wachtwoord{totpEnabled ? ' + 2FA Actief' : ''}</span>
                        {linkedProviders.length > 0 && (
                          <span className="text-[11px] font-semibold text-slate-500">
                            ({linkedProviders.join(', ')})
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('security')}
                      className="text-xs font-bold text-emerald-700 hover:underline shrink-0"
                    >
                      Beheren →
                    </button>
                  </div>
                </div>
              </div>

              {/* App-weergave / Modules (enkel tonen wanneer gebruiker meerdere modules kan kiezen) */}
              {selectableModulesCount > 1 && (
                <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/80 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                      <i className="ph-fill ph-squares-four text-emerald-600 text-lg"></i>
                      <span>App-weergave &amp; Modules</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Kies zelf welke hoofdmodules zichtbaar zijn in je navigatiebalk en in welke volgorde.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new Event('openModuleChooser'))}
                    className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold rounded-xl shadow-2xs transition-all shrink-0"
                  >
                    Modules aanpassen
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: BEVEILIGING & WACHTWOORD */}
          {activeTab === 'security' && (
            <div id="security-password-section" className="bg-white rounded-2xl p-5 sm:p-6 border border-gray-200 shadow-2xs space-y-5">
              <div>
                <h2 className="text-base font-black text-gray-900">🔐 Wachtwoord wijzigen</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Kies een sterk persoonlijk wachtwoord van minstens 6 tekens.
                </p>
              </div>

              <form onSubmit={handleSavePassword} className="space-y-3.5 max-w-md text-xs">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">
                    {mustChangePassword ? 'Tijdelijk wachtwoord' : 'Huidig wachtwoord'}
                  </label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-gray-300 rounded-xl font-semibold text-gray-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Nieuw wachtwoord</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minstens 6 tekens"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-gray-300 rounded-xl font-semibold text-gray-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">Bevestig nieuw wachtwoord</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Herhaal nieuw wachtwoord"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-gray-300 rounded-xl font-semibold text-gray-900 outline-none focus:border-blue-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={updating}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-colors disabled:opacity-50"
                >
                  {updating ? 'Opslaan...' : 'Wachtwoord Opslaan'}
                </button>
              </form>

              {/* Tweestapsverificatie (2FA — Google Authenticator / Authy / Apple Passwords) */}
              <div className="pt-5 border-t border-slate-100 space-y-4 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                      <i className="ph-fill ph-shield-check text-emerald-600 text-lg"></i>
                      <span>Tweestapsverificatie (2FA — Authenticator App)</span>
                    </div>
                    <p className="text-slate-500 mt-0.5 leading-relaxed">
                      Bescherm je account extra tegen hackers met Google Authenticator, Microsoft Authenticator, Authy of Apple Wachtwoorden.
                    </p>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-[11px] font-extrabold shrink-0 border w-fit ${
                    totpEnabled
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}>
                    {totpEnabled ? '✓ Actief (Beschermd)' : 'Uitgeschakeld'}
                  </span>
                </div>

                {!totpEnabled && !totpSetupData && (
                  <button
                    type="button"
                    disabled={totpLoading}
                    onClick={handleStart2FASetup}
                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm transition-all flex items-center gap-2 disabled:opacity-50"
                  >
                    <i className="ph-bold ph-qr-code text-base"></i>
                    <span>{totpLoading ? 'QR-code genereren...' : '2FA Inschakelen met QR-code'}</span>
                  </button>
                )}

                {!totpEnabled && totpSetupData && (
                  <div className="p-4 sm:p-5 rounded-2xl bg-[#F7F8FA] border border-slate-200 space-y-4 max-w-lg">
                    <div className="flex flex-col sm:flex-row items-center gap-4">
                      <div className="bg-white p-2.5 rounded-2xl border border-slate-200 shadow-2xs shrink-0">
                        <img src={totpSetupData.qrDataUrl} alt="2FA QR Code" className="w-40 h-40" />
                      </div>
                      <div className="space-y-2 text-xs text-slate-600">
                        <div className="font-extrabold text-slate-900">Stap 1: Scan de QR-code</div>
                        <p className="leading-relaxed">
                          Open Google Authenticator, Authy of Apple Wachtwoorden en scan deze QR-code.
                        </p>
                        <div className="p-2 bg-white rounded-lg border border-slate-200">
                          <div className="text-[10px] font-bold uppercase text-slate-400">Of voer sleutel handmatig in:</div>
                          <code className="font-mono text-[11px] font-bold text-slate-800 break-all">{totpSetupData.secret}</code>
                        </div>
                      </div>
                    </div>

                    <form onSubmit={handleEnable2FA} className="space-y-2.5 pt-2 border-t border-slate-200">
                      <label className="block font-extrabold text-slate-900">
                        Stap 2: Vul de 6-cijferige code uit je app in ter bevestiging
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          required
                          value={totpCodeInput}
                          onChange={(e) => setTotpCodeInput(e.target.value.replace(/\D/g, ''))}
                          placeholder="123456"
                          className="w-36 px-3.5 py-2 bg-white border border-slate-300 rounded-xl font-mono text-base font-extrabold tracking-widest text-center text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                        <button
                          type="submit"
                          disabled={totpLoading || totpCodeInput.length !== 6}
                          className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm disabled:opacity-50"
                        >
                          {totpLoading ? 'Controleren...' : 'Bevestig & Activeer'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setTotpSetupData(null)}
                          className="px-3 py-2 text-slate-500 hover:text-slate-700 font-bold"
                        >
                          Annuleren
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {totpEnabled && (
                  <form onSubmit={handleDisable2FA} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 max-w-md space-y-2.5">
                    <div className="font-bold text-slate-800">2FA uitschakelen</div>
                    <p className="text-[11px] text-slate-500">
                      Vul een geldige 6-cijferige code uit je Authenticator-app in om 2FA uit te schakelen.
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={totpDisableCode}
                        onChange={(e) => setTotpDisableCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="6-cijferige code"
                        className="w-36 px-3 py-2 bg-white border border-slate-300 rounded-xl font-mono text-xs font-bold tracking-widest text-center outline-none focus:ring-2 focus:ring-rose-400"
                      />
                      <button
                        type="submit"
                        disabled={totpLoading || totpDisableCode.length !== 6}
                        className="px-3.5 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold rounded-xl text-xs disabled:opacity-50"
                      >
                        {totpLoading ? 'Bezig...' : 'Uitschakelen'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
              {/* Externe inlogmethodes (Google / Microsoft) & Standaard inlogmethode — samengevoegd in Inloggen & Beveiliging */}
              <div className="pt-5 border-t border-slate-100 space-y-4 text-xs">
                <div>
                  <div className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                    <i className="ph-fill ph-plugs-connected text-emerald-600 text-lg"></i>
                    <span>Externe inlogmethodes (Google &amp; Microsoft)</span>
                  </div>
                  <p className="text-slate-500 mt-0.5 leading-relaxed">
                    Koppel optioneel je Google- of Microsoft-account om sneller in te loggen zonder wachtwoord in te typen.
                  </p>
                </div>

                <div className="space-y-3">
                  {/* Google */}
                  <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center font-black text-emerald-700 text-base">
                        G
                      </div>
                      <div>
                        <div className="font-extrabold text-slate-900">Google</div>
                        <div className="text-[11px] text-slate-500">
                          {linkedProviders.includes('google') ? 'Gekoppeld aan jouw account' : 'Niet gekoppeld'}
                        </div>
                      </div>
                    </div>
                    {linkedProviders.includes('google') ? (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={() => handleUnlink('google')}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold"
                      >
                        Ontkoppelen
                      </button>
                    ) : (
                      <div id="google-link-btn-container"></div>
                    )}
                  </div>

                  {/* Microsoft */}
                  <div className="p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center font-black text-slate-800 text-base">
                        M
                      </div>
                      <div>
                        <div className="font-extrabold text-slate-900">Microsoft</div>
                        <div className="text-[11px] text-slate-500">
                          {linkedProviders.includes('microsoft') ? 'Gekoppeld aan jouw account' : 'Niet gekoppeld'}
                        </div>
                      </div>
                    </div>
                    {linkedProviders.includes('microsoft') ? (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={() => handleUnlink('microsoft')}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold"
                      >
                        Ontkoppelen
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={updating}
                        onClick={handleMicrosoftLink}
                        className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-bold shadow-2xs"
                      >
                        Microsoft koppelen
                      </button>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="font-extrabold text-slate-900">Standaard inlogmethode</div>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'password', label: '🔑 Wachtwoord' },
                      ...(linkedProviders.includes('google') ? [{ id: 'google', label: 'Google' }] : []),
                      ...(linkedProviders.includes('microsoft') ? [{ id: 'microsoft', label: 'Microsoft' }] : [])
                    ].map(m => (
                      <button
                        key={m.id}
                        type="button"
                        disabled={updating}
                        onClick={() => handlePreferenceChange(m.id)}
                        className={`px-3.5 py-2 rounded-xl border font-bold transition-colors ${
                          preferredMethod === m.id
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: BELEGGINGSINSTELLINGEN (CAP, Broker TOB & Dividend RV, Valuta, Orderregels) */}
          {activeTab === 'portfolio_settings' && (
            <PortfolioSettings />
          )}
        </div>
      </div>
    </div>
  );
};

export default Profile;
