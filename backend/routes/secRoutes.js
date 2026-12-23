// routes/secRoutes.js
const express = require('express');
const router = express.Router();
const { getAllStocks, createStock, updateStock, deleteStock, searchGlobalTickers, ensureStockFromGlobal, submitTobSuggestion, getTobSuggestions } = require('../controllers/secController');
const { requireAdmin } = require('../middleware/authMiddleware');

router.get('/stocks', getAllStocks);
router.get('/stocks/search-global', searchGlobalTickers);
router.post('/stocks/ensure', ensureStockFromGlobal);
router.get('/stocks/tob-suggestions', requireAdmin, getTobSuggestions);
router.post('/stocks/:id/tob-suggestion', submitTobSuggestion);
router.post('/stocks', requireAdmin, createStock);
router.put('/stocks/:id', requireAdmin, updateStock);
router.delete('/stocks/:id', requireAdmin, deleteStock);

module.exports = router;