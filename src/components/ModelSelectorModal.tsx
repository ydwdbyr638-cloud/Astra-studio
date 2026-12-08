import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Search, Check } from 'lucide-react';
import { AIModel, ProviderId } from '../types';
import { AI_MODELS, PROVIDER_THEMES } from '../data/models';
import { ProviderLogo } from './ProviderLogos';

interface ModelSelectorModalProps {
  isOpen: boolean;
  selectedModelId: string;
  onSelectModel: (model: AIModel) => void;
  onClose: () => void;
}

const FILTER_TABS: { id: 'all' | ProviderId; label: string }[] = [
  { id: 'all', label: 'All Models' },
  { id: 'openai', label: 'ChatGPT' },
  { id: 'anthropic', label: 'Claude' },
  { id: 'google', label: 'Gemini' },
  { id: 'xai', label: 'Grok' },
  { id: 'deepseek', label: 'DeepSeek' },
];

export const ModelSelectorModal: React.FC<ModelSelectorModalProps> = ({
  isOpen,
  selectedModelId,
  onSelectModel,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'all' | ProviderId>('all');
  const [query, setQuery] = useState('');

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qNorm = q.replace(/[-_]+/g, ' ');
    return AI_MODELS.filter((m) => {
      const matchesTab = activeTab === 'all' || m.provider === activeTab;
      if (!q) return matchesTab;
      const haystack = `${m.name} ${m.providerLabel} ${m.summary} ${m.tier}`.toLowerCase();
      const haystackNorm = haystack.replace(/[-_]+/g, ' ');
      const matchesQuery = haystack.includes(q) || haystackNorm.includes(qNorm);
      return matchesTab && matchesQuery;
    });
  }, [activeTab, query]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/20 backdrop-blur-md"
          />

          {/* Modal Sheet */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-3xl max-h-[86vh] flex flex-col rounded-3xl glass-panel-elevated overflow-hidden"
          >
            {/* Header */}
            <div className="px-6 pt-5 pb-4 border-b border-white/60 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                  Select AI Model
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  Switch seamlessly across OpenAI, Anthropic, Google, xAI, and DeepSeek models
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close model selector"
                className="w-9 h-9 rounded-xl glass-button flex items-center justify-center text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & Provider Tabs */}
            <div className="px-6 py-3.5 border-b border-white/50 space-y-3 bg-white/15">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search models (e.g. Claude 4.5, ChatGPT 6, Gemini 4, Grok 4)..."
                  className="w-full h-10 pl-10 pr-4 rounded-xl glass-input text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-400/40"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {FILTER_TABS.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`relative px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        isActive ? 'text-slate-950' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="modal-provider-pill"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          className="absolute inset-0 rounded-xl bg-white/75 border border-white/90 shadow-sm"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-2">
                        {tab.id !== 'all' && (
                          <ProviderLogo provider={tab.id} className="w-3.5 h-3.5" />
                        )}
                        <span>{tab.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Models Grid */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6">
              {filteredModels.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-600">
                  No models matched "{query}". Try another name or provider.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {filteredModels.map((model) => {
                    const isSelected = model.id === selectedModelId;
                    const theme = PROVIDER_THEMES[model.provider];
                    return (
                      <motion.button
                        key={model.id}
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.985 }}
                        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                        onClick={() => {
                          onSelectModel(model);
                          onClose();
                        }}
                        style={
                          isSelected
                            ? {
                                backgroundColor: theme.softSurface,
                                borderColor: theme.accentHex,
                              }
                            : undefined
                        }
                        className={`text-left p-4 rounded-2xl border transition-all cursor-pointer flex items-start gap-3.5 ${
                          isSelected
                            ? 'shadow-sm'
                            : 'bg-white/35 border-white/75 hover:bg-white/58 hover:border-white'
                        }`}
                      >
                        <div className="w-10 h-10 rounded-xl glass-orb flex items-center justify-center shrink-0 mt-0.5">
                          <ProviderLogo provider={model.provider} className="w-5 h-5" />
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-sm text-slate-950 truncate">
                              {model.name}
                            </span>
                            {isSelected && (
                              <span
                                style={{ color: theme.accentHex }}
                                className="shrink-0"
                              >
                                <Check className="w-4 h-4" />
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 mt-0.5 tabular-nums">
                            <span>{model.providerLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>{model.tier}</span>
                            <span aria-hidden="true">·</span>
                            <span>{model.contextWindow} context</span>
                          </div>

                          <p className="text-xs text-slate-700 mt-2 leading-relaxed line-clamp-2">
                            {model.summary}
                          </p>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
