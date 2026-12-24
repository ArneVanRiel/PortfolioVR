import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useNavigate, Link } from 'react-router-dom';
import { BrandLogoMark, AuthHeroIllustration } from '../../../components/ui/BrandVisuals';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';

const LoginPageTest = () => {
    const [mode, setMode] = useState('login'); // 'login' | 'register'
    const [step, setStep] = useState(1); // 1 = inloggegevens, 2 = OTP
    const [username, setUsername] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState(''); 
    const [confirmPassword, setConfirmPassword] = useState('');
    const [otp, setOtp] = useState('');
    const [temp2faToken, setTemp2faToken] = useState('');
    const [rememberMe, setRememberMe] = useState(true);
    
    const [allowPublicLogin, setAllowPublicLogin] = useState(false);
    const [allowPublicRegister, setAllowPublicRegister] = useState(false);
    const [publicAccessChecked, setPublicAccessChecked] = useState(false);
    const [loginDisabledMessage, setLoginDisabledMessage] = useState(
        'Aanmelden voor reguliere gebruikers staat momenteel uit. De app is tijdelijk enkel toegankelijk voor beheerders.'
    );
    const [registerDisabledMessage, setRegisterDisabledMessage] = useState(
        'Nieuwe registraties staan momenteel uit. Heb je al een account? Log dan in via het tabblad Inloggen.'
    );
    const [loading, setLoading] = useState(false);
    const [alert, setAlert] = useState(null);
    
    // Voorkeursinlogmethode uitlezen van localStorage
    const [preferredMethod, setPreferredMethod] = useState(() => {
        return localStorage.getItem('preferredLoginMethod') || 'password';
    });

    const navigate = useNavigate();

    // Haal bij laden de publieke toegangsstatus (inloggen & registreren apart) op
    useEffect(() => {
        let active = true;
        axios.get(`${API_URL}/auth/public-status`)
            .then((res) => {
                if (!active) return;
                const loginEnabled = typeof res.data?.allowPublicLogin === 'boolean'
                    ? res.data.allowPublicLogin
                    : Boolean(res.data?.allowPublicAccess);
                const registerEnabled = typeof res.data?.allowPublicRegister === 'boolean'
                    ? res.data.allowPublicRegister
                    : Boolean(res.data?.allowPublicAccess);
                setAllowPublicLogin(loginEnabled);
                setAllowPublicRegister(registerEnabled);
                if (res.data?.loginMessage) setLoginDisabledMessage(res.data.loginMessage);
                if (res.data?.registerMessage) setRegisterDisabledMessage(res.data.registerMessage);
            })
            .catch(() => {
                if (!active) return;
                setAllowPublicLogin(false);
                setAllowPublicRegister(false);
            })
            .finally(() => {
                if (active) setPublicAccessChecked(true);
            });
        return () => { active = false; };
    }, []);

    // Verwijder de alert automatisch na 4 seconden
    useEffect(() => {
        if (alert) {
            const timer = setTimeout(() => setAlert(null), 4000);
            return () => clearTimeout(timer);
        }
    }, [alert]);

    // Google SDK initialisatie voor inloggen
    useEffect(() => {
        if (step !== 1) return;

        const initGoogle = () => {
            if (!window.google) return false;
            try {
                window.google.accounts.id.initialize({
                    client_id: process.env.REACT_APP_GOOGLE_CLIENT_ID || 'your_google_client_id.apps.googleusercontent.com',
                    callback: handleGoogleLoginResponse
                });
                
                // Render knop in de Google container (indien getoond)
                const googleBtnContainer = document.getElementById("google-signin-btn-container");
                if (googleBtnContainer) {
                    window.google.accounts.id.renderButton(
                        googleBtnContainer,
                        { 
                            theme: "outline", 
                            size: "large", 
                            text: "signin_with",
                            shape: "rectangular",
                            width: 384
                        }
                    );
                }
                return true;
            } catch (err) {
                console.error("Fout bij laden Google login:", err);
                return true;
            }
        };

        // Probeer direct te initialiseren
        if (initGoogle()) return;

        // Als google nog niet geladen is, check elke 100ms
        const interval = setInterval(() => {
            if (initGoogle()) {
                clearInterval(interval);
            }
        }, 100);

        return () => clearInterval(interval);
    }, [preferredMethod, step]);

    const handleLoginSuccess = (token, userID, role, name, strategyMode = 'portfolio_only', permissions = null, defaultCurrency = 'EUR', mustChangePassword = false) => {
        localStorage.setItem('token', token);
        localStorage.setItem('userID', userID);
        localStorage.setItem('role', Number(userID) === 1 ? 'admin' : role);
        localStorage.setItem('username', name);
        localStorage.setItem('strategy_mode', Number(userID) === 1 ? 'full_access' : strategyMode);
        localStorage.setItem('must_change_password', String(Boolean(mustChangePassword)));
        // Zorg dat een eventuele admin-preview van een vorige sessie gewist is
        localStorage.removeItem('admin_preview_role');
        localStorage.removeItem('admin_preview_role_name');
        localStorage.removeItem('admin_preview_permissions');

        if (defaultCurrency) {
            localStorage.setItem('preferred_currency', defaultCurrency);
        }
        if (permissions) {
            localStorage.setItem('user_permissions', JSON.stringify(permissions));
        }

        if (role === 'demo') {
            localStorage.setItem('incognito', 'true');
        }

        window.dispatchEvent(new Event('authChanged'));
        if (mustChangePassword && Number(userID) !== 1) {
            navigate('/profile');
            return;
        }
        const canViewDashboard = Number(userID) === 1 || role === 'admin' || Boolean(permissions?.canViewDashboard);
        const canViewPortfolio = Number(userID) === 1 || role === 'admin' || permissions?.canViewPortfolio !== false;
        navigate(canViewDashboard ? '/dashboard' : canViewPortfolio ? '/portfolio' : '/budget');
    };

    // Verwerk Google login token
    const handleGoogleLoginResponse = async (response) => {
        if (!response.credential) return;
        setLoading(true);
        setAlert(null);
        try {
            const res = await axios.post(`${API_URL}/auth/provider/login`, {
                provider: 'google',
                token: response.credential
            });
            
            localStorage.setItem('preferredLoginMethod', 'google');
            setPreferredMethod('google');
            
            const { token, userID, role, username: name, strategy_mode, permissions, default_currency } = res.data;
            handleLoginSuccess(token, userID, role, name, strategy_mode, permissions, default_currency);
        } catch (err) {
            console.error(err);
            setAlert({ type: 'error', message: err.response?.data?.message || "Inloggen met Google mislukt." });
        } finally {
            setLoading(false);
        }
    };

    // Verwerk Microsoft login via Popup
    const handleMicrosoftLogin = () => {
        setLoading(true);
        setAlert(null);
        
        const clientId = process.env.REACT_APP_MICROSOFT_CLIENT_ID || 'your_microsoft_client_id';
        const redirectUri = encodeURIComponent(window.location.origin + '/microsoft-callback');
        const authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${clientId}&response_type=token&redirect_uri=${redirectUri}&scope=openid%20profile%20User.Read`;
        
        const width = 600;
        const height = 650;
        const left = window.screen.width / 2 - width / 2;
        const top = window.screen.height / 2 - height / 2;
        
        const popup = window.open(
            authUrl,
            'MicrosoftLoginPopup',
            `width=${width},height=${height},left=${left},top=${top},status=no,resizable=yes`
        );
        
        if (!popup) {
            setAlert({ type: 'error', message: "Popup blocker actief. Sta popups toe om in te loggen via Microsoft." });
            setLoading(false);
            return;
        }

        const handleMessage = async (event) => {
            if (event.origin !== window.location.origin) return;
            if (event.data && event.data.type === 'microsoft-token') {
                const token = event.data.token;
                window.removeEventListener('message', handleMessage);
                
                try {
                    const res = await axios.post(`${API_URL}/auth/provider/login`, {
                        provider: 'microsoft',
                        token
                    });
                    
                    localStorage.setItem('preferredLoginMethod', 'microsoft');
                    setPreferredMethod('microsoft');
                    
                    const { token: jwtToken, userID, role, username: name, strategy_mode, permissions, default_currency } = res.data;
                    handleLoginSuccess(jwtToken, userID, role, name, strategy_mode, permissions, default_currency);
                } catch (err) {
                    console.error(err);
                    setAlert({ type: 'error', message: err.response?.data?.message || "Inloggen met Microsoft mislukt." });
                } finally {
                    setLoading(false);
                }
            } else if (event.data && event.data.type === 'microsoft-error') {
                window.removeEventListener('message', handleMessage);
                setAlert({ type: 'error', message: event.data.description || "Inloggen met Microsoft geannuleerd." });
                setLoading(false);
            }
        };

        window.addEventListener('message', handleMessage);
    };

    // STAP 1: Controleer gegevens en log direct in (of vraag OTP als 2FA actief is)
    const handleLoginStep1 = async (e) => {
        e.preventDefault();
        if (!username || !password) {
            setAlert({ type: 'error', message: 'Vul gebruikersnaam en wachtwoord in.' });
            return;
        }
        setLoading(true);
        try {
            const response = await axios.post(`${API_URL}/auth/login-step1`, { username, password, rememberMe });
            
            localStorage.setItem('preferredLoginMethod', 'password');
            setPreferredMethod('password');

            if (response.data?.requires2FA && response.data?.temp2faToken) {
                setTemp2faToken(response.data.temp2faToken);
                setOtp('');
                setAlert({ type: 'success', message: response.data.message || 'Vul je 6-cijferige Authenticator-code in.' });
                setStep(2);
                return;
            }

            if (response.data?.token) {
                const { token, userID, role, username: resolvedName, strategy_mode, permissions, default_currency, must_change_password } = response.data;
                handleLoginSuccess(token, userID, role, resolvedName || username, strategy_mode, permissions, default_currency, must_change_password);
                return;
            }

            setTemp2faToken('');
            setAlert({ type: 'success', message: response.data.message });
            setStep(2);
        } catch (error) {
            setAlert({ type: 'error', message: error.response?.data?.message || 'Fout bij inloggen.' });
        } finally {
            setLoading(false);
        }
    };

    // STAP 2: Verifieer 2FA Authenticator-code of e-mail OTP en log in
    const handleLoginStep2 = async (e) => {
        e.preventDefault();
        if (!otp) {
            setAlert({ type: 'error', message: 'Vul de 6-cijferige verificatiecode in.' });
            return;
        }
        setLoading(true);
        try {
            const response = temp2faToken
                ? await axios.post(`${API_URL}/auth/2fa/verify-login`, { temp2faToken, code: otp.trim() })
                : await axios.post(`${API_URL}/auth/login-step2`, { username, otp, rememberMe });
            const { token, userID, role, username: resolvedName, strategy_mode, permissions, default_currency, must_change_password } = response.data;
            handleLoginSuccess(token, userID, role, resolvedName || username, strategy_mode, permissions, default_currency, must_change_password);
        } catch (error) {
            setAlert({ type: 'error', message: error.response?.data?.message || 'Onjuiste verificatiecode.' });
        } finally {
            setLoading(false);
        }
    };

    // Publieke registratie (beschermd door aparte registratie-schakelaar op backend)
    const handlePublicRegister = async (e) => {
        e.preventDefault();
        if (!allowPublicRegister) {
            setAlert({ type: 'error', message: registerDisabledMessage });
            return;
        }
        if (!username.trim() || !email.trim() || !password) {
            setAlert({ type: 'error', message: 'Vul gebruikersnaam, e-mailadres en wachtwoord in.' });
            return;
        }
        if (password.length < 8) {
            setAlert({ type: 'error', message: 'Wachtwoord moet minimaal 8 tekens bevatten.' });
            return;
        }
        if (password !== confirmPassword) {
            setAlert({ type: 'error', message: 'De wachtwoorden komen niet overeen.' });
            return;
        }
        setLoading(true);
        setAlert(null);
        try {
            const response = await axios.post(`${API_URL}/auth/public-register`, {
                username: username.trim(),
                email: email.trim(),
                password
            });
            if (response.data?.token) {
                const { token, userID, role, username: resolvedName, strategy_mode, permissions, default_currency, must_change_password } = response.data;
                handleLoginSuccess(token, userID, role, resolvedName || username.trim(), strategy_mode, permissions, default_currency, must_change_password);
            }
        } catch (error) {
            setAlert({ type: 'error', message: error.response?.data?.message || 'Registreren is momenteel niet mogelijk.' });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="flex min-h-screen w-full items-center justify-center bg-[#F7F8FA] py-6 px-4">
            <div className="w-full max-w-4xl bg-white rounded-3xl shadow-sm border border-slate-200/80 overflow-hidden grid grid-cols-1 lg:grid-cols-2">
                {/* Linkerkolom (Desktop): FinTech Merkpaneel met SVG-illustratie */}
                <div className="hidden lg:flex flex-col justify-between p-10 bg-gradient-to-br from-emerald-950 via-emerald-900 to-teal-900 text-white">
                    <Link to="/" className="flex items-center gap-2.5 w-fit">
                        <BrandLogoMark className="w-9 h-9" />
                        <span className="text-xl font-extrabold tracking-tight">
                            Portfolio<span className="text-emerald-300">VR</span>
                        </span>
                    </Link>

                    <div className="space-y-6 my-6">
                        <AuthHeroIllustration />
                        <div className="space-y-2">
                            <h3 className="text-xl font-extrabold tracking-tight text-white">
                                Grip op je beleggingen én Belgische fiscus.
                            </h3>
                            <p className="text-xs text-emerald-100/90 leading-relaxed">
                                Upload je broker-CSV of koppel via API en zie direct je portefeuille, je tweemaandelijkse TOB, dividenden en meerwaardebelasting 2026.
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-4 text-[11px] text-emerald-200/80 font-medium">
                        <span>✓ DEGIRO, eToro, IBKR</span>
                        <span>✓ FOD 2026 FIFO</span>
                        <span>✓ Privacy-first</span>
                    </div>
                </div>

                {/* Rechterkolom: Inlog- / Registratieformulier */}
                <div className="p-6 sm:p-10 flex flex-col justify-center">
                <div className="text-center mb-6">
                    <Link to="/" className="inline-flex items-center justify-center gap-2.5 mb-2">
                        <BrandLogoMark className="w-9 h-9 lg:hidden" />
                        <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                            Portfolio<span className="text-emerald-600">VR</span>
                        </h2>
                    </Link>
                    <p className="text-slate-500 mt-1 text-sm">
                        {step === 2
                            ? 'Voer je verificatiecode in'
                            : mode === 'register'
                                ? 'Maak een gratis account aan'
                                : 'Log in op je account'}
                    </p>
                </div>

                {step === 1 && (
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-5">
                        <button
                            type="button"
                            onClick={() => { setMode('login'); setAlert(null); }}
                            className={`py-2 text-sm font-bold rounded-lg transition-all ${
                                mode === 'login' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            Inloggen
                        </button>
                        <button
                            type="button"
                            onClick={() => { setMode('register'); setAlert(null); }}
                            className={`py-2 text-sm font-bold rounded-lg transition-all ${
                                mode === 'register' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            Registreren
                        </button>
                    </div>
                )}

                {publicAccessChecked && ((mode === 'login' && !allowPublicLogin) || (mode === 'register' && !allowPublicRegister)) && (
                    <div className="mb-5 p-3 rounded-xl text-xs border bg-amber-50 text-amber-800 border-amber-200 font-medium leading-relaxed">
                        🔒 {mode === 'register' ? registerDisabledMessage : loginDisabledMessage}
                    </div>
                )}

                {alert && (
                    <div className={`mb-5 p-3 rounded-lg text-sm border font-medium ${alert.type === 'error' ? 'bg-red-50 text-red-700 border-red-200' : 'bg-green-50 text-green-700 border-green-200'}`}>
                        {alert.message}
                    </div>
                )}

                {step === 1 && mode === 'register' && (
                    <form onSubmit={handlePublicRegister} className="space-y-4">
                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Gebruikersnaam</label>
                            <input
                                type="text"
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                placeholder="Kies een gebruikersnaam"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">E-mailadres</label>
                            <input
                                type="email"
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="naam@voorbeeld.be"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Wachtwoord (min. 8 tekens)</label>
                            <input
                                type="password"
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder="••••••••"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Bevestig wachtwoord</label>
                            <input
                                type="password"
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                placeholder="••••••••"
                            />
                        </div>
                        <button
                            type="submit"
                            disabled={loading}
                            className="w-full bg-emerald-600 text-white font-bold py-2.5 rounded-xl hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50"
                        >
                            {loading ? 'Bezig...' : 'Account aanmaken'}
                        </button>
                    </form>
                )}

                {step === 1 && mode === 'login' && (
                    <div className="space-y-5">
                        {preferredMethod === 'google' && (
                            <div className="text-center py-4 flex flex-col items-center justify-center gap-3">
                                <div id="google-signin-btn-container" className="flex justify-center w-full min-h-[44px]"></div>
                                <button
                                    type="button"
                                    className="text-sm text-blue-500 font-medium hover:text-blue-700 mt-3"
                                    onClick={() => setPreferredMethod('password')}
                                >
                                    Log in met gebruikersnaam/wachtwoord
                                </button>
                            </div>
                        )}

                        {preferredMethod === 'microsoft' && (
                            <div className="text-center py-4">
                                <button
                                    type="button"
                                    disabled={loading}
                                    onClick={handleMicrosoftLogin}
                                    className="w-full flex items-center justify-center gap-2.5 bg-blue-600 text-white font-semibold py-2.5 rounded-lg hover:bg-blue-700 transition-colors shadow-sm text-sm mb-3"
                                >
                                    <svg className="w-4 h-4" viewBox="0 0 23 23">
                                        <path fill="#f3f2f1" d="M0 0h23v23H0z"/>
                                        <path fill="#f25022" d="M1 1h10v10H1z"/>
                                        <path fill="#7fba00" d="M12 1h10v10H12z"/>
                                        <path fill="#01a4eff" d="M1 12h10v10H1z"/>
                                        <path fill="#ffb900" d="M12 12h10v10H12z"/>
                                    </svg>
                                    Inloggen met Microsoft
                                </button>
                                <button
                                    type="button"
                                    className="text-sm text-blue-500 font-medium hover:text-blue-700 mt-2"
                                    onClick={() => setPreferredMethod('password')}
                                >
                                    Log in met gebruikersnaam/wachtwoord
                                </button>
                            </div>
                        )}

                        {preferredMethod === 'password' && (
                            <>
                                <form onSubmit={handleLoginStep1} className="space-y-5">
                                    <div>
                                        <label className="block text-sm font-semibold text-gray-700 mb-1">Gebruikersnaam</label>
                                        <input 
                                            type="text" 
                                            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                            value={username}
                                            onChange={(e) => setUsername(e.target.value)}
                                            placeholder="Jouw gebruikersnaam"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-sm font-semibold text-gray-700 mb-1">Wachtwoord</label>
                                        <input 
                                            type="password" 
                                            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                            value={password}
                                            onChange={(e) => setPassword(e.target.value)}
                                            placeholder="••••••••"
                                        />
                                    </div>
                                    <div className="flex items-center">
                                        <input 
                                            type="checkbox" 
                                            id="rememberMe"
                                            className="w-4 h-4 text-blue-500 border-gray-300 rounded focus:ring-blue-500 cursor-pointer"
                                            checked={rememberMe}
                                            onChange={(e) => setRememberMe(e.target.checked)}
                                        />
                                        <label htmlFor="rememberMe" className="ml-2 text-sm text-gray-600 cursor-pointer">
                                            Blijf 30 dagen ingelogd
                                        </label>
                                    </div>
                                    <button 
                                        type="submit" 
                                        disabled={loading}
                                        className="w-full bg-emerald-600 text-white font-bold py-2.5 rounded-xl hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50"
                                    >
                                        {loading ? 'Bezig...' : 'Inloggen'}
                                    </button>
                                </form>

                                <div className="relative my-6">
                                    <div className="absolute inset-0 flex items-center">
                                        <div className="w-full border-t border-gray-200"></div>
                                    </div>
                                    <div className="relative flex justify-center text-sm">
                                        <span className="px-2 bg-white text-gray-500">Of log in met</span>
                                    </div>
                                </div>

                                <div className="space-y-3">
                                    <div id="google-signin-btn-container" className="flex justify-center w-full"></div>

                                    <button
                                        type="button"
                                        onClick={handleMicrosoftLogin}
                                        className="w-full flex items-center justify-center gap-2.5 bg-white border border-gray-300 text-gray-700 font-semibold py-2 rounded-lg hover:bg-gray-50 transition-colors shadow-sm text-sm"
                                    >
                                        <svg className="w-4 h-4" viewBox="0 0 23 23">
                                            <path fill="#f3f2f1" d="M0 0h23v23H0z"/>
                                            <path fill="#f25022" d="M1 1h10v10H1z"/>
                                            <path fill="#7fba00" d="M12 1h10v10H12z"/>
                                            <path fill="#01a4eff" d="M1 12h10v10H1z"/>
                                            <path fill="#ffb900" d="M12 12h10v10H12z"/>
                                        </svg>
                                        Microsoft
                                    </button>
                                </div>

                                <p className="text-center text-xs text-gray-400 pt-2">
                                    🔒 Alleen toegankelijk op uitnodiging van de beheerder.
                                </p>
                            </>
                        )}
                    </div>
                )}

                {step === 2 && (
                    <form onSubmit={handleLoginStep2} className="space-y-5">
                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Verificatiecode (OTP)</label>
                            <input 
                                type="text" 
                                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all text-center tracking-[1em] text-xl font-mono"
                                value={otp}
                                onChange={(e) => setOtp(e.target.value)}
                                placeholder="123456"
                                maxLength="6"
                            />
                            <p className="text-xs text-gray-500 mt-3 text-center">
                                We hebben een code gestuurd naar je e-mailadres. Deze is 10 minuten geldig.
                            </p>
                        </div>
                        <button 
                            type="submit" 
                            disabled={loading}
                            className="w-full bg-blue-600 text-white font-semibold py-2.5 rounded-lg hover:bg-blue-700 shadow-sm transition-colors disabled:opacity-50"
                        >
                            {loading ? 'Bezig met verifiëren...' : 'Bevestigen & Inloggen'}
                        </button>
                        <div className="text-center mt-4">
                            <button 
                                type="button" 
                                onClick={() => setStep(1)}
                                className="text-sm text-emerald-600 font-semibold hover:text-emerald-700"
                            >
                                Terug naar inloggen
                            </button>
                        </div>
                    </form>
                )}
                </div>
            </div>
        </div>
    );
};

export default LoginPageTest;
