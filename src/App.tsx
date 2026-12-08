import React, { useState, useEffect } from 'react';
import { IntroAnimation } from './components/IntroAnimation';
import { ChatWorkspace } from './components/ChatWorkspace';
import { AIModel, ChatMessage, ChatThread, EffortLevel } from './types';
import { DEFAULT_MODEL_ID, PROVIDER_THEMES, getModelById } from './data/models';
import { safeStorage } from './utils/storage';

const STORAGE_THREADS_KEY = 'astra_studio_threads_v1';
const STORAGE_MODEL_KEY = 'astra_studio_model_v1';
const STORAGE_EFFORT_KEY = 'astra_studio_effort_v1';
const VALID_EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'extra_high', 'max'];

export default function App() {
  const [showIntro, setShowIntro] = useState(true);

  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    try {
      return safeStorage.getItem(STORAGE_MODEL_KEY) || DEFAULT_MODEL_ID;
    } catch {
      return DEFAULT_MODEL_ID;
    }
  });

  const [threads, setThreads] = useState<ChatThread[]>(() => {
    try {
      const saved = safeStorage.getItem(STORAGE_THREADS_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);

  const [effort, setEffort] = useState<EffortLevel>(() => {
    try {
      const saved = safeStorage.getItem(STORAGE_EFFORT_KEY) as EffortLevel | null;
      return saved && VALID_EFFORTS.includes(saved) ? saved : 'medium';
    } catch {
      return 'medium';
    }
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        safeStorage.setItem(STORAGE_THREADS_KEY, JSON.stringify(threads));
      } catch {
        // Ignore storage quota errors
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [threads]);

  useEffect(() => {
    try {
      safeStorage.setItem(STORAGE_MODEL_KEY, selectedModelId);
    } catch {
      // Ignore storage quota errors
    }
  }, [selectedModelId]);

  useEffect(() => {
    try {
      safeStorage.setItem(STORAGE_EFFORT_KEY, effort);
    } catch {
      // Ignore storage quota errors
    }
  }, [effort]);

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const effectiveModelId =
    activeThread && activeThread.messages.length > 0 ? activeThread.modelId : selectedModelId;
  const activeModel = getModelById(effectiveModelId);
  const activeTheme = PROVIDER_THEMES[activeModel.provider];

  const handleSelectModel = (model: AIModel) => {
    if (activeThread && activeThread.messages.length > 0) {
      return;
    }
    setSelectedModelId(model.id);
    if (activeThreadId) {
      setThreads((prev) =>
        prev.map((t) => (t.id === activeThreadId ? { ...t, modelId: model.id } : t))
      );
    }
  };

  const handleSelectThread = (threadId: string) => {
    setActiveThreadId(threadId);
    const found = threads.find((t) => t.id === threadId);
    if (found) {
      setSelectedModelId(found.modelId);
    }
  };

  const handleNewThread = () => {
    setActiveThreadId(null);
  };

  const handleDeleteThread = (threadId: string) => {
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
    }
  };

  const handleClearThreads = () => {
    setThreads([]);
    setActiveThreadId(null);
  };

  const handleUpdateThreadMessages = (
    threadId: string | null,
    updater: (prev: ChatMessage[]) => ChatMessage[],
    titleHint?: string,
    modelId?: string
  ): string => {
    if (!threadId) {
      const newId = `t_${Date.now()}`;
      const newMessages = updater([]);
      const newThread: ChatThread = {
        id: newId,
        title: titleHint || 'New conversation',
        updatedAt: Date.now(),
        modelId: modelId || selectedModelId,
        messages: newMessages,
      };
      setThreads((prev) => [newThread, ...prev.slice(0, 29)]);
      setActiveThreadId(newId);
      return newId;
    }

    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId
          ? {
              ...t,
              updatedAt: Date.now(),
              modelId: modelId || t.modelId,
              messages: updater(t.messages),
            }
          : t
      )
    );
    return threadId;
  };

  return (
    <div className="relative min-h-screen w-full text-slate-900 overflow-hidden">
      {/* Opening Animation: "The next generation of AI" */}
      {showIntro && <IntroAnimation onComplete={() => setShowIntro(false)} />}

      {/* Soft Non-Neon Ambient Atmosphere — Smoothly Adapts to Selected AI Provider */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0 transition-all duration-700">
        <div
          className={`absolute -top-[14%] left-[18%] w-[640px] sm:w-[920px] h-[540px] bg-gradient-to-br ${activeTheme.ambientGradient} rounded-full blur-[120px] animate-soft-drift transition-colors duration-700`}
        />
        <div className="absolute top-[38%] -left-[10%] w-[520px] sm:w-[700px] h-[500px] bg-gradient-to-tr from-[#C7D3E3]/55 via-[#DCE2EC]/45 to-[#E5DDD5]/50 rounded-full blur-[120px]" />
        <div className="absolute -bottom-[12%] -right-[8%] w-[520px] sm:w-[720px] h-[500px] bg-gradient-to-tl from-[#D5CBC7]/55 via-[#C4CEDB]/45 to-[#E6EBF2]/50 rounded-full blur-[120px]" />
      </div>

      <ChatWorkspace
        threads={threads}
        activeThreadId={activeThreadId}
        selectedModelId={selectedModelId}
        effort={effort}
        onChangeEffort={setEffort}
        onSelectModel={handleSelectModel}
        onSelectThread={handleSelectThread}
        onNewThread={handleNewThread}
        onDeleteThread={handleDeleteThread}
        onClearThreads={handleClearThreads}
        onUpdateThreadMessages={handleUpdateThreadMessages}
      />
    </div>
  );
}
