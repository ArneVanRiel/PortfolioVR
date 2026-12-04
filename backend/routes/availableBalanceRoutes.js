// routes/availableBalanceRoutes.js
const express = require('express');
const router = express.Router();
const availableBalanceController = require('../controllers/availableBalanceController');

// Route om alle beschikbare saldo types op te halen
router.get('/balance-types', availableBalanceController.getBalanceTypes);

// Route om de meest recente beschikbare vermogensdata op te halen
router.get('/latest-balance', availableBalanceController.getLatestAvailableBalance);

// Route om actuele platform cash (eToro, DeGiro) op te halen
router.get('/broker-cash', availableBalanceController.getBrokerCash);

// Route om platform cash automatisch te synchroniseren naar AvailableBalances
router.post('/auto-sync-brokers', availableBalanceController.autoSyncBrokerBalances);

// Route om een nieuwe set van beschikbare vermogensdata toe te voegen of bij te werken
router.post('/update-balance', availableBalanceController.addOrUpdateAvailableBalance);

// Gebruikersspecifieke Cash Rekeningen & Noodbuffer / Doelstellingen
router.get('/accounts', availableBalanceController.getUserCashAccounts);
router.post('/accounts', availableBalanceController.saveUserCashAccount);
router.put('/accounts/bulk', availableBalanceController.bulkSaveUserCashAccounts);
router.delete('/accounts/:accountId', availableBalanceController.deleteUserCashAccount);

module.exports = router;