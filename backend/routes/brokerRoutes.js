const express = require('express');
const router = express.Router();
const brokerController = require('../controllers/brokerController');
const { requireAdmin, requirePermission } = require('../middleware/authMiddleware');

router.get('/', brokerController.getAllBrokers);
router.post('/', requireAdmin, brokerController.createBroker);
router.put('/:id', requireAdmin, brokerController.updateBroker);
router.delete('/:id', requireAdmin, brokerController.deleteBroker);

// Veilig cash-only endpoint (voor automatische CSV broker-cash sync op onzichtbare rekening)
router.post('/cash', brokerController.saveBrokerCashOnly);

// Credentials & Live API Sync (beheerd via rol-privilege canUseBrokerApiSync, strikt per-user via JWT)
router.get('/credentials', requirePermission('canUseBrokerApiSync'), brokerController.getBrokerSettings);
router.post('/credentials', requirePermission('canUseBrokerApiSync'), brokerController.saveBrokerSettings);
router.delete('/credentials/:brokerName', requirePermission('canUseBrokerApiSync'), brokerController.disconnectBroker);
router.post('/sync-etoro', requirePermission('canUseBrokerApiSync'), brokerController.syncEtoroData);
router.post('/sync-degiro', requirePermission('canUseBrokerApiSync'), brokerController.syncDegiroData);
router.get('/ledger-metadata', brokerController.getLedgerMetadata);

module.exports = router;