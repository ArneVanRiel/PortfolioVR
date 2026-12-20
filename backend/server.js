// server.js
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { connectToDatabase, sql } = require('./config/database');
const secRoutes = require('./routes/secRoutes');
const watchlistRoutes = require('./routes/watchlistRoutes'); // alle pagina's voor watchlists en ideale portfolio
const availableBalanceRoutes = require('./routes/availableBalanceRoutes');
const fundamentalDataRoutes = require('./routes/fundamentalDataRoutes'); // NIEUW
const secImportRoutes = require('./routes/secImportRoutes');
const calculationRoutes = require('./routes/calculationRoutes');
const alertsRoutes = require('./routes/alertsRoutes');
const secFieldRoutes = require('./routes/secFieldRoutes');
const portfolioRoutes = require('./routes/portfolioRoutes');
const brokerRoutes = require('./routes/brokerRoutes');
const stockExchangeRoutes = require('./routes/stockExchangeRoutes');
const screenerRoutes = require('./routes/screenerRoutes');
const backtestRoutes = require('./routes/backtestRoutes');
const strategyRoutes = require('./routes/strategyRoutes');
const ideasRoutes = require('./routes/ideasRoutes');
const cashflowRoutes = require('./routes/cashflowRoutes');
const authRoutes = require('./routes/authRoutes');
const verifyToken = require('./middleware/authMiddleware');
const { requireAdmin, requirePermission } = verifyToken;

const app = express();
app.use(express.json());
app.use(cors());

// Verbind met de database
connectToDatabase().then(() => {
  console.log('Database verbonden. Starten van interne achtergrond-scheduler...');
  
  // Interne scheduler: controleert elke 30 minuten of data up-to-date is
  const runInternalAutoSync = async () => {
    try {
      const watchlistController = require('./controllers/watchlistController');
      const notificationController = require('./controllers/notificationController');
      const brokerController = require('./controllers/brokerController');
      const now = new Date();
      
      // Controleer status
      console.log(`[Auto-Sync Check ${now.toLocaleTimeString('nl-BE')}] Bezig met controleren data-status & eToro API...`);
      // 1. Synchroniseer eerst automatisch eToro API posities, verkopen & cash naar het grootboek
      if (brokerController.syncAllUsersEtoroData) {
        await brokerController.syncAllUsersEtoroData();
      }
      // 2. Voer periodieke prijs-, wisselkoers-, MACD- en SEC-update uit op de achtergrond
      await watchlistController.updateAndProcessStocks(null, null, true);
      await notificationController.checkNewSecQuarters();
      const pool = await sql.connect();
      await notificationController.syncAllUsersStrategyAlerts(pool, { force: true });
      console.log('[Auto-Sync] eToro API, Data, SEC checks & persoonlijke strategie-alerts voor alle gebruikers succesvol uitgevoerd.');
    } catch (schedErr) {
      console.warn('[Auto-Sync Notice] Interne achtergrond-update overgeslagen of mislukt:', schedErr.message);
    }
  };

  // Draai pas 3 minuten na opstarten zodat na een Render wake-up alle CPU/DB-capaciteit eerst naar de pagina-load van de gebruiker gaat
  setTimeout(runInternalAutoSync, 3 * 60 * 1000);
  // En vervolgens elke 30 minuten
  setInterval(runInternalAutoSync, 30 * 60 * 1000);

}).catch(err => {
  console.error('Kon niet verbinden met de database:', err);
  process.exit(1); // Sluit de server af als de databaseverbinding mislukt
});

// Gebruik de routes
app.use('/api/auth', authRoutes); // Auth is publiek toegankelijk

// Publieke cron route om wisselkoersen, closing prices en alerts te herberekenen (Render sleep wake-up)
app.all('/public/cron/update-data', async (req, res, next) => {
  const cronSecret = req.query.cron_secret || req.body.cron_secret;
  console.log(`[Cron Trigger] Ontvangen secret: "${cronSecret}". Verwacht: "${process.env.CRON_SECRET}"`);
  
  if (!process.env.CRON_SECRET || cronSecret !== process.env.CRON_SECRET) {
    console.warn('[Cron Trigger] Niet geautoriseerd. Ontvangen secret komt niet overeen met CRON_SECRET.');
    return res.status(401).json({ message: 'Niet geautoriseerd. Ongeldige cron_secret.' });
  }
  try {
    const watchlistController = require('./controllers/watchlistController');
    const notificationController = require('./controllers/notificationController');
    
    // Stuur DIRECT 200 OK terug naar Cron-Job.org om timeouts te voorkomen!
    res.status(200).json({ message: 'Update en SEC check succesvol gestart op de achtergrond.' });

    // Voer de updates in de achtergrond uit
    (async () => {
      const brokerController = require('./controllers/brokerController');
      console.log('[Cron Background] Starten met eToro API transactie- & cash-synchronisatie...');
      if (brokerController.syncAllUsersEtoroData) {
        await brokerController.syncAllUsersEtoroData();
      }

      console.log('[Cron Background] Starten met wisselkoersen, closing prices en alerts...');
      await watchlistController.updateAndProcessStocks(null, null, true);
      
      console.log('[Cron Background] Starten met SEC controle...');
      await notificationController.checkNewSecQuarters();

      console.log('[Cron Background] Synchroniseren persoonlijke strategie-meldingen voor alle gebruikers...');
      const pool = await sql.connect();
      await notificationController.syncAllUsersStrategyAlerts(pool, { force: true });
      console.log('[Cron Background] Alle achtergrond-updates afgerond.');
    })().catch(backgroundError => {
      console.error('[Cron Background] Fout opgetreden tijdens achtergrondverwerking:', backgroundError);
    });
    
  } catch (err) {
    // Fout bij het starten van de taak zelf
    console.error('Fout bij starten cron-taak:', err);
    if (!res.headersSent) {
      next(err);
    }
  }
});

// Beveilig alle andere routes met verifyToken (+ requireAdmin voor persoonlijke/extra modules)
app.use('/api', verifyToken, secRoutes);
app.use('/api/watchlist', verifyToken, watchlistRoutes); 
app.use('/api/balance/available', verifyToken, availableBalanceRoutes); 
app.use('/api/fundamental-data', verifyToken, requireAdmin, fundamentalDataRoutes);
app.use('/api/sec', verifyToken, requireAdmin, secImportRoutes);
app.use('/api/calculations', verifyToken, requireAdmin, calculationRoutes);
app.use('/api/alerts', verifyToken, requireAdmin, alertsRoutes);
app.use('/api/sec-fields', verifyToken, requireAdmin, secFieldRoutes);
app.use('/api/portfolio', verifyToken, portfolioRoutes);
app.use('/api/brokers', verifyToken, brokerRoutes);
app.use('/api/stockexchange', verifyToken, stockExchangeRoutes);
app.use('/api/screener', verifyToken, requireAdmin, screenerRoutes);
app.use('/api/backtest', verifyToken, requireAdmin, backtestRoutes);
app.use('/api/strategies', verifyToken, requireAdmin, strategyRoutes);
app.use('/api/ideas', verifyToken, ideasRoutes);
app.use('/api/cashflow', verifyToken, requirePermission('canViewBudget'), cashflowRoutes);

const notificationController = require('./controllers/notificationController');
app.get('/api/notifications', verifyToken, requireAdmin, notificationController.getNotifications);
app.put('/api/notifications/read', verifyToken, requireAdmin, notificationController.markAsRead);


// Algemene foutafhandeling
app.use((err, req, res, next) => {
  console.error('Serverfout:', err);
  res.status(500).json({ message: 'Er is een serverfout opgetreden' });
});

// Sluit de database pool af wanneer de applicatie stopt
process.on('SIGINT', async () => {
    console.log('SIGINT signaal ontvangen, sluiten database pool...');
    try {
        await sql.close();
    } catch (err) {
        console.error('Fout bij sluiten database pool:', err);
    }
    process.exit(0);
});

// Start de server
const port = process.env.PORT || 5000;
app.listen(port, () => {
  console.log(`Server luistert op poort ${port}`);
});