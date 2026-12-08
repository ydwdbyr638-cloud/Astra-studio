import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { OpenAILogo, ClaudeLogo, GeminiLogo, GrokLogo, DeepSeekLogo } from './ProviderLogos';

interface IntroAnimationProps {
  onComplete: () => void;
}

export const IntroAnimation: React.FC<IntroAnimationProps> = ({ onComplete }) => {
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsVisible(false);
      setTimeout(onComplete, 480);
    }, 3400);

    return () => clearTimeout(timer);
  }, [onComplete]);

  const handleSkip = () => {
    setIsVisible(false);
    setTimeout(onComplete, 220);
  };

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, filter: 'blur(14px)' }}
          transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
          onClick={handleSkip}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#edf1f7]/65 backdrop-blur-2xl cursor-pointer select-none overflow-hidden px-4"
        >
          {/* Soft Non-Neon Editorial Mist Reflections */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] sm:w-[760px] h-[520px] bg-gradient-to-tr from-[#A8C8BE]/45 via-[#DEC2B2]/40 to-[#A5C0E2]/45 rounded-full blur-[110px] pointer-events-none" />

          <motion.div
            initial={{ scale: 0.94, opacity: 0, y: 14, filter: 'blur(14px)' }}
            animate={{
              scale: 1,
              opacity: 1,
              y: 0,
              filter: 'blur(0px)',
              transition: { duration: 0.72, ease: [0.16, 1, 0.3, 1] },
            }}
            exit={{ scale: 1.03, opacity: 0, y: -10, filter: 'blur(10px)' }}
            className="relative z-10 flex flex-col items-center text-center max-w-xl w-full"
          >
            <div className="relative overflow-hidden px-8 py-10 sm:px-14 sm:py-12 rounded-3xl glass-panel-elevated w-full">
              {/* Soft diagonal frosted reflection */}
              <div className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/60 to-transparent pointer-events-none animate-glass-sheen" />

              {/* Five official provider logos emerging smoothly */}
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.18, duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
                className="relative flex items-center justify-center gap-4 sm:gap-5 mb-6"
              >
                <div className="w-10 h-10 rounded-2xl glass-orb flex items-center justify-center text-[#1F5E4B]">
                  <OpenAILogo className="w-5 h-5" />
                </div>
                <div className="w-10 h-10 rounded-2xl glass-orb flex items-center justify-center text-[#A85B3A]">
                  <ClaudeLogo className="w-5 h-5" />
                </div>
                <div className="w-10 h-10 rounded-2xl glass-orb flex items-center justify-center">
                  <GeminiLogo className="w-5 h-5" />
                </div>
                <div className="w-10 h-10 rounded-2xl glass-orb flex items-center justify-center text-[#262930]">
                  <GrokLogo className="w-5 h-5" />
                </div>
                <div className="w-10 h-10 rounded-2xl glass-orb flex items-center justify-center text-[#3B4E8A]">
                  <DeepSeekLogo className="w-5 h-5" />
                </div>
              </motion.div>

              <motion.h1
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.25, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                className="relative text-2xl sm:text-4xl font-bold tracking-tight text-slate-900"
                style={{ textWrap: 'balance' }}
              >
                The next generation of AI
              </motion.h1>

              <motion.p
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.48, duration: 0.5 }}
                className="relative mt-3 text-xs sm:text-sm font-medium text-slate-600"
              >
                ChatGPT · Claude · Gemini · Grok · DeepSeek
              </motion.p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
