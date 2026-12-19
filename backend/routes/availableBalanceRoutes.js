// routes/availableBalanceRoutes.js
const express = require('express');
const router = express.Router();
const availableBalanceController = require('../controllers/availableBalanceController');
const { requireAdmin } = require('../middleware/authMiddleware');

// Onzichtbare broker-cash endpoints (strikt per-user via JWT, zodat CSV broker-cash altijd meewerkt)
router.get('/broker-cash', availableBalanceController.getBrokerCash);
router.post('/auto-sync-brokers', availableBalanceController.autoSyncBrokerBalances);

// Budget & vermogensbeheer routes (Admin-only zolang Budget niet is opengesteld)
router.get('/balance-types', requireAdmin, availableBalanceController.getBalanceTypes);
router.get('/latest-balance', requireAdmin, availableBalanceController.getLatestAvailableBalance);
router.post('/update-balance', requireAdmin, availableBalanceController.addOrUpdateAvailableBalance);
router.get('/accounts', requireAdmin, availableBalanceController.getUserCashAccounts);
router.post('/accounts', requireAdmin, availableBalanceController.saveUserCashAccount);
router.put('/accounts/bulk', requireAdmin, availableBalanceController.bulkSaveUserCashAccounts);
router.delete('/accounts/:accountId', requireAdmin, availableBalanceController.deleteUserCashAccount);

module.exports = router;