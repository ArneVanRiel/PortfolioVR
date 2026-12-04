import React, { useState, useEffect, useMemo } from 'react';
import http from '../../http-common';
import StrategyRuleBuilder from '../strategy/StrategyRuleBuilder';

const StrategyBuilderTab = ({ initialStrategyToEdit, onStrategySaved, onOpenBacktest }) => {
  const [strategies, setStrategies] = useState([]);
  const [selectedStrategyId, setSelectedStrategyId] = useState(initialStrategyToEdit?.strategy_id || 'new');

  // Stap 1: Basis & Blueprint
  // strategyBlueprint: 'SINGLE_ETF' | 'ETF' | 'STOCKS'
  const [strategyBlueprint, setStrategyBlueprint] = useState('STOCKS');
  const [strategyName, setStrategyName] = useState(initialStrategyToEdit?.name || '');
  const [strategyDescription, setStrategyDescription] = useState(initialStrategyToEdit?.description || '');
  const [isPublic, setIsPublic] = useState(initialStrategyToEdit?.is_public !== undefined ? initialStrategyToEdit.is_public : true);

  // Single-ETF Config (zoals Pensioen WEBN)
  const [singleEtfTicker, setSingleEtfTicker] = useState('WEBN.DE');
  const [singleEtfName, setSingleEtfName] = useState('Amundi Prime All Country World UCITS ETF');
  const [singleEtfIsin, setSingleEtfIsin] = useState('IE0003XJA0J9');
  const [singleEtfDefaultReturnPct, setSingleEtfDefaultReturnPct] = useState(8);

  // Multi-ETF Config
  const [etfAllocations, setEtfAllocations] = useState([
    { ticker: 'VGWL.DE', name: 'Vanguard FTSE All-World UCITS ETF', weightPct: 70 },
    { ticker: 'VUSA.DE', name: 'Vanguard S&P 500 UCITS ETF', weightPct: 12 },
    { ticker: 'VGWD.DE', name: 'Vanguard All-World High Dividend', weightPct: 10 },
    { ticker: 'SPYM', name: 'SPDR MSCI Emerging Markets UCITS ETF', weightPct: 8 }
  ]);

  // Stap 2: Aandelen- & Parameter-regels (inclusief behoud van alle bestaande kernparameters)
  const [requireScore5, setRequireScore5] = useState(true);
  const [requireWaardeverdelingRise, setRequireWaardeverdelingRise] = useState(true);
  const [sellOnScoreDrop, setSellOnScoreDrop] = useState(true);
  const [useWaardeverdelingSell, setUseWaardeverdelingSell] = useState(true);
  const [usePortfolioRelativeWeight, setUsePortfolioRelativeWeight] = useState(true);
  const [enableActiveRebalance, setEnableActiveRebalance] = useState(true);
  const [useTrendFilter200Sma, setUseTrendFilter200Sma] = useState(false);
  const [maxPriceToIntrinsicRatio, setMaxPriceToIntrinsicRatio] = useState(1.3);
  const [takeProfitAtIntrinsicRatio, setTakeProfitAtIntrinsicRatio] = useState(0);
  const [stopLossPct, setStopLossPct] = useState(0);
  const [allowSellingMode, setAllowSellingMode] = useState('full_strategy'); // 'full_strategy' | 'score_drop_only' | 'buy_only'

  // Dynamische parameterregels (alle bekende aandeel/ETF parameters)
  const [customBuyRules, setCustomBuyRules] = useState([]);
  const [customSellRules, setCustomSellRules] = useState([]);

  // Stap 3: Order-, Positie- & Kostenregels (zonder persoonlijke doelbedragen)
  const [initialCapital, setInitialCapital] = useState(10000); // Alleen voor backtest-simulatie
  const [maxPositions, setMaxPositions] = useState(0);
  const [allowFractionalShares, setAllowFractionalShares] = useState(true);
  const [minOrderAmount, setMinOrderAmount] = useState(100);
  const [minOrderSkipThreshold, setMinOrderSkipThreshold] = useState(50);
  const [feePerOrder, setFeePerOrder] = useState(1.0);
  const [taxRatePct, setTaxRatePct] = useState(0.35);
  const [enableCapitalGainsTax, setEnableCapitalGainsTax] = useState(true);
  const [capitalGainsTaxRate, setCapitalGainsTaxRate] = useState(10);
  const [capitalGainsExemption, setCapitalGainsExemption] = useState(10000);
  const [capitalGainsScope, setCapitalGainsScope] = useState('from_2026');

  // UI & Actie state
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', text: '' });
  const [userActiveStrategies, setUserActiveStrategies] = useState([]);
  const [activatePriority, setActivatePriority] = useState(1);

  const [builderConfirmModal, setBuilderConfirmModal] = useState({
    isOpen: false,
    mode: '', // 'UPDATE_EXISTING' | 'ACTIVATE' | 'DEACTIVATE_ACTIVE' | 'DELETE_STRATEGY'
    title: '',
    description: '',
    details: []
  });

  const fetchMyStrategies = async () => {
    try {
      const [stratRes, cfgRes] = await Promise.all([
        http.get('/strategies'),
        http.get('/strategies/my-config').catch(() => ({ data: null }))
      ]);
      const myOnly = (stratRes.data || []).filter(s => s.can_view_details);
      setStrategies(myOnly);
      if (cfgRes?.data?.activeStrategies) {
        setUserActiveStrategies(cfgRes.data.activeStrategies);
        setActivatePriority(cfgRes.data.activeStrategies.length + 1);
      }
    } catch (err) {
      console.error('Fout bij ophalen eigen strategieën:', err);
    }
  };

  useEffect(() => {
    fetchMyStrategies();
  }, []);

  useEffect(() => {
    if (initialStrategyToEdit) {
      loadStrategyData(initialStrategyToEdit);
    }
  }, [initialStrategyToEdit]);

  const loadStrategyData = (strat) => {
    setSelectedStrategyId(strat.strategy_id || 'new');
    setStrategyName(strat.name || '');
    setStrategyDescription(strat.description || '');
    setIsPublic(strat.is_public !== undefined ? strat.is_public : true);

    const p = strat.parameters || {};
    const rawType = (strat.strategy_type || p.strategyType || 'STOCKS').toUpperCase();
    const isSingleEtf = p.strategyBlueprint === 'SINGLE_ETF' || p.etfMode === 'PENSION_SINGLE_ETF';
    const nextBlueprint = isSingleEtf ? 'SINGLE_ETF' : (rawType === 'ETF' ? 'ETF' : 'STOCKS');
    setStrategyBlueprint(nextBlueprint);

    if (p.singleEtfConfig) {
      setSingleEtfTicker(p.singleEtfConfig.ticker || 'WEBN.DE');
      setSingleEtfName(p.singleEtfConfig.name || '');
      setSingleEtfIsin(p.singleEtfConfig.isin || '');
      setSingleEtfDefaultReturnPct(p.singleEtfConfig.defaultReturnPct ?? 8);
    } else if (Array.isArray(p.etfAllocations) && p.etfAllocations.length === 1) {
      setSingleEtfTicker(p.etfAllocations[0].ticker || 'WEBN.DE');
      setSingleEtfName(p.etfAllocations[0].name || '');
    }

    if (Array.isArray(p.etfAllocations) && p.etfAllocations.length > 0) {
      setEtfAllocations(p.etfAllocations);
    }

    setRequireScore5(p.requireScore5 !== undefined ? p.requireScore5 : true);
    setRequireWaardeverdelingRise(p.requireWaardeverdelingRise !== undefined ? p.requireWaardeverdelingRise : true);
    setSellOnScoreDrop(p.sellOnScoreDrop !== undefined ? p.sellOnScoreDrop : true);
    setUseWaardeverdelingSell(p.useWaardeverdelingSell !== undefined ? p.useWaardeverdelingSell : true);
    setUsePortfolioRelativeWeight(p.usePortfolioRelativeWeight !== undefined ? p.usePortfolioRelativeWeight : true);
    setEnableActiveRebalance(p.enableActiveRebalance !== undefined ? p.enableActiveRebalance : true);
    setUseTrendFilter200Sma(p.useTrendFilter200Sma !== undefined ? p.useTrendFilter200Sma : false);
    setMaxPriceToIntrinsicRatio(p.maxPriceToIntrinsicRatio !== undefined ? p.maxPriceToIntrinsicRatio : 1.3);
    setTakeProfitAtIntrinsicRatio(p.takeProfitAtIntrinsicRatio !== undefined ? p.takeProfitAtIntrinsicRatio : 0);
    setStopLossPct(p.stopLossPct !== undefined ? p.stopLossPct : 0);
    setAllowSellingMode(p.allowSelling || (nextBlueprint === 'STOCKS' ? 'full_strategy' : 'buy_only'));

    setCustomBuyRules(Array.isArray(p.customBuyRules) ? p.customBuyRules : []);
    setCustomSellRules(Array.isArray(p.customSellRules) ? p.customSellRules : []);

    setInitialCapital(p.initialCapital !== undefined ? p.initialCapital : 10000);
    setMaxPositions(p.maxPositions !== undefined ? p.maxPositions : 0);
    setAllowFractionalShares(p.allowFractionalShares !== undefined ? p.allowFractionalShares : true);
    setMinOrderAmount(p.minOrderAmount !== undefined ? p.minOrderAmount : (isSingleEtf ? 200 : 100));
    setMinOrderSkipThreshold(p.minOrderSkipThreshold !== undefined ? p.minOrderSkipThreshold : 50);
    setFeePerOrder(p.feePerOrder !== undefined ? p.feePerOrder : 1.0);
    setTaxRatePct(p.taxRatePct !== undefined ? p.taxRatePct : 0.35);
    setEnableCapitalGainsTax(p.enableCapitalGainsTax !== undefined ? p.enableCapitalGainsTax : true);
    setCapitalGainsTaxRate(p.capitalGainsTaxRate !== undefined ? p.capitalGainsTaxRate : 10);
    setCapitalGainsExemption(p.capitalGainsExemption !== undefined ? p.capitalGainsExemption : 10000);
    setCapitalGainsScope(p.capitalGainsScope || 'from_2026');

    setTestResult(strat.performance_summary ? { kpis: strat.performance_summary } : null);
    setFeedback({ type: '', text: '' });
  };

  const resetToNew = (blueprint = 'STOCKS') => {
    setSelectedStrategyId('new');
    setStrategyBlueprint(blueprint);
    setStrategyName('');
    setStrategyDescription('');
    setIsPublic(true);
    setCustomBuyRules([]);
    setCustomSellRules([]);

    if (blueprint === 'SINGLE_ETF') {
      setSingleEtfTicker('WEBN.DE');
      setSingleEtfName('Amundi Prime All Country World UCITS ETF');
      setSingleEtfIsin('IE0003XJA0J9');
      setSingleEtfDefaultReturnPct(8);
      setAllowSellingMode('buy_only');
      setMinOrderAmount(200);
      setAllowFractionalShares(false);
      setTaxRatePct(0.12);
    } else if (blueprint === 'ETF') {
      setAllowSellingMode('buy_only');
      setMinOrderAmount(100);
      setAllowFractionalShares(false);
      setTaxRatePct(0.12);
    } else {
      setRequireScore5(true);
      setRequireWaardeverdelingRise(true);
      setSellOnScoreDrop(true);
      setUseWaardeverdelingSell(true);
      setUsePortfolioRelativeWeight(true);
      setEnableActiveRebalance(true);
      setUseTrendFilter200Sma(false);
      setMaxPriceToIntrinsicRatio(1.3);
      setTakeProfitAtIntrinsicRatio(0);
      setStopLossPct(0);
      setAllowSellingMode('full_strategy');
      setMinOrderAmount(100);
      setAllowFractionalShares(true);
      setTaxRatePct(0.35);
    }
    setTestResult(null);
    setFeedback({ type: '', text: '' });
  };

  const effectiveDbStrategyType = strategyBlueprint === 'STOCKS' ? 'STOCKS' : 'ETF';

  const currentSelectedStrategyObj = useMemo(() => {
    if (!selectedStrategyId || selectedStrategyId === 'new') return null;
    return strategies.find(s => Number(s.strategy_id) === Number(selectedStrategyId)) || null;
  }, [strategies, selectedStrategyId]);

  const activeEntryForSelected = useMemo(() => {
    if (!selectedStrategyId || selectedStrategyId === 'new') return null;
    return userActiveStrategies.find(a => Number(a.strategy_id) === Number(selectedStrategyId)) || null;
  }, [userActiveStrategies, selectedStrategyId]);

  const isProtectedExistingStockStrategy = Boolean(
    currentSelectedStrategyObj &&
    (currentSelectedStrategyObj.is_system_default || (currentSelectedStrategyObj.strategy_type || 'STOCKS').toUpperCase() === 'STOCKS')
  );

  const totalEtfWeight = useMemo(
    () => etfAllocations.reduce((sum, item) => sum + Number(item.weightPct || 0), 0),
    [etfAllocations]
  );

  const buildParametersPayload = () => {
    const isSingleEtf = strategyBlueprint === 'SINGLE_ETF';
    const isEtf = strategyBlueprint === 'ETF';

    const payload = {
      strategyType: effectiveDbStrategyType,
      strategyBlueprint,
      allowSelling: allowSellingMode,
      initialCapital: Number(initialCapital),
      allowFractionalShares,
      minOrderAmount: Number(minOrderAmount),
      minOrderSkipThreshold: Number(minOrderSkipThreshold),
      feePerOrder: Number(feePerOrder),
      taxRatePct: Number(taxRatePct),
      enableCapitalGainsTax,
      capitalGainsTaxRate: Number(capitalGainsTaxRate),
      capitalGainsExemption: Number(capitalGainsExemption),
      capitalGainsScope
    };

    if (isSingleEtf) {
      payload.etfMode = 'PENSION_SINGLE_ETF';
      payload.singleEtfConfig = {
        ticker: (singleEtfTicker || '').trim().toUpperCase(),
        name: singleEtfName.trim(),
        isin: singleEtfIsin.trim().toUpperCase(),
        defaultReturnPct: Number(singleEtfDefaultReturnPct || 8)
      };
      payload.etfAllocations = [
        {
          ticker: (singleEtfTicker || '').trim().toUpperCase(),
          name: singleEtfName.trim() || singleEtfTicker.trim().toUpperCase(),
          weightPct: 100
        }
      ];
      payload.requireScore5 = false;
      payload.requireWaardeverdelingRise = false;
      payload.sellOnScoreDrop = false;
      payload.useWaardeverdelingSell = false;
    } else if (isEtf) {
      payload.etfAllocations = etfAllocations;
      payload.requireScore5 = false;
      payload.requireWaardeverdelingRise = false;
      payload.sellOnScoreDrop = false;
      payload.useWaardeverdelingSell = false;
    } else {
      payload.requireScore5 = requireScore5;
      payload.requireWaardeverdelingRise = requireWaardeverdelingRise;
      payload.sellOnScoreDrop = allowSellingMode === 'buy_only' ? false : sellOnScoreDrop;
      payload.useWaardeverdelingSell = allowSellingMode === 'full_strategy' ? useWaardeverdelingSell : false;
      payload.usePortfolioRelativeWeight = usePortfolioRelativeWeight;
      payload.enableActiveRebalance = enableActiveRebalance;
      payload.useTrendFilter200Sma = useTrendFilter200Sma;
      payload.maxPriceToIntrinsicRatio = Number(maxPriceToIntrinsicRatio);
      payload.takeProfitAtIntrinsicRatio = Number(takeProfitAtIntrinsicRatio);
      payload.stopLossPct = Number(stopLossPct);
      payload.maxPositions = Number(maxPositions);
      payload.customBuyRules = customBuyRules;
      payload.customSellRules = customSellRules;
    }

    return payload;
  };

  const handleTestStrategy = async () => {
    setTesting(true);
    setFeedback({ type: '', text: '' });
    try {
      const res = await http.post('/backtest/dynamic-score5', {
        initialCapital: Number(initialCapital),
        sellOnScoreDrop,
        useWaardeverdelingSell,
        usePortfolioRelativeWeight,
        enableActiveRebalance,
        useTrendFilter200Sma,
        maxPriceToIntrinsicRatio: Number(maxPriceToIntrinsicRatio),
        takeProfitAtIntrinsicRatio: Number(takeProfitAtIntrinsicRatio),
        stopLossPct: Number(stopLossPct),
        maxPositions: Number(maxPositions),
        allowFractionalShares,
        minOrderAmount: Number(minOrderAmount),
        minOrderSkipThreshold: Number(minOrderSkipThreshold),
        feePerOrder: Number(feePerOrder),
        taxRatePct: Number(taxRatePct),
        enableCapitalGainsTax,
        capitalGainsTaxRate: Number(capitalGainsTaxRate),
        capitalGainsExemption: Number(capitalGainsExemption),
        capitalGainsScope
      });
      setTestResult(res.data);
      setFeedback({ type: 'success', text: `Simulatie voltooid! Rendement over 10 jaar: +${res.data.kpis.totalReturnPct.toFixed(1)}%` });
    } catch (err) {
      console.error('Fout bij testen strategie:', err);
      setFeedback({ type: 'error', text: err.response?.data?.message || 'Fout bij uitvoeren test.' });
    } finally {
      setTesting(false);
    }
  };

  const executeSaveStrategy = async (forceAsNewCopy = false) => {
    if (!strategyName.trim()) {
      setFeedback({ type: 'error', text: 'Geef eerst een naam op voor deze strategie.' });
      return;
    }
    if (strategyBlueprint === 'SINGLE_ETF' && !singleEtfTicker.trim()) {
      setFeedback({ type: 'error', text: 'Vul een geldige ETF-ticker in (bv. WEBN.DE).' });
      return;
    }
    if (strategyBlueprint === 'ETF' && Math.round(totalEtfWeight) !== 100) {
      setFeedback({ type: 'error', text: `De ETF-wegingen moeten samen exact 100% zijn (nu ${totalEtfWeight}%).` });
      return;
    }

    setSaving(true);
    setFeedback({ type: '', text: '' });
    setBuilderConfirmModal(prev => ({ ...prev, isOpen: false }));

    const parameters = buildParametersPayload();
    const performanceSummary = testResult?.kpis ? {
      totalReturnPct: testResult.kpis.totalReturnPct,
      xirrPct: testResult.kpis.xirrPct || testResult.kpis.cagrPct,
      cagrPct: testResult.kpis.cagrPct,
      totalProfit: testResult.kpis.totalProfit,
      winRate: testResult.kpis.winRate,
      maxDrawdownPct: testResult.kpis.maxDrawdownPct,
      totalTrades: testResult.kpis.totalTrades,
      outperformanceVsSp500: testResult.kpis.outperformanceVsSp500,
      outperformanceVsWorld: testResult.kpis.outperformanceVsWorld
    } : null;

    try {
      if (!forceAsNewCopy && selectedStrategyId && selectedStrategyId !== 'new') {
        await http.put(`/strategies/${selectedStrategyId}`, {
          name: strategyName.trim(),
          description: strategyDescription.trim(),
          is_public: isPublic,
          strategy_type: effectiveDbStrategyType,
          parameters,
          performance_summary: performanceSummary
        });
        setFeedback({ type: 'success', text: `Strategie "${strategyName}" succesvol bijgewerkt!` });
      } else {
        const copyName = forceAsNewCopy && currentSelectedStrategyObj && strategyName.trim() === currentSelectedStrategyObj.name
          ? `${strategyName.trim()} (Kopie)`
          : strategyName.trim();
        const res = await http.post('/strategies', {
          name: copyName,
          description: strategyDescription.trim(),
          is_public: isPublic,
          strategy_type: effectiveDbStrategyType,
          parameters,
          performance_summary: performanceSummary
        });
        setStrategyName(copyName);
        setSelectedStrategyId(res.data.strategy_id);
        setFeedback({ type: 'success', text: `Nieuwe strategie "${copyName}" succesvol opgeslagen!` });
      }
      await fetchMyStrategies();
      if (onStrategySaved) onStrategySaved();
    } catch (err) {
      console.error('Fout bij opslaan:', err);
      setFeedback({ type: 'error', text: err.response?.data?.message || 'Fout bij opslaan strategie.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStrategy = () => {
    if (!strategyName.trim()) {
      setFeedback({ type: 'error', text: 'Geef eerst een naam op voor deze strategie.' });
      return;
    }

    if (selectedStrategyId && selectedStrategyId !== 'new') {
      setBuilderConfirmModal({
        isOpen: true,
        mode: 'UPDATE_EXISTING',
        title: `Strategie "${strategyName}" aanpassen of als nieuwe kopie opslaan?`,
        description: isProtectedExistingStockStrategy
          ? `Let op: "${strategyName}" is een actieve/bestaande aandelenstrategie. Wil je veilig opslaan als een nieuwe kopie (aanbevolen), of de bestaande strategie overschrijven?`
          : `Je bewerkt momenteel een bestaande strategie (ID #${selectedStrategyId}). Wil je deze overschrijven of opslaan als nieuwe kopie?`,
        details: [
          `Naam: ${strategyName}`,
          `Blauwdruk: ${strategyBlueprint === 'SINGLE_ETF' ? 'Single-ETF' : strategyBlueprint === 'ETF' ? 'Multi-ETF' : 'Aandelen op Parameters'}`,
          `Tip: Kies "Opslaan als Nieuwe Kopie" om je huidige aandelenstrategie 100% ongewijzigd te laten.`
        ]
      });
    } else {
      executeSaveStrategy(false);
    }
  };

  const handleActivateOnPortfolio = () => {
    if ((!selectedStrategyId || selectedStrategyId === 'new') && !strategyName.trim()) {
      setFeedback({ type: 'error', text: 'Geef eerst een naam op en sla de strategie op om haar als doel te activeren.' });
      return;
    }
    const existingPrio = activeEntryForSelected ? activeEntryForSelected.priority_order : userActiveStrategies.length + 1;
    setActivatePriority(existingPrio);
    setBuilderConfirmModal({
      isOpen: true,
      mode: 'ACTIVATE',
      title: `Strategie "${strategyName}" koppelen als actief doel?`,
      description: `Je activeert deze strategie op jouw portefeuille. De inleg, looptijd en het streefbedrag stel je vervolgens per doel in bij Tab 1 (Actieve Doelen & Prioriteit).`,
      details: [
        `Strategie: ${strategyName}`,
        `Prioriteit: #${existingPrio}`,
        `Verkoopregel: ${allowSellingMode === 'buy_only' ? 'Nooit verkopen (Buy & Hold)' : allowSellingMode === 'score_drop_only' ? 'Alleen noodverkoop bij Score < 5' : 'Volledige verkoopregels'}`
      ]
    });
  };

  const executeActivateOnPortfolio = async () => {
    setBuilderConfirmModal(prev => ({ ...prev, isOpen: false }));
    setActivating(true);
    try {
      let stratId = selectedStrategyId;
      if (!stratId || stratId === 'new') {
        const res = await http.post('/strategies', {
          name: strategyName.trim(),
          description: strategyDescription.trim(),
          is_public: isPublic,
          strategy_type: effectiveDbStrategyType,
          parameters: buildParametersPayload()
        });
        stratId = res.data.strategy_id;
        setSelectedStrategyId(stratId);
      }

      await http.post('/strategies/my-active', {
        strategy_id: Number(stratId),
        priority_order: Number(activatePriority || 1),
        funding_mode: effectiveDbStrategyType === 'ETF' ? 'monthly_amount' : 'available_cash',
        monthly_budget: effectiveDbStrategyType === 'ETF' ? 200 : 500,
        allow_selling: allowSellingMode
      });
      setFeedback({
        type: 'success',
        text: `⚡ Strategie "${strategyName}" is gekoppeld op Prioriteit #${activatePriority}! Stel bij "Actieve Doelen & Prioriteit" je doelbedrag en looptijd in.`
      });
      await fetchMyStrategies();
      if (onStrategySaved) onStrategySaved();
    } catch (err) {
      console.error('Fout bij activeren strategie:', err);
      setFeedback({ type: 'error', text: err.response?.data?.message || 'Fout bij activeren van strategie.' });
    } finally {
      setActivating(false);
    }
  };

  const requestDeleteCustomStrategy = () => {
    if (!currentSelectedStrategyObj || currentSelectedStrategyObj.is_system_default) return;
    setBuilderConfirmModal({
      isOpen: true,
      mode: 'DELETE_STRATEGY',
      title: `Strategie "${strategyName}" definitief verwijderen?`,
      description: `Weet je zeker dat je "${strategyName}" wilt verwijderen uit de Strategie Builder?`,
      details: [
        `Historische meldingen van deze strategie blijven altijd bewaard.`
      ]
    });
  };

  const executeDeleteCustomStrategy = async () => {
    if (!currentSelectedStrategyObj) return;
    setBuilderConfirmModal(prev => ({ ...prev, isOpen: false }));
    try {
      if (activeEntryForSelected) {
        await http.delete(`/strategies/my-active/${activeEntryForSelected.entry_id}`).catch(() => {});
      }
      await http.delete(`/strategies/${currentSelectedStrategyObj.strategy_id}`);
      const deletedName = currentSelectedStrategyObj.name;
      resetToNew('STOCKS');
      setFeedback({ type: 'success', text: `🗑️ Strategie "${deletedName}" is verwijderd.` });
      await fetchMyStrategies();
      if (onStrategySaved) onStrategySaved();
    } catch (err) {
      setFeedback({ type: 'error', text: err.response?.data?.message || 'Kon strategie niet verwijderen.' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header: Uitleg & Strategie Kiezer */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-gray-200 shadow-2xs space-y-5">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 pb-4 border-b border-gray-100">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="p-2 bg-purple-50 text-purple-600 rounded-xl">
                <i className="ph-fill ph-sliders-horizontal text-xl"></i>
              </span>
              <div>
                <h2 className="text-lg sm:text-xl font-black text-gray-900">
                  Strategieën Ontwerpen (De Spelregels)
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Ontwerp hier <strong>wat</strong> er gekocht/verkocht wordt en onder welke voorwaarden. Je persoonlijke eindbedrag, startdatum en budget stel je per <strong>Doel</strong> in bij Tab 1.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
            <select
              value={selectedStrategyId}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'new') {
                  resetToNew(strategyBlueprint);
                } else {
                  const found = strategies.find(s => String(s.strategy_id) === val);
                  if (found) loadStrategyData(found);
                }
              }}
              className="flex-1 lg:w-72 bg-slate-50 border border-gray-300 rounded-xl px-3 py-2 text-xs font-bold text-gray-900 outline-none focus:ring-2 focus:ring-purple-500"
            >
              <option value="new">✨ + Nieuwe Strategie Ontwerpen</option>
              <optgroup label="Bestaande Strategieën">
                {strategies.map(s => (
                  <option key={s.strategy_id} value={s.strategy_id}>
                    [{(s.strategy_type || 'STOCKS') === 'ETF' ? 'ETF' : 'Aandelen'}] {s.name}
                  </option>
                ))}
              </optgroup>
            </select>

            {currentSelectedStrategyObj && !currentSelectedStrategyObj.is_system_default && (
              <button
                type="button"
                onClick={requestDeleteCustomStrategy}
                className="px-3 py-2 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-xl text-xs font-bold transition-colors"
                title="Strategie verwijderen"
              >
                <i className="ph-bold ph-trash"></i>
              </button>
            )}
          </div>
        </div>

        {/* Beschermingsbanner bij bestaande aandelenstrategie */}
        {isProtectedExistingStockStrategy && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-950">
            <i className="ph-fill ph-shield-check text-amber-600 text-lg shrink-0 mt-0.5"></i>
            <div>
              <strong>Beschermde Bestaande Aandelenstrategie:</strong> Alle uitgebreide kernregels van deze strategie blijven 100% intact. Wil je iets nieuws uitproberen? Klik dan op <strong>"✨ + Nieuwe Strategie Ontwerpen"</strong> of gebruik onderaan <strong>"Opslaan als Nieuwe Kopie"</strong>.
            </div>
          </div>
        )}

        {/* STAP 1: Blueprint & Basisgegevens */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-purple-600 text-white text-xs font-black flex items-center justify-center">1</span>
            <h3 className="text-sm font-black text-gray-900">Kies Type Strategie &amp; Naam</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[
              {
                id: 'SINGLE_ETF',
                icon: '🛡️',
                title: '1 Vaste ETF (bv. Pensioen WEBN)',
                desc: 'Kies 1 wereld-ETF + min. orderbedrag (bv. €200) om transactiekosten te vermijden.'
              },
              {
                id: 'ETF',
                icon: '🌍',
                title: 'Multi-ETF Verdeling',
                desc: 'Verdeel inleg over meerdere ETF’s met vaste streefpercentages (som = 100%).'
              },
              {
                id: 'STOCKS',
                icon: '💎',
                title: 'Aandelen op Parameters',
                desc: 'Selecteer en combineer zelf alle bekende fundamentele, waarderings- & technische regels.'
              }
            ].map(bp => {
              const active = strategyBlueprint === bp.id;
              return (
                <button
                  key={bp.id}
                  type="button"
                  onClick={() => setStrategyBlueprint(bp.id)}
                  className={`text-left p-3.5 rounded-2xl border-2 transition-all ${
                    active
                      ? 'border-purple-600 bg-purple-50/70 shadow-xs'
                      : 'border-gray-200 bg-white hover:border-purple-300'
                  }`}
                >
                  <div className="flex items-center gap-2 font-black text-xs text-gray-900">
                    <span>{bp.icon}</span>
                    <span>{bp.title}</span>
                  </div>
                  <p className="text-[11px] text-gray-600 mt-1 leading-relaxed">{bp.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-gray-600 mb-1">Strategienaam *</label>
              <input
                type="text"
                value={strategyName}
                onChange={(e) => setStrategyName(e.target.value)}
                placeholder="bv. Wereld-ETF WEBN (Min. €200)"
                className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl text-xs font-bold text-gray-900 outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-bold text-gray-600 mb-1">Korte omschrijving (wat doet deze strategie?)</label>
              <input
                type="text"
                value={strategyDescription}
                onChange={(e) => setStrategyDescription(e.target.value)}
                placeholder="bv. Maandelijkse wereld-ETF opbouw zonder verkoop, order pas vanaf €200."
                className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl text-xs font-medium text-gray-800 outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>
          </div>
        </div>
      </div>

      {/* STAP 2: Selectie-, Koop- & Verkoopregels */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-gray-200 shadow-2xs space-y-5">
        <div className="flex items-center gap-2 border-b border-gray-100 pb-3">
          <span className="w-6 h-6 rounded-full bg-purple-600 text-white text-xs font-black flex items-center justify-center">2</span>
          <div>
            <h3 className="text-sm font-black text-gray-900">Selectie-, Koop- &amp; Verkoopregels</h3>
            <p className="text-xs text-gray-500">Bepaal exact welke assets in aanmerking komen en wanneer er gekocht of verkocht wordt.</p>
          </div>
        </div>

        {/* Blueprint 1: SINGLE_ETF */}
        {strategyBlueprint === 'SINGLE_ETF' && (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-bold text-emerald-950 mb-1">ETF Ticker *</label>
                <input
                  type="text"
                  value={singleEtfTicker}
                  onChange={(e) => setSingleEtfTicker(e.target.value.toUpperCase())}
                  placeholder="WEBN.DE"
                  className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-xl font-black text-gray-900 outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-emerald-950 mb-1">Volledige ETF Naam</label>
                <input
                  type="text"
                  value={singleEtfName}
                  onChange={(e) => setSingleEtfName(e.target.value)}
                  placeholder="Amundi Prime All Country World UCITS ETF"
                  className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-xl font-semibold text-gray-800 outline-none"
                />
              </div>
              <div>
                <label className="block font-bold text-emerald-950 mb-1">ISIN (optioneel)</label>
                <input
                  type="text"
                  value={singleEtfIsin}
                  onChange={(e) => setSingleEtfIsin(e.target.value.toUpperCase())}
                  placeholder="IE0003XJA0J9"
                  className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-xl font-mono font-bold text-gray-800 outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-gray-200">
                <label className="block font-bold text-gray-800 mb-1">Standaard verwacht jaarrendement (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="30"
                  value={singleEtfDefaultReturnPct}
                  onChange={(e) => setSingleEtfDefaultReturnPct(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900 outline-none"
                />
                <p className="text-[11px] text-gray-500 mt-1">Handig als richtlijn wanneer een nieuwe ETF (zoals WEBN) nog weinig koershistorie heeft.</p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-gray-200">
                <label className="block font-bold text-gray-800 mb-1">Verkoopgedrag</label>
                <select
                  value={allowSellingMode}
                  onChange={(e) => setAllowSellingMode(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900 outline-none"
                >
                  <option value="buy_only">🔒 Nooit verkopen (100% Buy &amp; Hold)</option>
                  <option value="full_strategy">⚖️ Actief herbalanceren bij verkoop</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Blueprint 2: Multi-ETF */}
        {strategyBlueprint === 'ETF' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-gray-700">ETF Mandje &amp; Doelwegingen</span>
              <span className={`font-black px-2.5 py-0.5 rounded-full ${Math.round(totalEtfWeight) === 100 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                Totaal: {totalEtfWeight}% {Math.round(totalEtfWeight) === 100 ? '✓' : '(moet 100% zijn)'}
              </span>
            </div>
            <div className="space-y-2">
              {etfAllocations.map((item, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center text-xs bg-slate-50 p-2 rounded-xl border border-gray-200">
                  <input
                    type="text"
                    value={item.ticker}
                    onChange={(e) => setEtfAllocations(prev => prev.map((x, i) => i === idx ? { ...x, ticker: e.target.value.toUpperCase() } : x))}
                    placeholder="Ticker"
                    className="col-span-3 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-black text-gray-900"
                  />
                  <input
                    type="text"
                    value={item.name}
                    onChange={(e) => setEtfAllocations(prev => prev.map((x, i) => i === idx ? { ...x, name: e.target.value } : x))}
                    placeholder="ETF Naam"
                    className="col-span-6 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-medium text-gray-800"
                  />
                  <div className="col-span-2 flex items-center gap-1">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={item.weightPct}
                      onChange={(e) => setEtfAllocations(prev => prev.map((x, i) => i === idx ? { ...x, weightPct: Number(e.target.value) } : x))}
                      className="w-full px-2 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-right"
                    />
                    <span className="font-bold text-gray-500">%</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEtfAllocations(prev => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-gray-400 hover:text-red-600 flex justify-center"
                  >
                    <i className="ph-bold ph-trash"></i>
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setEtfAllocations(prev => [...prev, { ticker: '', name: '', weightPct: 0 }])}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-gray-800 rounded-xl text-xs font-bold"
            >
              + ETF Toevoegen
            </button>
          </div>
        )}

        {/* Blueprint 3: STOCKS (Bestaande kernregels + Dynamische Parameter-Regelbouwer) */}
        {strategyBlueprint === 'STOCKS' && (
          <div className="space-y-5">
            {/* Bestaande kernregels compact & overzichtelijk */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black text-gray-900 uppercase tracking-wider">
                  Basis Kernregels (Aandelen Engine)
                </h4>
                <span className="text-[11px] text-gray-500 font-semibold">
                  Standaard actief op je bestaande aandelenstrategie
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                <label className="flex items-center gap-2 p-2.5 bg-white rounded-xl border border-gray-200 cursor-pointer">
                  <input type="checkbox" checked={requireScore5} onChange={(e) => setRequireScore5(e.target.checked)} className="rounded text-purple-600" />
                  <span className="font-bold text-gray-800">Kwaliteitsscore = 5/5 vereist</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 bg-white rounded-xl border border-gray-200 cursor-pointer">
                  <input type="checkbox" checked={requireWaardeverdelingRise} onChange={(e) => setRequireWaardeverdelingRise(e.target.checked)} className="rounded text-purple-600" />
                  <span className="font-bold text-gray-800">Stijgende Waardeverdeling vereist</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 bg-white rounded-xl border border-gray-200 cursor-pointer">
                  <input type="checkbox" checked={useTrendFilter200Sma} onChange={(e) => setUseTrendFilter200Sma(e.target.checked)} className="rounded text-purple-600" />
                  <span className="font-bold text-gray-800">200-SMA Trendfilter (kopen boven SMA)</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 bg-white rounded-xl border border-gray-200 cursor-pointer">
                  <input type="checkbox" checked={usePortfolioRelativeWeight} onChange={(e) => setUsePortfolioRelativeWeight(e.target.checked)} className="rounded text-purple-600" />
                  <span className="font-bold text-gray-800">Weging o.b.v. Waardeverdeling</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 bg-white rounded-xl border border-gray-200 cursor-pointer">
                  <input type="checkbox" checked={enableActiveRebalance} onChange={(e) => setEnableActiveRebalance(e.target.checked)} className="rounded text-purple-600" />
                  <span className="font-bold text-gray-800">Actieve Herbalancering (bijsturen)</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 bg-white rounded-xl border border-gray-200 cursor-pointer">
                  <input type="checkbox" checked={sellOnScoreDrop} onChange={(e) => setSellOnScoreDrop(e.target.checked)} className="rounded text-purple-600" />
                  <span className="font-bold text-gray-800">Verkopen bij Score &lt; 5</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 bg-white rounded-xl border border-gray-200 cursor-pointer">
                  <input type="checkbox" checked={useWaardeverdelingSell} onChange={(e) => setUseWaardeverdelingSell(e.target.checked)} className="rounded text-purple-600" />
                  <span className="font-bold text-gray-800">Verkopen/Snoeien bij daling Waardeverdeling</span>
                </label>

                <div className="p-2.5 bg-white rounded-xl border border-gray-200 flex items-center justify-between gap-2">
                  <span className="font-bold text-gray-800">Max Prijs / Intrinsiek:</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.5"
                    max="5"
                    value={maxPriceToIntrinsicRatio}
                    onChange={(e) => setMaxPriceToIntrinsicRatio(e.target.value)}
                    className="w-20 px-2 py-1 border border-gray-300 rounded-lg font-bold text-right"
                  />
                </div>

                <div className="p-2.5 bg-white rounded-xl border border-gray-200 flex items-center justify-between gap-2">
                  <span className="font-bold text-gray-800">Take-Profit Ratio (0=uit):</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="10"
                    value={takeProfitAtIntrinsicRatio}
                    onChange={(e) => setTakeProfitAtIntrinsicRatio(e.target.value)}
                    className="w-20 px-2 py-1 border border-gray-300 rounded-lg font-bold text-right"
                  />
                </div>
              </div>
            </div>

            {/* Dynamische Parameter-Regelbouwer: ALLE bekende parameters */}
            <StrategyRuleBuilder
              title="Extra Koopregels op alle Aandeel-/ETF-parameters"
              subtitle="Kies vrij uit fundamentele cijfers (FCF, ROE, LTD/Equity, Score), waardering (Intrinsieke waarde, Koopmarge) en technische signalen (MACD, 200-SMA, ATH)."
              accentColor="emerald"
              rules={customBuyRules}
              onChange={setCustomBuyRules}
              emptyText="Geen extra parameterregels toegevoegd. Gebruik de keuzelijst hieronder om parameters te combineren."
            />

            <StrategyRuleBuilder
              title="Extra Verkoopregels op alle Aandeel-/ETF-parameters"
              subtitle="Stel optioneel extra voorwaarden in wanneer een positie verkocht of afgebouwd moet worden."
              accentColor="rose"
              rules={customSellRules}
              onChange={setCustomSellRules}
              emptyText="Geen extra verkoopregels op parameters toegevoegd."
            />
          </div>
        )}
      </div>

      {/* STAP 3: Order-, Kosten- & Risicoregels + Opslaan */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-gray-200 shadow-2xs space-y-5">
        <div className="flex items-center gap-2 border-b border-gray-100 pb-3">
          <span className="w-6 h-6 rounded-full bg-purple-600 text-white text-xs font-black flex items-center justify-center">3</span>
          <div>
            <h3 className="text-sm font-black text-gray-900">Order- &amp; Kostenregels + Opslaan</h3>
            <p className="text-xs text-gray-500">Bepaal minimum ordergroottes (om transactiekosten te drukken), fractionele aandelen en taksen.</p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-bold text-gray-700 mb-1">Min. Orderbedrag (€)</label>
            <input
              type="number"
              min="0"
              step="25"
              value={minOrderAmount}
              onChange={(e) => setMinOrderAmount(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
            />
            <span className="text-[10px] text-gray-500">bv. €200 voor Pensioen WEBN</span>
          </div>

          <div>
            <label className="block font-bold text-gray-700 mb-1">Max Posities (0 = geen limiet)</label>
            <input
              type="number"
              min="0"
              value={maxPositions}
              onChange={(e) => setMaxPositions(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
            />
          </div>

          <div>
            <label className="block font-bold text-gray-700 mb-1">Brokerkost / order (€)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              value={feePerOrder}
              onChange={(e) => setFeePerOrder(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
            />
          </div>

          <div>
            <label className="block font-bold text-gray-700 mb-1">Beurstaks TOB (%)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={taxRatePct}
              onChange={(e) => setTaxRatePct(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-gray-300 rounded-xl font-bold text-gray-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={allowFractionalShares}
              onChange={(e) => setAllowFractionalShares(e.target.checked)}
              className="rounded text-purple-600"
            />
            <span className="font-bold text-gray-800">Fractionele stuks toestaan (uit = gehele stuks)</span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={enableCapitalGainsTax}
              onChange={(e) => setEnableCapitalGainsTax(e.target.checked)}
              className="rounded text-purple-600"
            />
            <span className="font-bold text-gray-800">Meerwaardebelasting meerekenen ({capitalGainsTaxRate}%)</span>
          </label>
        </div>

        {/* Feedback */}
        {feedback.text && (
          <div className={`p-3 rounded-xl text-xs font-bold border ${
            feedback.type === 'error'
              ? 'bg-red-50 text-red-800 border-red-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}>
            {feedback.text}
          </div>
        )}

        {/* Backtest resultaat samenvatting */}
        {testResult?.kpis && (
          <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap gap-4">
              <span><strong>10j Rendement:</strong> +{Number(testResult.kpis.totalReturnPct || 0).toFixed(1)}%</span>
              <span><strong>CAGR:</strong> +{Number(testResult.kpis.cagrPct || 0).toFixed(1)}%/jr</span>
              <span><strong>Max Drawdown:</strong> {Number(testResult.kpis.maxDrawdownPct || 0).toFixed(1)}%</span>
            </div>
            {onOpenBacktest && (
              <button type="button" onClick={onOpenBacktest} className="text-indigo-700 font-black underline">
                Open uitgebreide backtest →
              </button>
            )}
          </div>
        )}

        {/* Actieknoppen */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-gray-100">
          {strategyBlueprint === 'STOCKS' ? (
            <button
              type="button"
              onClick={handleTestStrategy}
              disabled={testing}
              className="px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-50"
            >
              <i className={`ph-bold ${testing ? 'ph-spinner animate-spin' : 'ph-play-circle'}`}></i>
              <span>{testing ? 'Simuleren...' : 'Snel Testen (10j Backtest)'}</span>
            </button>
          ) : (
            <div className="text-[11px] text-gray-500 font-medium">
              💡 Sla de strategie op en koppel ze daarna aan een Doel in Tab 1.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={handleActivateOnPortfolio}
              disabled={activating}
              className="px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
            >
              <i className="ph-fill ph-lightning text-amber-300"></i>
              <span>{activating ? 'Koppelen...' : 'Koppel als Actief Doel'}</span>
            </button>

            {selectedStrategyId !== 'new' && (
              <button
                type="button"
                onClick={() => executeSaveStrategy(true)}
                disabled={saving}
                className="px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 disabled:opacity-50"
              >
                <i className="ph-bold ph-copy"></i>
                <span>Opslaan als Nieuwe Kopie</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSaveStrategy}
              disabled={saving}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 disabled:opacity-50"
            >
              <i className="ph-bold ph-floppy-disk"></i>
              <span>{saving ? 'Opslaan...' : (selectedStrategyId !== 'new' ? 'Strategie Bijwerken' : 'Nieuwe Strategie Opslaan')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Bevestigingsmodal */}
      {builderConfirmModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 border-2 border-gray-200 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">Bevestiging Vereist</span>
                <h3 className="text-base font-black text-gray-900">{builderConfirmModal.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setBuilderConfirmModal(prev => ({ ...prev, isOpen: false }))}
                className="text-gray-400 hover:text-gray-700 font-bold text-sm"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-gray-700 leading-relaxed font-medium">{builderConfirmModal.description}</p>

            {builderConfirmModal.details?.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs text-gray-700">
                {builderConfirmModal.details.map((line, idx) => (
                  <div key={idx} className="flex items-start gap-2">
                    <span className="text-purple-600 font-black">•</span>
                    <span>{line}</span>
                  </div>
                ))}
              </div>
            )}

            {builderConfirmModal.mode === 'ACTIVATE' && (
              <div className="p-3.5 rounded-2xl bg-purple-50 border border-purple-200 space-y-2 text-xs">
                <label className="block font-black text-purple-950">Prioriteit van dit doel:</label>
                <select
                  value={activatePriority}
                  onChange={(e) => setActivatePriority(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-purple-300 rounded-xl font-bold text-gray-900 outline-none"
                >
                  {Array.from({ length: (activeEntryForSelected ? userActiveStrategies.length : userActiveStrategies.length + 1) }, (_, i) => i + 1).map(p => (
                    <option key={p} value={p}>
                      Prioriteit #{p} {p === 1 ? '(Hoogste prioriteit)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => setBuilderConfirmModal(prev => ({ ...prev, isOpen: false }))}
                className="px-4 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-extrabold"
              >
                Annuleren
              </button>

              {builderConfirmModal.mode === 'UPDATE_EXISTING' && (
                <>
                  <button
                    type="button"
                    onClick={() => executeSaveStrategy(true)}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold"
                  >
                    ✨ Opslaan als Nieuwe Kopie
                  </button>
                  <button
                    type="button"
                    onClick={() => executeSaveStrategy(false)}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
                  >
                    💾 Ja, Bestaande Overschrijven
                  </button>
                </>
              )}

              {builderConfirmModal.mode === 'ACTIVATE' && (
                <button
                  type="button"
                  onClick={executeActivateOnPortfolio}
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-extrabold"
                >
                  ⚡ Ja, Koppelen op Prioriteit #{activatePriority}
                </button>
              )}

              {builderConfirmModal.mode === 'DELETE_STRATEGY' && (
                <button
                  type="button"
                  onClick={executeDeleteCustomStrategy}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold"
                >
                  🗑️ Ja, Definitief Verwijderen
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StrategyBuilderTab;
