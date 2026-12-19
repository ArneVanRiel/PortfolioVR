// routes/portfolioRoutes.js
const express = require('express');
const router = express.Router();
const { requireAdmin } = require('../middleware/authMiddleware');
const { // Renamed calculatePortfolioValues to recalculateAndStorePortfolioHistory
  recalculateAndStorePortfolioHistory,
  getPortfolioValues,
  checkAndRepairPriceData,
  calculateReturns,
  getPortfolioReturns,
  getCurrentPortfolioHoldings,
  getPortfolioHistoryTimeline,
  getTransactions,
  addTransaction,
  updateTransaction,
  addMultipleTransactions,
  deleteTransaction,
  getPortfolioReturnsDynamics,
  forceUpdateExchangeRates,
  applyStockSplit,
  markTobPaid,
  getBenchmarkHistory,
  getStrategyAdvisorData,
  getEtfStrategyData,
  getCryptoStrategyData,
  getStrategyPortfolios,
  allocateTransactionToStrategies,
  allocateStockToStrategies,
  getDataStatus,
  getBaselinePrices2025
} = require('../controllers/portfolioController');

router.post('/recalculateAndStorePortfolioHistory', recalculateAndStorePortfolioHistory); // New route for recalculation
router.post('/checkAndRepairPriceData', checkAndRepairPriceData);
router.get('/calculatePortfolioValues', getPortfolioValues);
router.get('/calculateReturns', calculateReturns);
router.get('/portfolioReturns', getPortfolioReturns);
router.get('/holdings', getCurrentPortfolioHoldings);
router.get('/history-timeline', getPortfolioHistoryTimeline);
router.get('/transactions', getTransactions);
router.get('/baseline-prices-2025', getBaselinePrices2025);
router.get('/returns-dynamics', getPortfolioReturnsDynamics);
router.get('/benchmark-history', getBenchmarkHistory);
router.get('/strategy-advisor', requireAdmin, getStrategyAdvisorData);
router.get('/etf-strategy', requireAdmin, getEtfStrategyData);
router.get('/crypto-strategy', requireAdmin, getCryptoStrategyData);
router.get('/strategy-portfolios', requireAdmin, getStrategyPortfolios);
router.post('/allocate-transaction', requireAdmin, allocateTransactionToStrategies);
router.post('/allocate-stock-to-strategies', requireAdmin, allocateStockToStrategies);
router.get('/data-status', getDataStatus);
router.post('/addTransaction', addTransaction);
router.put('/transactions/:id', updateTransaction);
router.post('/addMultipleTransactions', addMultipleTransactions);
router.delete('/transactions/:id', deleteTransaction);
router.post('/force-update-exchange-rates', forceUpdateExchangeRates);
router.post('/apply-stock-split', applyStockSplit);
router.post('/transactions/mark-tob-paid', markTobPaid);

module.exports = router;