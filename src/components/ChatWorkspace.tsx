import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Plus,
  ChevronDown,
  Copy,
  Check,
  RotateCcw,
  Trash2,
  PanelLeft,
  ImagePlus,
  X,
  AlertCircle,
  Lock,
  Globe,
  ExternalLink,
} from 'lucide-react';
import { AIModel, ChatMessage, ChatThread, EffortLevel, ProviderId } from '../types';
import { AI_MODELS, PROVIDER_THEMES, getModelById } from '../data/models';
import { ProviderLogo } from './ProviderLogos';
import { SendButton } from './SendButton';
import { MessageRenderer } from './MessageRenderer';
import { ModelSelectorModal } from './ModelSelectorModal';
import { EffortSelector } from './EffortSelector';

interface ChatWorkspaceProps {
  threads: ChatThread[];
  activeThreadId: string | null;
  selectedModelId: string;
  effort: EffortLevel;
  onChangeEffort: (effort: EffortLevel) => void;
  onSelectModel: (model: AIModel) => void;
  onSelectThread: (threadId: string) => void;
  onNewThread: () => void;
  onDeleteThread: (threadId: string) => void;
  onClearThreads: () => void;
  onUpdateThreadMessages: (
    threadId: string | null,
    updater: (prev: ChatMessage[]) => ChatMessage[],
    titleHint?: string,
    modelId?: string
  ) => string;
}

const STARTER_PROMPTS = [
  {
    title: 'Identify active model',
    prompt: 'What model are you and what are you best at?',
  },
  {
    title: 'System architecture',
    prompt: 'Compare event-driven microservices vs. a modular monolith for a high-throughput fintech platform.',
  },
  {
    title: 'Executive writing',
    prompt: 'Draft a crisp, persuasive product launch memo announcing a next-generation AI workspace.',
  },
  {
    title: 'Deep reasoning',
    prompt: 'Explain how transformer attention scales with context length and why KV caching matters.',
  },
];

const QUICK_PROVIDERS: { id: ProviderId; label: string; defaultModelId: string }[] = [
  { id: 'openai', label: 'ChatGPT', defaultModelId: 'chatgpt-6-astra' },
  { id: 'anthropic', label: 'Claude', defaultModelId: 'claude-opus-5.5' },
  { id: 'google', label: 'Gemini', defaultModelId: 'gemini-4-carbon' },
  { id: 'xai', label: 'Grok', defaultModelId: 'grok-4.7' },
  { id: 'deepseek', label: 'DeepSeek', defaultModelId: 'deepseek-v4-pro' },
];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  threads,
  activeThreadId,
  selectedModelId,
  effort,
  onChangeEffort,
  onSelectModel,
  onSelectThread,
  onNewThread,
  onDeleteThread,
  onClearThreads,
  onUpdateThreadMessages,
}) => {
  const [input, setInput] = useState('');
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isStreamingReply, setIsStreamingReply] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedSourcesIds, setExpandedSourcesIds] = useState<Record<string, boolean>>({});
  const [isModelModalOpen, setIsModelModalOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const listEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeThread = threads.find((t) => t.id === activeThreadId) || null;
  const messages = activeThread?.messages || [];
  const isModelLocked = messages.length > 0;
  const activeModel = getModelById(
    isModelLocked && activeThread ? activeThread.modelId : selectedModelId
  );
  const activeTheme = PROVIDER_THEMES[activeModel.provider];

  useEffect(() => {
    if (isModelLocked && isModelModalOpen) {
      setIsModelModalOpen(false);
    }
  }, [isModelLocked, isModelModalOpen]);

  useEffect(() => {
    if (!isSidebarOpen || threads.length === 0) {
      setConfirmClearAll(false);
    }
  }, [isSidebarOpen, threads.length]);

  const openModelSelector = () => {
    if (!isModelLocked) {
      setIsModelModalOpen(true);
    }
  };

  const lastMessageTextLen = messages[messages.length - 1]?.text.length || 0;

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: isStreamingReply ? 'auto' : 'smooth' });
  }, [messages.length, lastMessageTextLen, isSending, isStreamingReply]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 150)}px`;
    }
  }, [input]);

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachedImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const sendMessage = async (overrideText?: string, overrideHistory?: ChatMessage[]) => {
    const textToSend = (overrideText ?? input).trim();
    if ((!textToSend && !attachedImage) || isSending) return;

    const currentImage = overrideText ? undefined : attachedImage || undefined;
    const baseHistory = overrideHistory ?? messages;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: textToSend || 'Analyze this attached image.',
      timestamp: Date.now(),
      imageDataUrl: currentImage,
    };

    const nextHistory = overrideHistory ? overrideHistory : [...baseHistory, userMsg];
    const targetThreadId = onUpdateThreadMessages(
      activeThreadId,
      () => nextHistory,
      userMsg.text.slice(0, 44),
      activeModel.id
    );

    if (!overrideText) {
      setInput('');
      setAttachedImage(null);
    }
    setIsSending(true);
    setIsStreamingReply(false);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: true,
          modelId: activeModel.id,
          modelName: activeModel.name,
          provider: activeModel.provider,
          personaHint: activeModel.personaHint,
          effort,
          messages: nextHistory.map((m) => ({
            role: m.role,
            text: m.text,
            imageDataUrl: m.imageDataUrl,
          })),
        }),
      });

      const contentType = res.headers.get('content-type') || '';

      if (res.ok && contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const assistantMsgId = `a_${Date.now()}`;
        let streamedText = '';
        let insertedAssistant = false;
        let receivedDone = false;

        const applyDelta = (delta: string) => {
          streamedText += delta;
          if (!insertedAssistant) {
            insertedAssistant = true;
            setIsStreamingReply(true);
            const initialMsg: ChatMessage = {
              id: assistantMsgId,
              role: 'assistant',
              text: streamedText,
              timestamp: Date.now(),
              modelId: activeModel.id,
              modelName: activeModel.name,
              provider: activeModel.provider,
            };
            onUpdateThreadMessages(
              targetThreadId,
              (prev) => [...prev, initialMsg],
              undefined,
              activeModel.id
            );
          } else {
            onUpdateThreadMessages(
              targetThreadId,
              (prev) =>
                prev.map((m) => (m.id === assistantMsgId ? { ...m, text: streamedText } : m)),
              undefined,
              activeModel.id
            );
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split('\n\n');
          buffer = events.pop() || '';

          for (const rawEvent of events) {
            const line = rawEvent
              .split('\n')
              .find((l) => l.startsWith('data: '));
            if (!line) continue;
            let payload: any = null;
            try {
              payload = JSON.parse(line.slice(6));
            } catch {
              continue;
            }
            if (payload?.type === 'delta' && typeof payload.text === 'string') {
              applyDelta(payload.text);
            } else if (payload?.type === 'done') {
              receivedDone = true;
              const finalSources =
                Array.isArray(payload.sources) && payload.sources.length > 0
                  ? payload.sources
                  : undefined;
              const finalQueries =
                Array.isArray(payload.searchQueries) && payload.searchQueries.length > 0
                  ? payload.searchQueries
                  : undefined;
              if (insertedAssistant) {
                onUpdateThreadMessages(
                  targetThreadId,
                  (prev) =>
                    prev.map((m) =>
                      m.id === assistantMsgId
                        ? {
                            ...m,
                            text: streamedText.trim(),
                            sources: finalSources,
                            searchQueries: finalQueries,
                          }
                        : m
                    ),
                  undefined,
                  activeModel.id
                );
              }
            } else if (payload?.type === 'error') {
              throw new Error(payload.error || 'Connection interrupted. Please try again.');
            }
          }
        }

        if (!insertedAssistant && !receivedDone) {
          throw new Error('Connection interrupted. Please try again.');
        }
        return;
      }

      let json: any = null;
      try {
        json = await res.json();
      } catch {
        throw new Error('Server returned an unexpected response. Please try again.');
      }
      if (!res.ok || !json?.success || !json?.reply) {
        throw new Error(json?.error || 'Connection interrupted. Please try again.');
      }

      const assistantMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: json.reply,
        timestamp: Date.now(),
        modelId: activeModel.id,
        modelName: activeModel.name,
        provider: activeModel.provider,
        sources: Array.isArray(json.sources) && json.sources.length > 0 ? json.sources : undefined,
        searchQueries:
          Array.isArray(json.searchQueries) && json.searchQueries.length > 0
            ? json.searchQueries
            : undefined,
      };

      onUpdateThreadMessages(
        targetThreadId,
        (prev) => [...prev, assistantMsg],
        undefined,
        activeModel.id
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to reach the model right now. Please retry.');
    } finally {
      setIsSending(false);
      setIsStreamingReply(false);
    }
  };

  const handleRegenerate = () => {
    if (isSending || messages.length === 0) return;
    const lastUserIndex = [...messages].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIndex === -1) return;
    const actualIdx = messages.length - 1 - lastUserIndex;
    const truncated = messages.slice(0, actualIdx + 1);
    const lastUserText = truncated[truncated.length - 1].text;
    sendMessage(lastUserText, truncated);
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="relative z-10 flex h-screen w-full overflow-hidden">
      {/* Hidden image input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleImagePick}
        className="hidden"
      />

      {/* Mobile Sidebar Backdrop */}
      <AnimatePresence>
        {isSidebarOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsSidebarOpen(false)}
            className="fixed inset-0 z-30 bg-slate-900/20 backdrop-blur-sm lg:hidden"
          />
        )}
      </AnimatePresence>

      {/* Left Glass Workspace Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-[272px] p-3 transition-transform duration-300 ease-out lg:translate-x-0 ${
          isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-full rounded-3xl glass-panel-elevated flex flex-col overflow-hidden">
          {/* Sidebar Top Brand */}
          <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2 border-b border-white/55">
            <span className="text-base font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0">
              Astra Studio
            </span>
            <button
              type="button"
              onClick={() => setIsSidebarOpen(false)}
              aria-label="Close sidebar"
              className="lg:hidden w-8 h-8 rounded-xl glass-button flex items-center justify-center text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* New Chat Button */}
          <div className="p-3">
            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => {
                onNewThread();
                setIsSidebarOpen(false);
              }}
              className="w-full min-h-[42px] px-4 py-2 rounded-2xl glass-button text-sm font-semibold text-slate-900 flex items-center justify-between cursor-pointer whitespace-nowrap"
            >
              <span>New conversation</span>
              <Plus className="w-4 h-4 text-slate-700" />
            </motion.button>
          </div>

          {/* Conversation History */}
          <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1">
            {threads.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-slate-500 leading-relaxed">
                Your recent conversations across Claude, ChatGPT, Gemini, Grok, and DeepSeek will appear here.
              </div>
            ) : (
              <>
                <div className="px-2 pt-0.5 pb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    History
                  </span>
                  {confirmClearAll ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onClearThreads();
                          setConfirmClearAll(false);
                        }}
                        className="text-[11px] font-semibold text-red-700 hover:text-red-800 px-2 py-0.5 rounded-lg bg-red-100/80 cursor-pointer"
                      >
                        Delete all
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(false)}
                        className="text-[11px] font-medium text-slate-600 hover:text-slate-900 px-1.5 py-0.5 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      className="text-[11px] font-medium text-slate-500 hover:text-red-700 transition-colors cursor-pointer"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                {threads.map((thread) => {
                  const isActive = thread.id === activeThreadId;
                  const tModel = getModelById(thread.modelId);
                  return (
                    <div
                      key={thread.id}
                      className={`group relative rounded-2xl transition-colors ${
                        isActive ? 'bg-white/65 border border-white/90 shadow-sm' : 'hover:bg-white/35'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(thread.id);
                          setIsSidebarOpen(false);
                        }}
                        className="w-full px-3 py-2.5 pr-11 text-left flex items-center gap-2.5 cursor-pointer"
                      >
                        <ProviderLogo
                          provider={tModel.provider}
                          className="w-4 h-4 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {thread.title}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {tModel.name}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        aria-label={`Delete conversation: ${thread.title}`}
                        title="Delete conversation"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteThread(thread.id);
                        }}
                        className="opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-xl hover:bg-white/85 active:bg-red-50 flex items-center justify-center text-slate-500 hover:text-red-700 active:text-red-700 transition-all cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </>
            )}
          </div>

          {/* Active Model Card Footer */}
          <div className="p-3 border-t border-white/55">
            <button
              type="button"
              disabled={isModelLocked}
              onClick={openModelSelector}
              title={
                isModelLocked
                  ? 'Model is locked for this conversation. Start a new conversation to switch AIs.'
                  : 'Choose an AI model'
              }
              className={`w-full p-2.5 rounded-2xl flex items-center gap-3 text-left transition-colors ${
                isModelLocked
                  ? 'glass-panel opacity-85 cursor-not-allowed'
                  : 'glass-button cursor-pointer'
              }`}
            >
              <div className="w-9 h-9 rounded-xl glass-orb flex items-center justify-center shrink-0">
                <ProviderLogo provider={activeModel.provider} className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-950 truncate">
                  {activeModel.name}
                </div>
                <div className="text-[11px] text-slate-600 truncate">
                  {isModelLocked ? 'Locked to this chat' : `${AI_MODELS.length} models available`}
                </div>
              </div>
              {isModelLocked ? (
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
              )}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top Bar Contract: Model Picker + Quick Provider Family Tabs + Primary Action */}
        <header className="px-4 sm:px-6 pt-3 pb-2 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              aria-label="Open sidebar"
              className="lg:hidden w-10 h-10 rounded-xl glass-button flex items-center justify-center text-slate-800 cursor-pointer shrink-0"
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            <motion.button
              type="button"
              disabled={isModelLocked}
              whileHover={isModelLocked ? undefined : { y: -1 }}
              whileTap={isModelLocked ? undefined : { scale: 0.98 }}
              onClick={openModelSelector}
              title={
                isModelLocked
                  ? 'Locked to this conversation. Start a new conversation to switch AIs.'
                  : 'Switch AI model'
              }
              className={`min-h-[42px] px-3.5 py-2 rounded-2xl glass-panel flex items-center gap-2.5 transition-colors whitespace-nowrap shrink-0 ${
                isModelLocked ? 'cursor-default' : 'cursor-pointer hover:bg-white/55'
              }`}
            >
              <AnimatePresence mode="wait">
                <motion.span
                  key={activeModel.id}
                  initial={{ opacity: 0, scale: 0.8, rotate: -10 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, scale: 0.8, rotate: 10 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="inline-flex items-center justify-center"
                >
                  <ProviderLogo provider={activeModel.provider} className="w-4 h-4" />
                </motion.span>
              </AnimatePresence>
              <span className="text-sm font-bold text-slate-950">{activeModel.name}</span>
              {isModelLocked ? (
                <Lock className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              )}
            </motion.button>
          </div>

          {/* Quick Family Switcher (Desktop) */}
          <nav
            aria-label="AI model families"
            className="hidden md:flex items-center gap-1 p-1 rounded-2xl glass-panel"
          >
            {QUICK_PROVIDERS.map((fam) => {
              const isActive = activeModel.provider === fam.id;
              return (
                <button
                  key={fam.id}
                  type="button"
                  disabled={isModelLocked}
                  onClick={() => !isModelLocked && onSelectModel(getModelById(fam.defaultModelId))}
                  title={
                    isModelLocked && !isActive
                      ? 'Start a new conversation to switch AI providers'
                      : undefined
                  }
                  className={`relative px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-slate-950 cursor-default'
                      : isModelLocked
                      ? 'text-slate-400 opacity-45 cursor-not-allowed'
                      : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="top-family-pill"
                      transition={{ type: 'spring', stiffness: 430, damping: 32 }}
                      className="absolute inset-0 rounded-xl bg-white/75 border border-white/90 shadow-sm"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-1.5">
                    <ProviderLogo provider={fam.id} className="w-3.5 h-3.5" />
                    <span>{fam.label}</span>
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Right Action */}
          <div className="flex items-center gap-2 shrink-0">
            {isModelLocked ? (
              <button
                type="button"
                onClick={onNewThread}
                className="min-h-[40px] px-4 py-2 rounded-2xl glass-button text-xs font-semibold text-slate-900 cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-slate-700" />
                <span>New chat</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={openModelSelector}
                className="min-h-[40px] px-4 py-2 rounded-2xl glass-button text-xs font-semibold text-slate-900 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
              >
                All {AI_MODELS.length} Models
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Conversation Canvas */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
          <div className="max-w-3xl mx-auto h-full flex flex-col">
            {messages.length === 0 ? (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                className="flex-1 flex flex-col items-center justify-center text-center py-6 space-y-7"
              >
                {/* Animated Model Emblem Transformation */}
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeModel.id}
                    initial={{ opacity: 0, scale: 0.88, filter: 'blur(6px)' }}
                    animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, scale: 0.9, filter: 'blur(6px)' }}
                    transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                    className="flex flex-col items-center space-y-4"
                  >
                    <div className="w-20 h-20 rounded-3xl glass-orb flex items-center justify-center">
                      <ProviderLogo provider={activeModel.provider} className="w-9 h-9" />
                    </div>

                    <div className="space-y-2 max-w-lg">
                      <p className="text-xs font-semibold tracking-wide text-slate-500">
                        The next generation of AI
                      </p>
                      <h1
                        className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-950"
                        style={{ textWrap: 'balance' }}
                      >
                        {activeModel.name}
                      </h1>
                      <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                        {activeModel.summary}
                      </p>
                    </div>

                    <div className="flex items-center justify-center gap-2 text-xs font-medium text-slate-500 tabular-nums">
                      <span>{activeModel.providerLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeModel.tier}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeModel.contextWindow} context</span>
                    </div>
                  </motion.div>
                </AnimatePresence>

                {/* Quick Flagship Model Switcher Row */}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {[
                    'chatgpt-6-astra',
                    'claude-opus-5.5',
                    'gemini-4-carbon',
                    'grok-4.7',
                    'deepseek-v4-pro',
                  ].map((id) => {
                    const m = getModelById(id);
                    const isCurrent = m.id === activeModel.id;
                    return (
                      <motion.button
                        key={m.id}
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => onSelectModel(m)}
                        className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-all whitespace-nowrap ${
                          isCurrent
                            ? 'bg-white/80 border border-white text-slate-950 shadow-sm'
                            : 'glass-button text-slate-700'
                        }`}
                      >
                        <ProviderLogo provider={m.provider} className="w-3.5 h-3.5" />
                        <span>{m.name}</span>
                      </motion.button>
                    );
                  })}
                </div>

                {/* Starter Prompts */}
                <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {STARTER_PROMPTS.map((item, idx) => (
                    <motion.button
                      key={item.title}
                      type="button"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        delay: 0.05 * idx,
                        duration: 0.3,
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.985 }}
                      onClick={() => sendMessage(item.prompt)}
                      className="p-4 rounded-2xl glass-panel hover:bg-white/55 text-left transition-colors cursor-pointer space-y-1"
                    >
                      <div className="text-xs font-bold text-slate-900">{item.title}</div>
                      <div className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                        {item.prompt}
                      </div>
                    </motion.button>
                  ))}
                </div>
              </motion.div>
            ) : (
              <div className="space-y-5 pb-4">
                <AnimatePresence initial={false}>
                  {messages.map((msg, index) => {
                    const isUser = msg.role === 'user';
                    const msgModel = msg.modelId ? getModelById(msg.modelId) : activeModel;
                    const isLastAssistant = !isUser && index === messages.length - 1;

                    return (
                      <motion.div
                        key={msg.id}
                        initial={{ opacity: 0, y: 12, scale: 0.985 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                        className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[90%] sm:max-w-[82%] rounded-3xl px-5 py-4 space-y-2.5 ${
                            isUser ? 'glass-chat-user' : 'glass-chat-assistant'
                          }`}
                        >
                          {/* Message Header */}
                          <div className="flex items-center justify-between gap-4">
                            <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                              {!isUser && (
                                <ProviderLogo
                                  provider={msg.provider || msgModel.provider}
                                  className="w-4 h-4 shrink-0"
                                />
                              )}
                              <span>{isUser ? 'You' : msg.modelName || msgModel.name}</span>
                              <span className="text-[11px] font-normal text-slate-500 tabular-nums">
                                {formatTime(msg.timestamp)}
                              </span>
                            </div>

                            {!isUser && (
                              <div className="flex items-center gap-2">
                                {isLastAssistant && !isSending && (
                                  <button
                                    type="button"
                                    onClick={handleRegenerate}
                                    title="Regenerate response"
                                    className="text-xs font-medium text-slate-500 hover:text-slate-900 flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">Retry</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleCopy(msg.id, msg.text)}
                                  className="text-xs font-medium text-slate-500 hover:text-slate-900 flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  {copiedId === msg.id ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                                      <span className="text-emerald-700">Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Optional Attached Image */}
                          {msg.imageDataUrl && (
                            <img
                              src={msg.imageDataUrl}
                              alt="Uploaded attachment"
                              className="max-h-56 rounded-2xl border border-white/80 object-contain bg-white/40"
                            />
                          )}

                          {/* Body */}
                          {isUser ? (
                            <p className="text-[15px] text-slate-900 leading-relaxed whitespace-pre-wrap break-words">
                              {msg.text}
                            </p>
                          ) : (
                            <>
                              <MessageRenderer content={msg.text} />

                              {msg.sources && msg.sources.length > 0 && (() => {
                                const isSourcesOpen = Boolean(expandedSourcesIds[msg.id]);
                                return (
                                  <div className="pt-2.5 mt-2.5 border-t border-slate-900/8">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedSourcesIds((prev) => ({
                                          ...prev,
                                          [msg.id]: !prev[msg.id],
                                        }))
                                      }
                                      aria-expanded={isSourcesOpen}
                                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/55 hover:bg-white/85 border border-white/85 text-xs font-semibold text-slate-700 hover:text-slate-950 transition-colors cursor-pointer"
                                    >
                                      <Globe className="w-3.5 h-3.5 text-slate-500" />
                                      <span>
                                        {isSourcesOpen
                                          ? 'Hide sources'
                                          : `Web sources (${msg.sources.length})`}
                                      </span>
                                      <ChevronDown
                                        className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-200 ${
                                          isSourcesOpen ? 'rotate-180' : ''
                                        }`}
                                      />
                                    </button>

                                    <AnimatePresence initial={false}>
                                      {isSourcesOpen && (
                                        <motion.div
                                          initial={{ opacity: 0, height: 0 }}
                                          animate={{ opacity: 1, height: 'auto' }}
                                          exit={{ opacity: 0, height: 0 }}
                                          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                                          className="overflow-hidden"
                                        >
                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2.5">
                                            {msg.sources.map((src, sIdx) => {
                                              let host = '';
                                              try {
                                                host = new URL(src.uri).hostname.replace(/^www\./, '');
                                                if (host === 'news.google.com') {
                                                  const parts = src.title.split(' - ');
                                                  host =
                                                    parts.length > 1
                                                      ? parts[parts.length - 1].trim()
                                                      : 'News report';
                                                }
                                              } catch {
                                                host = 'source';
                                              }
                                              return (
                                                <a
                                                  key={`${src.uri}_${sIdx}`}
                                                  href={src.uri}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/55 hover:bg-white/85 border border-white/80 text-xs transition-colors"
                                                >
                                                  <div className="min-w-0 flex-1">
                                                    <div className="font-medium text-slate-900 truncate">
                                                      {src.title}
                                                    </div>
                                                    <div className="text-[11px] text-slate-500 truncate">
                                                      {host}
                                                    </div>
                                                  </div>
                                                  <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 shrink-0 transition-colors" />
                                                </a>
                                              );
                                            })}
                                          </div>
                                        </motion.div>
                                      )}
                                    </AnimatePresence>
                                  </div>
                                );
                              })()}
                            </>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>

                {/* Animated Thinking Indicator (hidden once tokens begin streaming) */}
                <AnimatePresence>
                  {isSending && !isStreamingReply && (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.22 }}
                      className="flex justify-start"
                    >
                      <div className="rounded-3xl px-5 py-3.5 glass-chat-assistant flex items-center gap-3">
                        <motion.div
                          animate={{ rotate: 360 }}
                          transition={{ duration: 3, repeat: Infinity, ease: 'linear' }}
                          className="inline-flex"
                        >
                          <ProviderLogo provider={activeModel.provider} className="w-4 h-4" />
                        </motion.div>
                        <span className="text-sm font-medium text-slate-700">
                          {activeModel.name} is thinking...
                        </span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div ref={listEndRef} />
              </div>
            )}
          </div>
        </main>

        {/* Error Alert */}
        <AnimatePresence>
          {errorMsg && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="max-w-3xl w-full mx-auto px-4 sm:px-6 pb-2"
            >
              <div className="px-4 py-2.5 rounded-2xl bg-red-50/85 backdrop-blur-xl border border-red-200 text-xs font-medium text-red-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorMsg(null)}
                  className="text-red-700 hover:text-red-950 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Composer Dock */}
        <footer className="px-4 sm:px-6 pb-4 pt-1 shrink-0">
          <div className="max-w-3xl mx-auto">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="rounded-3xl glass-panel-elevated p-2.5 sm:p-3 space-y-2"
            >
              {/* Attached image preview */}
              <AnimatePresence>
                {attachedImage && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.94 }}
                    className="relative inline-block ml-1"
                  >
                    <img
                      src={attachedImage}
                      alt="Attachment preview"
                      className="h-16 w-16 rounded-2xl object-cover border border-white/90 shadow-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setAttachedImage(null)}
                      aria-label="Remove image"
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex items-end gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach image"
                  title="Attach image"
                  className="min-h-[46px] w-[46px] rounded-2xl glass-button flex items-center justify-center text-slate-700 cursor-pointer shrink-0"
                >
                  <ImagePlus className="w-4 h-4" />
                </button>

                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  rows={1}
                  placeholder={`Message ${activeModel.name}...`}
                  className="flex-1 min-h-[46px] max-h-[150px] resize-none bg-transparent px-2 py-2.5 text-sm sm:text-[15px] text-slate-900 placeholder:text-slate-500 focus:outline-none"
                />

                <SendButton
                  disabled={(!input.trim() && !attachedImage) || isSending}
                  isSending={isSending}
                  hasText={Boolean(input.trim() || attachedImage)}
                  provider={activeModel.provider}
                />
              </div>

              {/* Subtle Composer Meta Strip */}
              <div className="px-2 pt-0.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <div className="flex items-center gap-2 min-w-0">
                  {isModelLocked ? (
                    <div className="flex items-center gap-1.5 font-medium text-slate-600 min-w-0">
                      <ProviderLogo provider={activeModel.provider} className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{activeModel.name}</span>
                      <span aria-hidden="true" className="hidden sm:inline">·</span>
                      <Lock className="w-3 h-3 text-slate-500 shrink-0 hidden sm:inline" />
                      <span className="hidden sm:inline whitespace-nowrap">Locked to this chat</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={openModelSelector}
                      className="flex items-center gap-1.5 font-medium hover:text-slate-900 transition-colors cursor-pointer min-w-0"
                    >
                      <ProviderLogo provider={activeModel.provider} className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{activeModel.name}</span>
                      <span style={{ color: activeTheme.accentHex }} className="font-semibold shrink-0">
                        · Change
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="hidden md:inline tabular-nums">
                    Enter to send · Shift + Enter for new line
                  </span>
                  <EffortSelector
                    value={effort}
                    onChange={onChangeEffort}
                    provider={activeModel.provider}
                    modelName={activeModel.name}
                    disabled={isSending}
                  />
                </div>
              </div>
            </form>
          </div>
        </footer>
      </div>

      {/* Full Multi-Provider Model Selector Modal */}
      <ModelSelectorModal
        isOpen={!isModelLocked && isModelModalOpen}
        selectedModelId={activeModel.id}
        onSelectModel={(model) => {
          if (!isModelLocked) {
            onSelectModel(model);
          }
        }}
        onClose={() => setIsModelModalOpen(false)}
      />
    </div>
  );
};
