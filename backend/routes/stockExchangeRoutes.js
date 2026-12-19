const express = require('express');
const router = express.Router();
const stockExchangeController = require('../controllers/stockExchangeController');
const { requireAdmin } = require('../middleware/authMiddleware');

router.get('/', stockExchangeController.getAllStockExchanges);
router.post('/', requireAdmin, stockExchangeController.createStockExchange);
router.put('/:id', requireAdmin, stockExchangeController.updateStockExchange);
router.delete('/:id', requireAdmin, stockExchangeController.deleteStockExchange);

module.exports = router;