const express = require('express');
const router = express.Router();
const {
  getCashflowOverview,
  saveCashflowSettings,
  addCashflowItem,
  updateCashflowItem,
  deleteCashflowItem,
  createSharedAccount,
  invitePartnerToAccount,
  respondToSharedInvite,
  removeSharedMember
} = require('../controllers/cashflowController');

router.get('/', getCashflowOverview);
router.put('/settings', saveCashflowSettings);
router.post('/items', addCashflowItem);
router.put('/items/:itemId', updateCashflowItem);
router.delete('/items/:itemId', deleteCashflowItem);

// Gemeenschappelijke rekeningen & partner uitnodigingen (koppels)
router.post('/shared/create-account', createSharedAccount);
router.post('/shared/invite', invitePartnerToAccount);
router.post('/shared/respond', respondToSharedInvite);
router.delete('/shared/members/:memberId', removeSharedMember);

module.exports = router;
