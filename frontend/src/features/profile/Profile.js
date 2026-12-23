import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import http from '../../http-common';
import toast from 'react-hot-toast';
import DataStatusIndicator from '../../components/ui/DataStatusIndicator';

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

  const [linkedProviders, setLinkedProviders] = useState([]);
  const [preferredMethod, setPreferredMethod] = useState('password');
  const [role, setRole] = useState(localStorage.getItem('role') || 'budget_only');

  const [activeTab, setActiveTab] = useState(() => {
    if (localStorage.getItem('must_change_password') === 'true' || window.location.hash === '#security-password-section') {
      return 'security';
    }
    return 'gegevens';
  });
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const userId = localStorage.getItem('userID') || 1;

  // Luister naar de ☰ hamburger-knop in de header (identiek aan Budget & Portfolio)
  useEffect(() => {
    const handleToggleDrawer = () => setMobileDrawerOpen(prev => !prev);
    window.addEventListener('togglePortfolioDrawer', handleToggleDrawer);
    return () => window.removeEventListener('togglePortfolioDrawer', handleToggleDrawer);
  }, []);

  useEffect(() => {
    if (location.hash === '#security-password-section') {
      setActiveTab('security');
    }
  }, [location.hash]);

  const fetchProfile = useCallback(async () => {
    try {
      const res = await http.get(`/auth/profile/${userId}`);
      setUsername(res.data.username || '');
      setEmail(res.data.email || '');
      setPreferredMethod(res.data.preferred_login_method || 'password');
      setLinkedProviders(res.data.linkedProviders || []);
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

  // Google SDK initialisatie enkel wanneer het tabblad Externe Inlogmethodes open staat
  useEffect(() => {
    if (loading || activeTab !== 'providers') return;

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

  const PROFILE_TABS = [
    { id: 'gegevens', label: 'Persoonlijke gegevens', icon: 'ph-user-circle', badge: null },
    { id: 'security', label: 'Beveiliging & Wachtwoord', icon: 'ph-lock-key', badge: mustChangePassword ? '!' : null },
    { id: 'providers', label: 'Externe inlogmethodes', icon: 'ph-plugs-connected', badge: linkedProviders.length > 0 ? linkedProviders.length : null },
    { id: 'region', label: 'Taal & Regio', icon: 'ph-globe', badge: null }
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
            <div className="px-3 py-1 text-[11px] font-black uppercase tracking-wider text-gray-400">
              Mijn Profiel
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
                      ? 'font-black text-blue-600 bg-blue-50/90 shadow-2xs'
                      : 'font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-100/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <i className={`ph-fill ${tab.icon} text-lg shrink-0 ${isActive ? 'text-blue-600' : 'text-gray-400'}`}></i>
                    <span className="truncate">{tab.label}</span>
                  </div>
                  {tab.badge !== null && (
                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                      tab.badge === '!'
                        ? 'bg-amber-500 text-white'
                        : isActive
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-200 text-gray-700'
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
                          ? 'font-black text-blue-600 bg-blue-50/90 shadow-2xs'
                          : 'font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <i className={`ph-fill ${tab.icon} text-lg ${isActive ? 'text-blue-600' : 'text-gray-400'}`}></i>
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

          {/* TAB 1: PERSOONLIJKE GEGEVENS */}
          {activeTab === 'gegevens' && (
            <>
            <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <i className="ph-fill ph-squares-four text-emerald-600 text-lg"></i>
                  <span>Mijn Modules</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kies zelf welke hoofdmodules (zoals Portfolio &amp; Fiscus of Budget) zichtbaar zijn in jouw app.
                </p>
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('openModuleChooser'))}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-2xs transition-all shrink-0"
              >
                Modules aanpassen
              </button>
            </div>
            <div className="bg-white rounded-2xl p-5 sm:p-6 border border-gray-200 shadow-2xs space-y-5">
              <div className="flex items-center gap-4 pb-5 border-b border-gray-100">
                <img
                  className="h-16 w-16 rounded-full object-cover shadow-inner ring-4 ring-blue-100 shrink-0"
                  src={`https://ui-avatars.com/api/?name=${(username || 'User').replace(' ', '+')}&background=2563eb&color=fff&size=128&bold=true`}
                  alt="Avatar"
                />
                <div className="min-w-0">
                  <h2 className="text-lg font-black text-gray-900 truncate">{username || 'Gebruiker'}</h2>
                  <span className="inline-block mt-1 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-bold">
                    {ROLE_LABELS[role] || role}
                  </span>
                </div>
              </div>

              <div className="divide-y divide-gray-100 text-xs">
                {/* Naam */}
                <div className="flex items-center justify-between py-3.5 gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Gebruikersnaam</div>
                    {editingField === 'name' ? (
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        <input
                          type="text"
                          value={tempVal}
                          onChange={e => setTempVal(e.target.value)}
                          className="px-3 py-1.5 text-sm border border-blue-400 rounded-xl outline-none ring-2 ring-blue-100 bg-white font-semibold"
                        />
                        <button
                          disabled={updating}
                          onClick={() => handleQuickSaveField('name')}
                          className="px-3 py-1.5 text-xs font-extrabold bg-blue-600 text-white rounded-xl hover:bg-blue-700"
                        >
                          Opslaan
                        </button>
                        <button
                          onClick={() => setEditingField(null)}
                          className="px-3 py-1.5 text-xs font-bold text-gray-500 hover:text-gray-700"
                        >
                          Annuleren
                        </button>
                      </div>
                    ) : (
                      <div className="text-sm font-black text-gray-900 mt-0.5">{username || 'Niet ingesteld'}</div>
                    )}
                  </div>
                  {editingField !== 'name' && (
                    <button
                      onClick={() => { setEditingField('name'); setTempVal(username); }}
                      className="text-xs font-extrabold text-blue-600 hover:underline shrink-0"
                    >
                      Bewerken
                    </button>
                  )}
                </div>

                {/* E-mailadres */}
                <div className="flex items-center justify-between py-3.5 gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">E-mailadres</div>
                    {editingField === 'email' ? (
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        <input
                          type="email"
                          value={tempVal}
                          onChange={e => setTempVal(e.target.value)}
                          className="px-3 py-1.5 text-sm border border-blue-400 rounded-xl outline-none ring-2 ring-blue-100 bg-white font-semibold"
                        />
                        <button
                          disabled={updating}
                          onClick={() => handleQuickSaveField('email')}
                          className="px-3 py-1.5 text-xs font-extrabold bg-blue-600 text-white rounded-xl hover:bg-blue-700"
                        >
                          Opslaan
                        </button>
                        <button
                          onClick={() => setEditingField(null)}
                          className="px-3 py-1.5 text-xs font-bold text-gray-500 hover:text-gray-700"
                        >
                          Annuleren
                        </button>
                      </div>
                    ) : (
                      <div className="text-sm font-black text-gray-900 mt-0.5">{email || 'Nog geen e-mailadres ingesteld'}</div>
                    )}
                  </div>
                  {editingField !== 'email' && (
                    <button
                      onClick={() => { setEditingField('email'); setTempVal(email); }}
                      className="text-xs font-extrabold text-blue-600 hover:underline shrink-0"
                    >
                      Bewerken
                    </button>
                  )}
                </div>

                {/* Snelkoppeling naar Beveiliging */}
                <div className="flex items-center justify-between py-3.5 gap-3">
                  <div>
                    <div className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Wachtwoord</div>
                    <div className="text-sm font-black text-gray-900 mt-0.5 tracking-widest">••••••••</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('security')}
                    className="text-xs font-extrabold text-blue-600 hover:underline shrink-0"
                  >
                    Wijzigen →
                  </button>
                </div>
              </div>
            </div>
            </>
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
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-black rounded-xl shadow-xs transition-colors disabled:opacity-50"
                >
                  {updating ? 'Opslaan...' : 'Wachtwoord Opslaan'}
                </button>
              </form>

              <div className="pt-4 border-t border-gray-100 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-black text-gray-900">Tweefactorauthenticatie (2FA)</div>
                  <p className="text-gray-500 mt-0.5">Extra beveiliging met een authenticator-app.</p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-slate-100 text-gray-500 text-[11px] font-bold shrink-0">
                  Binnenkort
                </span>
              </div>
            </div>
          )}

          {/* TAB 3: EXTERNE INLOGMETHODES */}
          {activeTab === 'providers' && (
            <div className="bg-white rounded-2xl p-5 sm:p-6 border border-gray-200 shadow-2xs space-y-5 text-xs">
              <div>
                <h2 className="text-base font-black text-gray-900">🔗 Externe inlogmethodes</h2>
                <p className="text-gray-500 mt-0.5">
                  Koppel optioneel je Google- of Microsoft-account om sneller in te loggen zonder wachtwoord in te typen.
                </p>
              </div>

              <div className="space-y-3">
                {/* Google */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-white border border-gray-200 flex items-center justify-center font-black text-blue-600 text-base">
                      G
                    </div>
                    <div>
                      <div className="font-black text-gray-900">Google</div>
                      <div className="text-[11px] text-gray-500">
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
                <div className="p-4 rounded-2xl bg-slate-50 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-white border border-gray-200 flex items-center justify-center font-black text-indigo-600 text-base">
                      M
                    </div>
                    <div>
                      <div className="font-black text-gray-900">Microsoft</div>
                      <div className="text-[11px] text-gray-500">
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
                      className="px-3.5 py-2 rounded-xl bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 font-bold shadow-2xs"
                    >
                      Microsoft koppelen
                    </button>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-gray-100 space-y-2">
                <div className="font-black text-gray-900">Standaard inlogmethode</div>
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
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: TAAL & REGIO */}
          {activeTab === 'region' && (
            <div className="bg-white rounded-2xl p-5 sm:p-6 border border-gray-200 shadow-2xs space-y-4 text-xs">
              <div>
                <h2 className="text-base font-black text-gray-900">🌍 Taal &amp; Regio</h2>
                <p className="text-gray-500 mt-0.5">Weergave-instellingen voor taal en valuta.</p>
              </div>
              <div className="divide-y divide-gray-100">
                <div className="py-3 flex items-center justify-between">
                  <span className="font-bold text-gray-700">Taal</span>
                  <span className="font-black text-gray-900">Nederlands (BE / NL)</span>
                </div>
                <div className="py-3 flex items-center justify-between">
                  <span className="font-bold text-gray-700">Standaard valuta</span>
                  <span className="font-black text-gray-900">EUR (€)</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Profile;
