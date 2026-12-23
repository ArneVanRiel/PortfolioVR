// routes/authRoutes.js
const express = require('express');
const router = express.Router();
const { 
    loginStep1, 
    loginStep2, 
    getMe,
    register,
    publicRegister,
    getPublicStatus,
    getAppSettingsHandler,
    updateAppSettingsHandler,
    updateMyModules,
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
} = require('../controllers/authController');
const verifyToken = require('../middleware/authMiddleware');
const { requireAdmin, blockDemoWrites } = verifyToken;

// Publieke status & inlog/registratie endpoints (beheerd door master-schakelaar allow_public_access)
router.get('/public-status', getPublicStatus);
router.post('/public-register', publicRegister);
router.post('/login-step1', loginStep1);
router.post('/login-step2', loginStep2);
router.post('/logout', logout);
router.post('/provider/login', loginProvider);

// Globale app-instellingen (Admin-only, o.a. master-schakelaar registreren/aanmelden)
router.get('/app-settings', verifyToken, requireAdmin, getAppSettingsHandler);
router.put('/app-settings', verifyToken, requireAdmin, updateAppSettingsHandler);

// Actuele sessie, rechten & eigen module-voorkeuren van ingelogde gebruiker
router.get('/me', verifyToken, getMe);
router.put('/mode', verifyToken, blockDemoWrites, updateMyStrategyMode);
router.put('/modules', verifyToken, blockDemoWrites, updateMyModules);

// Beveiligde koppeling endpoints (eigen profiel)
router.post('/google/link', verifyToken, blockDemoWrites, linkGoogle);
router.post('/microsoft/link', verifyToken, blockDemoWrites, linkMicrosoft);
router.delete('/provider/:provider', verifyToken, blockDemoWrites, unlinkProvider);
router.put('/preference', verifyToken, blockDemoWrites, updatePreference);

// Profiel endpoints (beveiligd met verifyToken; controller dwingt eigen userID af)
router.get('/profile/:id', verifyToken, getProfile);
router.put('/profile/:id', verifyToken, blockDemoWrites, updateProfile);
router.put('/password/:id', verifyToken, blockDemoWrites, updatePassword);

// Rollen-beheer endpoints (Admin-only voor wijzigingen, leesbaar voor sessie/admin)
router.get('/roles', verifyToken, getRoles);
router.post('/roles', verifyToken, requireAdmin, createRole);
router.put('/roles/:roleKey', verifyToken, requireAdmin, updateRole);
router.delete('/roles/:roleKey', verifyToken, requireAdmin, deleteRole);

// Admin-only endpoints (enkel Beheerder mag accounts aanmaken, bekijken, wijzigen of verwijderen)
router.post('/register', verifyToken, requireAdmin, register);
router.get('/users', verifyToken, requireAdmin, getAllUsers);
router.put('/users/:id/role', verifyToken, requireAdmin, updateUserRole);
router.put('/users/:id/access', verifyToken, requireAdmin, updateUserAccess);
router.delete('/users/:id', verifyToken, requireAdmin, deleteUser);

module.exports = router;
