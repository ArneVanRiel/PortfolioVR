// routes/availableBalanceRoutes.js
const express = require('express');
const router = express.Router();
const availableBalanceController = require('../controllers/availableBalanceController');
const { requirePermission } = require('../middleware/authMiddleware');

// Onzichtbare broker-cash endpoints (strikt per-user via JWT, zodat CSV & API broker-cash altijd meewerkt)
router.get('/broker-cash', availableBalanceController.getBrokerCash);
router.post('/auto-sync-brokers', availableBalanceController.autoSyncBrokerBalances);

// Budget & vermogensbeheer routes (beheerd via rol-privilege canViewBudget)
router.get('/balance-types', requirePermission('canViewBudget'), availableBalanceController.getBalanceTypes);
router.get('/latest-balance', requirePermission('canViewBudget'), availableBalanceController.getLatestAvailableBalance);
router.post('/update-balance', requirePermission('canViewBudget'), availableBalanceController.addOrUpdateAvailableBalance);
router.get('/accounts', requirePermission('canViewBudget'), availableBalanceController.getUserCashAccounts);
router.post('/accounts', requirePermission('canViewBudget'), availableBalanceController.saveUserCashAccount);
router.put('/accounts/bulk', requirePermission('canViewBudget'), availableBalanceController.bulkSaveUserCashAccounts);
router.delete('/accounts/:accountId', requirePermission('canViewBudget'), availableBalanceController.deleteUserCashAccount);

module.exports = router;