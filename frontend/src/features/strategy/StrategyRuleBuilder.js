import React, { useState } from 'react';
import {
  PARAMETER_CATEGORIES,
  STRATEGY_PARAMETERS_CATALOG,
  NUMERIC_OPERATORS,
  createRuleFromParam
} from './strategyParametersCatalog';

const StrategyRuleBuilder = ({
  title,
  subtitle,
  accentColor = 'emerald', // 'emerald' | 'rose'
  rules = [],
  onChange,
  emptyText = 'Nog geen regels toegevoegd. Voeg hieronder een parameterregel toe.'
}) => {
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [paramToAdd, setParamToAdd] = useState(STRATEGY_PARAMETERS_CATALOG[0].key);

  const filteredParams = selectedCategory === 'ALL'
    ? STRATEGY_PARAMETERS_CATALOG
    : STRATEGY_PARAMETERS_CATALOG.filter(p => p.category === selectedCategory);

  const handleCategoryChange = (cat) => {
    setSelectedCategory(cat);
    const list = cat === 'ALL'
      ? STRATEGY_PARAMETERS_CATALOG
      : STRATEGY_PARAMETERS_CATALOG.filter(p => p.category === cat);
    if (list.length > 0 && !list.some(p => p.key === paramToAdd)) {
      setParamToAdd(list[0].key);
    }
  };

  const handleAddRule = () => {
    const newRule = createRuleFromParam(paramToAdd);
    onChange([...rules, newRule]);
  };

  const handleUpdateRule = (ruleId, patch) => {
    onChange(rules.map(r => (r.id === ruleId ? { ...r, ...patch } : r)));
  };

  const handleRemoveRule = (ruleId) => {
    onChange(rules.filter(r => r.id !== ruleId));
  };

  const isBuy = accentColor === 'emerald';
  const boxStyle = isBuy
    ? 'bg-emerald-50/50 border-emerald-200'
    : 'bg-rose-50/50 border-rose-200';
  const badgeStyle = isBuy
    ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
    : 'bg-rose-100 text-rose-800 border-rose-200';
  const btnStyle = isBuy
    ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
    : 'bg-rose-600 hover:bg-rose-700 text-white';

  return (
    <div className={`rounded-2xl border p-4 space-y-3 ${boxStyle}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-black text-gray-900 flex items-center gap-2">
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${badgeStyle}`}>
              {isBuy ? 'KOOPREGELS' : 'VERKOOPREGELS'}
            </span>
            <span>{title}</span>
          </h4>
          {subtitle && <p className="text-xs text-gray-600 mt-0.5">{subtitle}</p>}
        </div>
        <span className="text-[11px] font-bold text-gray-500 shrink-0">
          {rules.length} {rules.length === 1 ? 'regel' : 'regels'}
        </span>
      </div>

      {/* Bestaande regels */}
      {rules.length === 0 ? (
        <div className="p-3 rounded-xl bg-white/80 border border-dashed border-gray-300 text-xs text-gray-500 text-center">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-2">
          {rules.map((rule, idx) => {
            const paramDef = STRATEGY_PARAMETERS_CATALOG.find(p => p.key === rule.paramKey);
            if (!paramDef) return null;

            return (
              <div
                key={rule.id}
                className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-white border border-gray-200 shadow-2xs text-xs"
              >
                <span className="text-[10px] font-black text-gray-400 w-5 text-center">
                  #{idx + 1}
                </span>

                {/* Parameter selector */}
                <select
                  value={rule.paramKey}
                  onChange={(e) => {
                    const nextParam = STRATEGY_PARAMETERS_CATALOG.find(p => p.key === e.target.value);
                    if (nextParam) {
                      handleUpdateRule(rule.id, {
                        paramKey: nextParam.key,
                        operator: nextParam.defaultOp,
                        value: nextParam.defaultValue
                      });
                    }
                  }}
                  className="flex-1 min-w-[200px] px-2.5 py-1.5 bg-slate-50 border border-gray-200 rounded-lg font-bold text-gray-900 outline-none"
                >
                  {STRATEGY_PARAMETERS_CATALOG.map(p => (
                    <option key={p.key} value={p.key}>
                      {p.label}
                    </option>
                  ))}
                </select>

                {/* Operator */}
                {paramDef.valueType === 'number' ? (
                  <select
                    value={rule.operator}
                    onChange={(e) => handleUpdateRule(rule.id, { operator: e.target.value })}
                    className="px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-800 outline-none"
                  >
                    {NUMERIC_OPERATORS.map(op => (
                      <option key={op.value} value={op.value}>{op.label}</option>
                    ))}
                  </select>
                ) : (
                  <span className="px-2 py-1 rounded-lg bg-gray-100 text-gray-600 font-bold">
                    is
                  </span>
                )}

                {/* Waarde */}
                {paramDef.valueType === 'boolean' && (
                  <select
                    value={String(rule.value)}
                    onChange={(e) => handleUpdateRule(rule.id, { value: e.target.value === 'true' })}
                    className="px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900 outline-none"
                  >
                    <option value="true">Waar (Ja)</option>
                    <option value="false">Onwaar (Nee)</option>
                  </select>
                )}

                {paramDef.valueType === 'select' && (
                  <select
                    value={rule.value}
                    onChange={(e) => handleUpdateRule(rule.id, { value: e.target.value })}
                    className="px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900 outline-none"
                  >
                    {(paramDef.options || []).map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                )}

                {paramDef.valueType === 'number' && (
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={paramDef.min}
                      max={paramDef.max}
                      step={paramDef.step || 'any'}
                      value={rule.value}
                      onChange={(e) => handleUpdateRule(rule.id, { value: e.target.value === '' ? '' : Number(e.target.value) })}
                      className="w-24 px-2.5 py-1.5 bg-white border border-gray-300 rounded-lg font-bold text-gray-900 outline-none text-right"
                    />
                    {paramDef.unit && (
                      <span className="text-[11px] font-bold text-gray-500">{paramDef.unit}</span>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleRemoveRule(rule.id)}
                  className="ml-auto p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                  title="Regel verwijderen"
                >
                  <i className="ph-bold ph-trash text-sm"></i>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Nieuwe regel toevoegen */}
      <div className="pt-2 border-t border-gray-200/70 flex flex-wrap items-center gap-2 text-xs">
        <select
          value={selectedCategory}
          onChange={(e) => handleCategoryChange(e.target.value)}
          className="px-2.5 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-700 outline-none"
        >
          <option value="ALL">Alle categorieën</option>
          {PARAMETER_CATEGORIES.map(c => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>

        <select
          value={paramToAdd}
          onChange={(e) => setParamToAdd(e.target.value)}
          className="flex-1 min-w-[210px] px-2.5 py-2 bg-white border border-gray-300 rounded-xl font-bold text-gray-900 outline-none"
        >
          {filteredParams.map(p => (
            <option key={p.key} value={p.key}>
              {p.label} — {p.description}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={handleAddRule}
          className={`px-3.5 py-2 rounded-xl font-extrabold shadow-2xs transition-all flex items-center gap-1.5 ${btnStyle}`}
        >
          <i className="ph-bold ph-plus"></i>
          <span>Regel Toevoegen</span>
        </button>
      </div>
    </div>
  );
};

export default StrategyRuleBuilder;
