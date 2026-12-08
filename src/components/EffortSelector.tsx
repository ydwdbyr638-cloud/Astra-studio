import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronDown, Check } from 'lucide-react';
import { EffortLevel, ProviderId } from '../types';
import { PROVIDER_THEMES } from '../data/models';
import { ProviderLogo } from './ProviderLogos';

export interface EffortOption {
  id: EffortLevel;
  label: string;
  bars: number;
  description: string;
}

export const EFFORT_OPTIONS: EffortOption[] = [
  {
    id: 'low',
    label: 'Low',
    bars: 1,
    description: 'Fastest replies, light reasoning',
  },
  {
    id: 'medium',
    label: 'Medium',
    bars: 2,
    description: 'Balanced speed and clarity',
  },
  {
    id: 'high',
    label: 'High',
    bars: 3,
    description: 'Thorough analysis & edge cases',
  },
  {
    id: 'extra_high',
    label: 'Extra high',
    bars: 4,
    description: 'Deep multi-step deliberation',
  },
  {
    id: 'max',
    label: 'Max',
    bars: 5,
    description: 'Maximum depth & verification',
  },
];

interface EffortBarsProps {
  activeBars: number;
  accentHex: string;
  animatePulse?: boolean;
}

const EffortBars: React.FC<EffortBarsProps> = ({
  activeBars,
  accentHex,
  animatePulse = false,
}) => {
  const heights = [4, 6, 8, 10, 12];
  return (
    <span className="inline-flex items-end gap-[2px] h-3.5 shrink-0" aria-hidden="true">
      {heights.map((h, idx) => {
        const isLit = idx < activeBars;
        return (
          <motion.span
            key={idx}
            initial={false}
            animate={{
              height: h,
              opacity: isLit ? 1 : 0.24,
              scaleY: isLit && animatePulse ? [1, 1.18, 1] : 1,
            }}
            transition={
              isLit && animatePulse
                ? {
                    height: { type: 'spring', stiffness: 420, damping: 26 },
                    opacity: { duration: 0.2 },
                    scaleY: {
                      duration: 1.8,
                      repeat: Infinity,
                      delay: idx * 0.1,
                      ease: 'easeInOut',
                    },
                  }
                : {
                    type: 'spring',
                    stiffness: 460,
                    damping: 28,
                    delay: idx * 0.025,
                  }
            }
            style={{
              width: 2.5,
              borderRadius: 9999,
              transformOrigin: 'bottom',
              backgroundColor: isLit ? accentHex : '#475569',
            }}
          />
        );
      })}
    </span>
  );
};

interface EffortSelectorProps {
  value: EffortLevel;
  onChange: (level: EffortLevel) => void;
  provider: ProviderId;
  modelName: string;
  disabled?: boolean;
}

export const EffortSelector: React.FC<EffortSelectorProps> = ({
  value,
  onChange,
  provider,
  modelName,
  disabled = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const theme = PROVIDER_THEMES[provider];
  const current = EFFORT_OPTIONS.find((opt) => opt.id === value) || EFFORT_OPTIONS[1];

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      {/* Trigger Button */}
      <motion.button
        type="button"
        disabled={disabled}
        whileHover={disabled ? undefined : { y: -1 }}
        whileTap={disabled ? undefined : { scale: 0.965 }}
        transition={{ type: 'spring', stiffness: 460, damping: 28 }}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`Reasoning effort: ${current.label}`}
        title={`Reasoning effort for ${modelName}: ${current.label}`}
        style={{
          backgroundColor: isOpen ? theme.softSurface : 'rgba(255, 255, 255, 0.72)',
          borderColor: isOpen ? `${theme.accentHex}45` : 'rgba(255, 255, 255, 0.9)',
        }}
        className={`h-7 px-2.5 rounded-xl border backdrop-blur-xl shadow-xs flex items-center gap-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
          disabled ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer hover:bg-white/90'
        }`}
      >
        <EffortBars
          activeBars={current.bars}
          accentHex={theme.accentHex}
          animatePulse={current.id === 'max'}
        />

        <span className="text-slate-500 font-medium hidden sm:inline">Effort</span>

        <span className="relative inline-flex items-center overflow-hidden h-4">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={current.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              style={{ color: theme.accentHex }}
              className="font-bold leading-none"
            >
              {current.label}
            </motion.span>
          </AnimatePresence>
        </span>

        <motion.span
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 26 }}
          className="inline-flex items-center text-slate-400"
        >
          <ChevronDown className="w-3 h-3" />
        </motion.span>
      </motion.button>

      {/* Upward Glass Popover */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            role="listbox"
            aria-label="Select reasoning effort"
            initial={{ opacity: 0, y: 8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="absolute bottom-full right-0 mb-2.5 z-40 w-64 rounded-2xl glass-popover p-1.5 origin-bottom-right"
          >
            <div className="px-2.5 py-1.5 mb-1 border-b border-white/60 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <ProviderLogo provider={provider} className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px] font-bold text-slate-800 truncate">
                  {modelName}
                </span>
              </div>
              <span
                style={{ color: theme.accentHex }}
                className="text-[10px] font-bold uppercase tracking-wider shrink-0"
              >
                Effort
              </span>
            </div>

            <div className="space-y-0.5">
              {EFFORT_OPTIONS.map((option) => {
                const isSelected = option.id === value;
                return (
                  <motion.button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    whileHover={{ x: 2 }}
                    whileTap={{ scale: 0.985 }}
                    transition={{ duration: 0.14 }}
                    onClick={() => {
                      onChange(option.id);
                      setIsOpen(false);
                    }}
                    className="relative w-full px-2.5 py-2 rounded-xl text-left flex items-center gap-2.5 cursor-pointer transition-colors"
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="effort-active-highlight"
                        transition={{ type: 'spring', stiffness: 430, damping: 32 }}
                        style={{
                          backgroundColor: theme.softSurface,
                          borderColor: `${theme.accentHex}38`,
                        }}
                        className="absolute inset-0 rounded-xl border shadow-xs"
                      />
                    )}

                    <span className="relative z-10 w-5 flex items-center justify-center shrink-0">
                      <EffortBars activeBars={option.bars} accentHex={theme.accentHex} />
                    </span>

                    <div className="relative z-10 flex-1 min-w-0">
                      <div
                        style={isSelected ? { color: theme.accentDarkHex } : undefined}
                        className={`text-xs font-semibold leading-tight ${
                          isSelected ? '' : 'text-slate-900'
                        }`}
                      >
                        {option.label}
                      </div>
                      <div className="text-[10.5px] text-slate-500 truncate mt-0.5">
                        {option.description}
                      </div>
                    </div>

                    {isSelected && (
                      <motion.span
                        initial={{ scale: 0.5, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                        style={{ color: theme.accentHex }}
                        className="relative z-10 shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </motion.span>
                    )}
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
