const express = require('express');
const router = express.Router();
const brokerController = require('../controllers/brokerController');
const { requireAdmin } = require('../middleware/authMiddleware');

router.get('/', brokerController.getAllBrokers);
router.post('/', requireAdmin, brokerController.createBroker);
router.put('/:id', requireAdmin, brokerController.updateBroker);
router.delete('/:id', requireAdmin, brokerController.deleteBroker);

// Veilig cash-only endpoint (voor automatische CSV broker-cash sync op onzichtbare rekening)
router.post('/cash', brokerController.saveBrokerCashOnly);

// Credentials & Live API Sync (Admin-only in MVP; gewone gebruikers gebruiken CSV/Excel upload)
router.get('/credentials', requireAdmin, brokerController.getBrokerSettings);
router.post('/credentials', requireAdmin, brokerController.saveBrokerSettings);
router.delete('/credentials/:brokerName', requireAdmin, brokerController.disconnectBroker);
router.post('/sync-etoro', requireAdmin, brokerController.syncEtoroData);
router.post('/sync-degiro', requireAdmin, brokerController.syncDegiroData);
router.get('/ledger-metadata', brokerController.getLedgerMetadata);

module.exports = router;