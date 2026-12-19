// routes/watchlistRoutes.js
const express = require('express');
const router = express.Router();
const watchlistController = require('../controllers/watchlistController'); // Importeer de controller
const { requireAdmin } = require('../middleware/authMiddleware');

// Route om aandelen op te halen voor watchlist of ideale portfolio (Admin-only)
router.get('/watchlist', requireAdmin, watchlistController.getStocksByView);

// Route om de dagelijkse update status te controleren (Admin-only)
router.get('/update-status', requireAdmin, watchlistController.getDailyUpdateStatus);

// Route om een stock toe te voegen aan de watchlist of ideale portfolio (Admin-only)
router.post('/add-stock', requireAdmin, watchlistController.addStockToPortfolio);

// Route om een stock te verwijderen uit de watchlist of ideale portfolio (Admin-only)
router.delete('/remove-stock/:aandeel_id', requireAdmin, watchlistController.removeStockFromPortfolio);

// Route om prijzen bij te werken, MACD te berekenen en meldingen te genereren (Admin-only)
router.post('/update-data', requireAdmin, (req, res) => watchlistController.updateAndProcessStocks(req, res, false));

// Route om alle beschikbare stocks op te halen (Admin-only)
router.get('/available-stocks', requireAdmin, watchlistController.getAvailableStocks);

// Read-only opzoektabellen (nodig voor alle ingelogde gebruikers in Portfolio & Transactieformulier)
router.get('/asset-types', watchlistController.getAssetTypes);
router.get('/stock-exchanges', watchlistController.getStockExchanges);

module.exports = router;
