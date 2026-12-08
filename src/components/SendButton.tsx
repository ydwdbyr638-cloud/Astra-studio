import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowUp, Loader2 } from 'lucide-react';
import { ProviderId } from '../types';
import { PROVIDER_THEMES } from '../data/models';

interface SendButtonProps {
  disabled: boolean;
  isSending: boolean;
  hasText: boolean;
  provider: ProviderId;
  onClick?: () => void;
}

export const SendButton: React.FC<SendButtonProps> = ({
  disabled,
  isSending,
  hasText,
  provider,
  onClick,
}) => {
  const [pulseKey, setPulseKey] = useState(0);
  const theme = PROVIDER_THEMES[provider];
  const isReady = hasText && !isSending;

  const handlePress = () => {
    if (!disabled) {
      setPulseKey((k) => k + 1);
      onClick?.();
    }
  };

  return (
    <motion.button
      type="submit"
      disabled={disabled}
      onClick={handlePress}
      aria-label={isSending ? 'Generating response' : 'Send message'}
      whileHover={!disabled ? { scale: 1.03, y: -1 } : undefined}
      whileTap={!disabled ? { scale: 0.94 } : undefined}
      transition={{ type: 'spring', stiffness: 460, damping: 28 }}
      style={
        isReady || isSending
          ? {
              background: theme.sendGradient,
              boxShadow: theme.sendShadow,
            }
          : undefined
      }
      className={`relative overflow-hidden min-h-[46px] h-[46px] px-4 sm:px-5 rounded-2xl font-semibold text-sm flex items-center justify-center gap-2 shrink-0 whitespace-nowrap transition-colors duration-300 cursor-pointer disabled:cursor-not-allowed ${
        isReady || isSending
          ? 'text-white border border-white/25'
          : 'glass-button text-slate-400 opacity-70'
      }`}
    >
      {/* Expanding ripple transformation when message is launched */}
      <AnimatePresence>
        {pulseKey > 0 && (
          <motion.span
            key={pulseKey}
            initial={{ scale: 0.4, opacity: 0.55 }}
            animate={{ scale: 2.3, opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-0 rounded-2xl bg-white/35 pointer-events-none"
          />
        )}
      </AnimatePresence>

      {/* Subtle glass sheen glide when ready */}
      {isReady && (
        <span className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/20 to-transparent pointer-events-none animate-glass-sheen" />
      )}

      <AnimatePresence mode="wait" initial={false}>
        {isSending ? (
          <motion.span
            key="sending"
            initial={{ opacity: 0, scale: 0.75, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.75, y: -6 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 flex items-center gap-2"
          >
            <Loader2 className="w-4 h-4 animate-spin" />
            <span className="hidden sm:inline">Thinking</span>
          </motion.span>
        ) : (
          <motion.span
            key="idle"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10, scale: 0.85 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 flex items-center gap-1.5"
          >
            <span className="hidden sm:inline">Send</span>
            <motion.span
              animate={
                isReady
                  ? { y: [0, -2, 0], transition: { duration: 1.8, repeat: Infinity, ease: 'easeInOut' } }
                  : { y: 0 }
              }
              className="inline-flex"
            >
              <ArrowUp className="w-4 h-4" />
            </motion.span>
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
};
