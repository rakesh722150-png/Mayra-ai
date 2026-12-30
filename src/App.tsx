import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Mic,
  Loader2,
  Volume2,
  Sparkles,
  Power,
  MessageSquareText,
  X,
  Heart,
  Monitor,
  Video,
  Settings,
  AlertTriangle,
  EyeOff,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ImagePayload,
  Message,
  ModelInfo,
  PROVIDER_LABEL,
  ProviderError,
  ProviderId,
  ProviderKeys,
  SelectedModel,
} from './types';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SettingsModal } from './components/SettingsModal';
import { ModelSelector } from './components/ModelSelector';
import {
  deleteApiKey as deleteStoredApiKey,
  loadApiKeys,
  loadSelectedModel,
  loadVoiceLang,
  saveApiKey as saveStoredApiKey,
  saveSelectedModel,
  saveVoiceLang,
} from './services/storage';
import {
  getServerLLMStatus,
  listProviderModels,
  sendMessage,
} from './services/llm';
import {
  SpeechRecognitionLike,
  getSpeechRecognitionCtor,
  speakText,
} from './services/voice';

function pcmToBase64(pcmData: Float32Array): string {
  const buffer = new ArrayBuffer(pcmData.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < pcmData.length; i++) {
    const s = Math.max(-1, Math.min(1, pcmData[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

interface AppErrorBanner {
  message: string;
  openSettings?: boolean;
}

export default function App() {
  const [appState, setAppState] = useState<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [isActive, setIsActive] = useState(false);
  const [messages, setMessages] = useState<Message[]>(() => {
    try {
      const saved = localStorage.getItem('mayra_history');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore invalid saved history
    }
    return [];
  });
  const [showTranscript, setShowTranscript] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [videoSource, setVideoSource] = useState<'camera' | 'screen'>('camera');
  const [errorBanner, setErrorBanner] = useState<AppErrorBanner | null>(null);

  // Provider keys, live models, selected model, voice language
  const [apiKeys, setApiKeys] = useState<ProviderKeys>(() => loadApiKeys());
  const [modelsByProvider, setModelsByProvider] = useState<Partial<Record<ProviderId, ModelInfo[]>>>({});
  const [loadingProviders, setLoadingProviders] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(() => loadSelectedModel());
  const [voiceLang, setVoiceLang] = useState<string>(() => loadVoiceLang());
  const [serverGeminiConfigured, setServerGeminiConfigured] = useState(false);

  // Refs for session lifecycle
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const wakeLockRef = useRef<any>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoIntervalRef = useRef<any>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<Message[]>(messages);

  const intendedActiveRef = useRef(false);
  const reconnectTimeoutRef = useRef<any>(null);
  const fatalErrorRef = useRef(false);

  // Non-Live STT/TTS refs
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const cancelSpeechRef = useRef<(() => void) | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const isHandlingTurnRef = useRef(false);

  useEffect(() => {
    messagesRef.current = messages;
    try {
      localStorage.setItem('mayra_history', JSON.stringify(messages));
    } catch {
      // ignore storage quota errors
    }
  }, [messages]);

  // Resolve active model info
  const selectedModelInfo: ModelInfo | null = useMemo(() => {
    if (!selectedModel) return null;
    const list = modelsByProvider[selectedModel.provider];
    if (!list) return null;
    return list.find((m) => m.id === selectedModel.model) || null;
  }, [selectedModel, modelsByProvider]);

  const useGeminiLive = useMemo(() => {
    if (selectedModelInfo) {
      return selectedModelInfo.provider === 'gemini' && selectedModelInfo.supportsLive;
    }
    // No personal model loaded yet -> fall back to server-configured Gemini Live if available
    if (Object.keys(apiKeys).length === 0 && serverGeminiConfigured) {
      return true;
    }
    return false;
  }, [selectedModelInfo, apiKeys, serverGeminiConfigured]);

  const canSeeImages = useMemo(() => {
    if (selectedModelInfo) return selectedModelInfo.supportsVision;
    if (Object.keys(apiKeys).length === 0 && serverGeminiConfigured) return true;
    return false;
  }, [selectedModelInfo, apiKeys, serverGeminiConfigured]);

  // Keep latest capability refs accessible inside callbacks
  const canSeeImagesRef = useRef(canSeeImages);
  const selectedModelInfoRef = useRef(selectedModelInfo);
  const voiceLangRef = useRef(voiceLang);
  useEffect(() => {
    canSeeImagesRef.current = canSeeImages;
    selectedModelInfoRef.current = selectedModelInfo;
    voiceLangRef.current = voiceLang;
  }, [canSeeImages, selectedModelInfo, voiceLang]);

  // Fetch non-secret server Gemini status + live models for any saved keys on startup
  useEffect(() => {
    let cancelled = false;
    getServerLLMStatus().then((s) => {
      if (!cancelled) setServerGeminiConfigured(s.serverGeminiConfigured);
    });

    const savedKeys = loadApiKeys();
    const providerIds = Object.keys(savedKeys) as ProviderId[];
    if (providerIds.length > 0) {
      const loadingInit: Partial<Record<ProviderId, boolean>> = {};
      providerIds.forEach((p) => {
        loadingInit[p] = true;
      });
      setLoadingProviders(loadingInit);

      Promise.all(
        providerIds.map(async (provider) => {
          const key = savedKeys[provider];
          if (!key) return null;
          try {
            const models = await listProviderModels(provider, key);
            return { provider, models };
          } catch {
            return { provider, models: [] };
          }
        })
      ).then((results) => {
        if (cancelled) return;
        const nextMap: Partial<Record<ProviderId, ModelInfo[]>> = {};
        const nextLoading: Partial<Record<ProviderId, boolean>> = {};
        for (const entry of results) {
          if (entry) {
            nextLoading[entry.provider] = false;
            if (entry.models.length > 0) {
              nextMap[entry.provider] = entry.models;
            }
          }
        }
        setModelsByProvider((prev) => ({ ...prev, ...nextMap }));
        setLoadingProviders((prev) => ({ ...prev, ...nextLoading }));
      });
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Ensure selectedModel stays valid when modelsByProvider updates
  useEffect(() => {
    const availableProviders = Object.keys(modelsByProvider) as ProviderId[];
    const allModels = availableProviders.flatMap((p) => modelsByProvider[p] || []);
    if (allModels.length === 0) return;

    if (
      selectedModel &&
      (modelsByProvider[selectedModel.provider] || []).some((m) => m.id === selectedModel.model)
    ) {
      return;
    }

    const preferredLive = allModels.find((m) => m.provider === 'gemini' && m.supportsLive);
    const chosen = preferredLive || allModels[0];
    const nextSel: SelectedModel = { provider: chosen.provider, model: chosen.id };
    setSelectedModel(nextSel);
    saveSelectedModel(nextSel);
  }, [modelsByProvider, selectedModel]);

  const requestWakeLock = async () => {
    try {
      if ('wakeLock' in navigator) {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
      }
    } catch {
      // ignore unsupported wake lock
    }
  };

  const releaseWakeLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && intendedActiveRef.current) {
        requestWakeLock();
        if (inputAudioCtxRef.current?.state === 'suspended') {
          inputAudioCtxRef.current.resume();
        }
        if (outputAudioCtxRef.current?.state === 'suspended') {
          outputAudioCtxRef.current.resume();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  useEffect(() => {
    if (showTranscript) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, showTranscript]);

  const playAudioChunk = (base64: string) => {
    if (!outputAudioCtxRef.current) return;
    const audioCtx = outputAudioCtxRef.current;

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const buffer = bytes.buffer;

    const numSamples = buffer.byteLength / 2;
    const audioBuffer = audioCtx.createBuffer(1, numSamples, 24000);
    const channelData = audioBuffer.getChannelData(0);
    const dataView = new DataView(buffer);

    for (let i = 0; i < numSamples; i++) {
      channelData[i] = dataView.getInt16(i * 2, true) / 0x8000;
    }

    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(audioCtx.destination);

    const currentTime = audioCtx.currentTime;
    if (nextStartTimeRef.current < currentTime) {
      nextStartTimeRef.current = currentTime;
    }

    source.start(nextStartTimeRef.current);
    nextStartTimeRef.current += audioBuffer.duration;
  };

  const captureVideoFrame = (): ImagePayload | null => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return null;
    }
    const maxDim = 640;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    const base64 = dataUrl.split(',')[1];
    return base64 ? { data: base64, mimeType: 'image/jpeg' } : null;
  };

  const acquireMediaStream = async (needAudioTrack: boolean, needVideo: boolean): Promise<MediaStream | null> => {
    try {
      if (needVideo && videoSource === 'screen') {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const tracks = [...displayStream.getVideoTracks()];
        if (needAudioTrack) {
          try {
            const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            tracks.push(...audioStream.getAudioTracks());
          } catch {
            // microphone optional during screen share
          }
        }
        return new MediaStream(tracks);
      }
      if (needVideo) {
        return await navigator.mediaDevices.getUserMedia({
          audio: needAudioTrack,
          video: { facingMode: 'user' },
        });
      }
      if (needAudioTrack) {
        return await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      return null;
    } catch {
      if (needAudioTrack) {
        try {
          return await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
          setErrorBanner({
            message: 'Microphone permission is required to chat with Mayra. Please allow it in your browser settings.',
          });
          return null;
        }
      }
      return null;
    }
  };

  const cleanupResources = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (cancelSpeechRef.current) {
      cancelSpeechRef.current();
      cancelSpeechRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    isHandlingTurnRef.current = false;

    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    if (videoIntervalRef.current) {
      clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = null;
    }
  }, []);

  const stopSession = useCallback(() => {
    intendedActiveRef.current = false;
    fatalErrorRef.current = false;
    releaseWakeLock();
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
    cleanupResources();
    setIsActive(false);
    setAppState('idle');
  }, [cleanupResources]);

  // --- Mode A: Gemini Live WebSocket session ---
  const startGeminiLiveSession = async () => {
    fatalErrorRef.current = false;
    setErrorBanner(null);
    setIsActive(true);
    setAppState('listening');

    const stream = await acquireMediaStream(true, canSeeImages);
    if (!stream) {
      stopSession();
      return;
    }
    mediaStreamRef.current = stream;
    if (videoRef.current && canSeeImages) {
      videoRef.current.srcObject = stream;
    }

    try {
      const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProtocol}//${location.host}/live`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        const initPayload: Record<string, unknown> = {
          type: 'init',
          history: messagesRef.current.slice(-20),
        };
        if (selectedModelInfo?.provider === 'gemini') {
          initPayload.model = selectedModelInfo.id;
        }
        const geminiKey = apiKeys.gemini;
        if (geminiKey) {
          initPayload.apiKey = geminiKey;
        }
        ws.send(JSON.stringify(initPayload));
      };

      const inputAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const outputAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      inputAudioCtxRef.current = inputAudioCtx;
      outputAudioCtxRef.current = outputAudioCtx;
      nextStartTimeRef.current = 0;

      // Only send camera/screen frames when the selected model accepts images
      if (canSeeImages) {
        videoIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN && canSeeImagesRef.current) {
            const frame = captureVideoFrame();
            if (frame) {
              ws.send(JSON.stringify({ video: frame.data }));
            }
          }
        }, 1000);
      }

      const source = inputAudioCtx.createMediaStreamSource(stream);
      const processor = inputAudioCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(processor);
      processor.connect(inputAudioCtx.destination);

      processor.onaudioprocess = (e) => {
        if (ws.readyState === WebSocket.OPEN) {
          const base64 = pcmToBase64(e.inputBuffer.getChannelData(0));
          ws.send(JSON.stringify({ audio: base64 }));
        }
      };

      ws.onmessage = (event) => {
        let msg: any;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === 'audio') {
          setAppState('speaking');
          playAudioChunk(msg.audio);
        }
        if (msg.type === 'interrupted') {
          nextStartTimeRef.current = 0;
          setAppState('listening');
        }
        if (msg.type === 'turnComplete') {
          setAppState('listening');
        }
        if (msg.type === 'open_website' && typeof msg.url === 'string') {
          if (/^https?:\/\//i.test(msg.url)) {
            window.open(msg.url, '_blank', 'noopener,noreferrer');
          }
        }
        if (msg.type === 'error' && msg.error) {
          const code = msg.error.code;
          const message = msg.error.message || 'Voice connection error.';
          const isFatal = code === 'invalid_key' || code === 'no_credit' || code === 'model_not_found';
          setErrorBanner({
            message,
            openSettings: code === 'invalid_key' || code === 'no_credit' || code === 'model_not_found',
          });
          if (isFatal) {
            fatalErrorRef.current = true;
            stopSession();
          }
        }
        if (msg.type === 'raw') {
          const { message } = msg;
          const userTranscript = message?.serverContent?.inputTranscription?.text;
          if (typeof userTranscript === 'string' && userTranscript.trim()) {
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.role === 'user') {
                const updated = [...prev];
                updated[updated.length - 1] = { ...last, text: last.text + userTranscript };
                return updated;
              }
              return [...prev, { id: Date.now().toString(), role: 'user', text: userTranscript }];
            });
          }

          const outputTranscript = message?.serverContent?.outputTranscription?.text;
          const modelParts = message?.serverContent?.modelTurn?.parts;
          const modelText =
            typeof outputTranscript === 'string' && outputTranscript.trim()
              ? outputTranscript
              : modelParts?.find((p: any) => typeof p?.text === 'string')?.text;

          if (typeof modelText === 'string' && modelText.trim()) {
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.role === 'model') {
                const updated = [...prev];
                updated[updated.length - 1] = { ...last, text: last.text + modelText };
                return updated;
              }
              return [...prev, { id: Date.now().toString(), role: 'model', text: modelText }];
            });
          }
        }
      };

      ws.onclose = () => {
        cleanupResources();
        if (intendedActiveRef.current && !fatalErrorRef.current) {
          setAppState('idle');
          reconnectTimeoutRef.current = setTimeout(() => {
            if (intendedActiveRef.current && !fatalErrorRef.current) {
              startGeminiLiveSession();
            }
          }, 2000);
        } else {
          setIsActive(false);
          setAppState('idle');
        }
      };

      ws.onerror = () => {
        setErrorBanner({
          message: 'Network error while connecting to Gemini Live. Retrying...',
        });
        ws.close();
      };
    } catch {
      cleanupResources();
      setErrorBanner({
        message: 'Network error while starting voice session. Check your connection.',
      });
      setIsActive(false);
      setAppState('idle');
    }
  };

  // --- Mode B: Continuous STT -> sendMessage(provider, model, history, image) -> TTS ---
  const startSTTTurnListener = useCallback(() => {
    if (!intendedActiveRef.current || fatalErrorRef.current) return;

    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      setErrorBanner({
        message: 'Speech recognition is not supported in this browser. Try Chrome or Edge, or select a Gemini Live model.',
      });
      stopSession();
      return;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }

    const recognition = new SpeechRecognitionCtor();
    recognition.lang = voiceLangRef.current || 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognitionRef.current = recognition;

    setAppState('listening');

    recognition.onresult = async (event: any) => {
      const result = event?.results?.[event.results.length - 1];
      const transcript = result?.[0]?.transcript?.trim();
      if (!transcript || isHandlingTurnRef.current) return;

      const activeModel = selectedModelInfoRef.current;
      if (!activeModel) {
        setErrorBanner({
          message: 'No model selected. Open Settings to add an API key and select a model.',
          openSettings: true,
        });
        stopSession();
        return;
      }

      isHandlingTurnRef.current = true;
      try {
        recognition.onend = null;
        recognition.stop();
      } catch {
        // ignore
      }

      const userMsg: Message = {
        id: `${Date.now()}-u`,
        role: 'user',
        text: transcript,
      };
      const nextHistory = [...messagesRef.current, userMsg];
      setMessages(nextHistory);
      setAppState('thinking');

      // Attach camera/screen frame ONLY if the selected model accepts images
      const imagePayload = canSeeImagesRef.current ? captureVideoFrame() : null;

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        const replyText = await sendMessage(
          activeModel.provider,
          activeModel.id,
          nextHistory,
          imagePayload,
          { signal: controller.signal }
        );

        if (!intendedActiveRef.current) {
          isHandlingTurnRef.current = false;
          return;
        }

        const modelMsg: Message = {
          id: `${Date.now()}-m`,
          role: 'model',
          text: replyText,
        };
        setMessages((prev) => [...prev, modelMsg]);
        setErrorBanner(null);

        cancelSpeechRef.current = speakText(replyText, voiceLangRef.current, {
          onStart: () => {
            if (intendedActiveRef.current) setAppState('speaking');
          },
          onEnd: () => {
            cancelSpeechRef.current = null;
            isHandlingTurnRef.current = false;
            if (intendedActiveRef.current && !fatalErrorRef.current) {
              startSTTTurnListener();
            }
          },
        });
      } catch (err) {
        isHandlingTurnRef.current = false;
        if (err instanceof DOMException && err.name === 'AbortError') return;

        if (err instanceof ProviderError) {
          const isFatal =
            err.code === 'invalid_key' ||
            err.code === 'no_credit' ||
            err.code === 'model_not_found';
          setErrorBanner({
            message: err.message,
            openSettings: isFatal,
          });
          if (isFatal) {
            fatalErrorRef.current = true;
            stopSession();
            return;
          }
        } else {
          setErrorBanner({
            message: 'Network error while reaching the AI provider. Check your connection and try again.',
          });
        }

        if (intendedActiveRef.current && !fatalErrorRef.current) {
          reconnectTimeoutRef.current = setTimeout(() => {
            if (intendedActiveRef.current && !fatalErrorRef.current) {
              startSTTTurnListener();
            }
          }, 1500);
        }
      }
    };

    recognition.onerror = (event: any) => {
      const errType = event?.error;
      if (errType === 'not-allowed' || errType === 'service-not-allowed') {
        setErrorBanner({
          message: 'Microphone permission denied. Please allow microphone access in your browser settings.',
        });
        fatalErrorRef.current = true;
        stopSession();
        return;
      }
      // 'no-speech' and 'aborted' are normal in continuous listening; restart cleanly in onend
    };

    recognition.onend = () => {
      if (intendedActiveRef.current && !fatalErrorRef.current && !isHandlingTurnRef.current) {
        reconnectTimeoutRef.current = setTimeout(() => {
          if (intendedActiveRef.current && !fatalErrorRef.current && !isHandlingTurnRef.current) {
            startSTTTurnListener();
          }
        }, 250);
      }
    };

    try {
      recognition.start();
    } catch {
      if (intendedActiveRef.current && !fatalErrorRef.current) {
        reconnectTimeoutRef.current = setTimeout(() => {
          if (intendedActiveRef.current && !fatalErrorRef.current && !isHandlingTurnRef.current) {
            startSTTTurnListener();
          }
        }, 500);
      }
    }
  }, [stopSession]);

  const startStandardVoiceSession = async () => {
    fatalErrorRef.current = false;
    setErrorBanner(null);

    if (!selectedModelInfo) {
      setErrorBanner({
        message: 'Add an API key in Settings and select a model to start talking with Mayra.',
        openSettings: true,
      });
      setShowSettings(true);
      return;
    }

    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) {
      setErrorBanner({
        message: 'Speech recognition is not supported in this browser. Try Chrome or Edge, or select a Gemini Live model.',
      });
      return;
    }

    setIsActive(true);
    setAppState('listening');

    // Only open camera/screen stream if the selected model can actually see images
    if (canSeeImages) {
      const stream = await acquireMediaStream(false, true);
      if (stream) {
        mediaStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }
    }

    startSTTTurnListener();
  };

  const startSession = async () => {
    if (!useGeminiLive && !selectedModelInfo) {
      setErrorBanner({
        message: 'Please add an API key in Settings to start chatting with Mayra.',
        openSettings: true,
      });
      setShowSettings(true);
      return;
    }

    intendedActiveRef.current = true;
    requestWakeLock();
    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);

    if (useGeminiLive) {
      await startGeminiLiveSession();
    } else {
      await startStandardVoiceSession();
    }
  };

  const toggleListening = () => {
    if (isActive) stopSession();
    else startSession();
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      intendedActiveRef.current = false;
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      cleanupResources();
      releaseWakeLock();
    };
  }, [cleanupResources]);

  // Settings handlers
  const handleSaveKey = async (provider: ProviderId, key: string) => {
    const next = saveStoredApiKey(provider, key);
    setApiKeys(next);
  };

  const handleDeleteKey = (provider: ProviderId) => {
    if (isActive && selectedModel?.provider === provider) {
      stopSession();
    }
    const next = deleteStoredApiKey(provider);
    setApiKeys(next);
    setModelsByProvider((prev) => {
      const copy = { ...prev };
      delete copy[provider];
      return copy;
    });
    if (selectedModel?.provider === provider) {
      setSelectedModel(null);
      saveSelectedModel(null);
    }
  };

  const handleModelsFetched = (provider: ProviderId, models: ModelInfo[]) => {
    setModelsByProvider((prev) => ({ ...prev, [provider]: models }));
  };

  const handleSelectModel = (next: SelectedModel) => {
    if (isActive) stopSession();
    setSelectedModel(next);
    saveSelectedModel(next);
    setErrorBanner(null);
  };

  const handleVoiceLangChange = (lang: string) => {
    setVoiceLang(lang);
    saveVoiceLang(lang);
  };

  const getOrbStyle = () => {
    if (!isActive) return 'bg-gray-800 shadow-[0_0_30px_rgba(0,0,0,0.4)] hover:bg-gray-700';
    switch (appState) {
      case 'listening':
        return 'bg-rose-500 shadow-[0_0_50px_rgba(244,63,94,0.6)]';
      case 'thinking':
        return 'bg-violet-500 shadow-[0_0_50px_rgba(139,92,246,0.6)]';
      case 'speaking':
        return 'bg-fuchsia-500 shadow-[0_0_50px_rgba(217,70,239,0.6)]';
      default:
        return 'bg-gray-800 shadow-[0_0_30px_rgba(0,0,0,0.4)] hover:bg-gray-700';
    }
  };

  const getStatusText = () => {
    if (!isActive) return 'Tap to turn on continuous mode';
    switch (appState) {
      case 'listening':
        return "I'm listening...";
      case 'thinking':
        return 'Thinking...';
      case 'speaking':
        return 'Mayra is speaking';
      default:
        return '';
    }
  };

  const getIcon = () => {
    if (!isActive) return <Power size={48} className="text-gray-300" />;
    switch (appState) {
      case 'listening':
        return <Mic size={48} className="text-white" />;
      case 'thinking':
        return <Loader2 size={48} className="text-white animate-spin" />;
      case 'speaking':
        return <Volume2 size={48} className="text-white" />;
      default:
        return <Sparkles size={48} className="text-white" />;
    }
  };

  const showVisionBlockedNotice = Boolean(selectedModelInfo && !canSeeImages);

  return (
    <div className="min-h-screen bg-[#050505] flex flex-col items-center justify-center font-sans text-white overflow-hidden relative">
      {/* Top Bar */}
      <div className="absolute top-6 left-6 z-20">
        <button
          onClick={() => {
            if (isActive) stopSession();
            setVideoSource(videoSource === 'camera' ? 'screen' : 'camera');
          }}
          className={`p-3 rounded-full border transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer ${
            videoSource === 'screen'
              ? 'bg-fuchsia-900/80 border-fuchsia-500/50 hover:bg-fuchsia-800'
              : 'bg-gray-900/80 border-white/10 hover:bg-gray-800'
          }`}
          title={videoSource === 'camera' ? 'Switch to Screen Share' : 'Switch to Camera'}
        >
          {videoSource === 'camera' ? (
            <Video size={20} className="text-gray-300" />
          ) : (
            <Monitor size={20} className="text-fuchsia-300" />
          )}
          <span
            className={`text-xs font-medium tracking-wide uppercase hidden sm:inline ${
              videoSource === 'screen' ? 'text-fuchsia-300' : 'text-gray-300'
            }`}
          >
            {videoSource === 'camera' ? 'Camera' : 'Screen Share'}
          </span>
        </button>
      </div>

      {/* Model Selector (always visible; centered on md+, below top bar on narrow mobile) */}
      <div className="absolute top-20 md:top-6 left-1/2 -translate-x-1/2 z-20">
        <ModelSelector
          id="main-choose-model"
          variant="compact"
          apiKeys={apiKeys}
          modelsByProvider={modelsByProvider}
          loadingProviders={loadingProviders}
          selected={selectedModel}
          onSelect={handleSelectModel}
          disabled={isActive}
        />
      </div>

      <div className="absolute top-6 right-6 z-20 flex items-center gap-2">
        <PWAInstallButton />
        <button
          onClick={() => setShowTranscript(!showTranscript)}
          className="p-3 rounded-full bg-gray-900/80 hover:bg-gray-800 border border-white/10 transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer"
          title="Live Transcript"
        >
          <MessageSquareText size={20} className="text-gray-300" />
          <span className="text-xs font-medium tracking-wide uppercase text-gray-300 hidden sm:inline">
            Transcript
          </span>
        </button>
        <button
          onClick={() => setShowSettings(true)}
          aria-label="Open Settings"
          title="Settings & API Keys"
          className="p-3 rounded-full bg-gray-900/80 hover:bg-gray-800 border border-white/10 transition-colors shadow-lg flex items-center justify-center cursor-pointer"
        >
          <Settings size={20} className="text-gray-300" />
        </button>
      </div>

      {/* Ambient Glow */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <motion.div
          animate={{
            scale:
              isActive && (appState === 'listening' || appState === 'speaking' || appState === 'thinking')
                ? [1, 1.2, 1]
                : 1,
            opacity: !isActive ? 0.05 : 0.2,
          }}
          transition={{ repeat: Infinity, duration: 3, ease: 'easeInOut' }}
          className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[40vw] h-[40vw] min-w-[300px] min-h-[300px] rounded-full blur-[100px] transition-colors duration-1000 ${
            !isActive
              ? 'bg-gray-500'
              : appState === 'speaking'
                ? 'bg-fuchsia-500'
                : appState === 'thinking'
                  ? 'bg-violet-500'
                  : appState === 'listening'
                    ? 'bg-rose-500'
                    : 'bg-gray-500'
          }`}
        />
      </div>

      {/* Main Orb & Title */}
      <div className="z-10 flex flex-col items-center justify-center space-y-14 mt-10 md:mt-0 px-4">
        <div className="flex flex-col items-center space-y-2">
          <h1 className="text-3xl font-light text-gray-200 tracking-[0.2em] uppercase flex items-center gap-3">
            Mayra
            {isActive && appState === 'speaking' && (
              <motion.div animate={{ scale: [1, 1.2, 1] }} transition={{ repeat: Infinity, duration: 1 }}>
                <Heart size={20} className="text-rose-500 fill-rose-500" />
              </motion.div>
            )}
          </h1>
          <p className="text-xs text-rose-500/80 tracking-widest font-medium uppercase">
            {isActive
              ? useGeminiLive
                ? 'Gemini Live Mode'
                : 'Voice Chat Mode'
              : 'Voice Assistant'}
          </p>
          <p className="text-xs text-gray-400 font-normal max-w-[90vw] truncate">
            {selectedModelInfo
              ? `${PROVIDER_LABEL[selectedModelInfo.provider]} · ${selectedModelInfo.name}`
              : selectedModel
                ? `${PROVIDER_LABEL[selectedModel.provider]} · ${selectedModel.model}`
                : serverGeminiConfigured
                  ? 'Default Gemini Live'
                  : 'No model selected'}
          </p>
          {showVisionBlockedNotice && (
            <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 px-3 py-1 text-[11px] font-medium text-amber-300">
              <EyeOff size={12} />
              <span>This model can&apos;t see images</span>
            </div>
          )}
        </div>

        <motion.button
          onClick={toggleListening}
          animate={
            !isActive
              ? { scale: 1 }
              : appState === 'speaking'
                ? { scale: [1, 1.15, 1] }
                : appState === 'thinking'
                  ? { scale: [1, 1.03, 1] }
                  : appState === 'listening'
                    ? { scale: [1, 1.05, 1] }
                    : { scale: 1 }
          }
          transition={{
            repeat: Infinity,
            duration: appState === 'speaking' ? 1.5 : 2,
            ease: 'easeInOut',
          }}
          className={`w-40 h-40 md:w-56 md:h-56 rounded-full flex items-center justify-center transition-all duration-500 ease-in-out cursor-pointer z-10 ${getOrbStyle()}`}
        >
          {getIcon()}
        </motion.button>

        <p className="text-lg text-gray-400 font-light min-h-8 transition-opacity duration-300 flex items-center gap-2 text-center">
          {getStatusText()}
          {appState === 'speaking' && <Heart size={16} className="text-fuchsia-400/80" />}
        </p>
      </div>

      {/* Camera / Screen Preview */}
      <div className="absolute bottom-6 left-6 z-20">
        <div
          className={`relative overflow-hidden rounded-2xl border transition-all duration-700 ${
            isActive && canSeeImages
              ? 'w-24 h-32 border-white/20 shadow-[0_0_20px_rgba(255,255,255,0.1)]'
              : 'w-0 h-0 border-transparent opacity-0'
          }`}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`absolute inset-0 w-full h-full object-cover ${
              videoSource === 'camera' ? 'transform scale-x-[-1]' : ''
            }`}
          />
          <canvas ref={canvasRef} className="hidden" />
          {isActive && canSeeImages && (
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent flex items-end p-2">
              <span className="text-[9px] uppercase tracking-wider font-medium text-white/90">
                {videoSource === 'camera' ? 'Vision Active' : 'Screen Shared'}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Error Banner */}
      <AnimatePresence>
        {errorBanner && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="fixed bottom-16 left-1/2 -translate-x-1/2 z-40 w-[92%] max-w-md rounded-2xl bg-rose-950/90 border border-rose-500/40 backdrop-blur-md px-4 py-3 shadow-2xl flex items-start gap-3"
          >
            <AlertTriangle size={18} className="text-rose-400 shrink-0 mt-0.5" />
            <div className="flex-1 text-xs text-rose-100 leading-relaxed">
              <p>{errorBanner.message}</p>
              {errorBanner.openSettings && (
                <button
                  onClick={() => setShowSettings(true)}
                  className="mt-1.5 underline underline-offset-2 text-rose-300 hover:text-white font-medium cursor-pointer"
                >
                  Open Settings
                </button>
              )}
            </div>
            <button
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="p-1 text-rose-300 hover:text-white cursor-pointer"
            >
              <X size={15} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="absolute bottom-8 right-6 text-[10px] text-gray-600 tracking-[0.3em] font-medium uppercase text-center w-full pointer-events-none">
        {isActive
          ? canSeeImages
            ? 'Live Vision & Audio Enabled'
            : 'Audio Only Mode'
          : 'Ready'}
      </div>

      {/* Transcript Overlay */}
      <AnimatePresence>
        {showTranscript && (
          <motion.div
            initial={{ opacity: 0, x: 300 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 300 }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="fixed right-0 top-0 bottom-0 w-full md:w-[400px] bg-black/80 backdrop-blur-xl border-l border-white/10 z-30 flex flex-col shadow-2xl"
          >
            <div className="flex items-center justify-between p-6 border-b border-white/10">
              <div className="flex items-center gap-4">
                <h2 className="text-sm font-medium tracking-widest uppercase text-gray-300">
                  Live Transcript
                </h2>
                {messages.length > 0 && (
                  <button
                    onClick={() => {
                      setMessages([]);
                      localStorage.removeItem('mayra_history');
                    }}
                    className="text-[10px] tracking-wider text-rose-500/80 hover:text-rose-400 uppercase font-medium transition-colors border border-rose-500/20 px-2 py-1 rounded-sm cursor-pointer"
                  >
                    Clear Memory
                  </button>
                )}
              </div>
              <button
                onClick={() => setShowTranscript(false)}
                className="p-2 rounded-full hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X size={20} className="text-gray-400" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {messages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-center">
                  <p className="text-sm text-gray-500 font-light max-w-[200px]">
                    No messages yet. Tap the orb to start chatting.
                  </p>
                </div>
              ) : (
                messages.map((msg, idx) => (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    key={msg.id || idx}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <span className="text-[10px] tracking-wider text-gray-500 mb-2 uppercase font-semibold">
                      {msg.role === 'user' ? 'You' : 'Mayra'}
                    </span>
                    <div
                      className={`px-5 py-3 rounded-2xl max-w-[85%] text-sm font-light leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-rose-500/10 text-rose-100 border border-rose-500/20 rounded-tr-sm'
                          : 'bg-white/5 text-gray-200 border border-white/10 rounded-tl-sm'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </motion.div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Settings Drawer */}
      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        apiKeys={apiKeys}
        modelsByProvider={modelsByProvider}
        loadingProviders={loadingProviders}
        selectedModel={selectedModel}
        onSelectModel={handleSelectModel}
        voiceLang={voiceLang}
        onVoiceLangChange={handleVoiceLangChange}
        onSaveKey={handleSaveKey}
        onDeleteKey={handleDeleteKey}
        onModelsFetched={handleModelsFetched}
      />

      <OfflineIndicator />
    </div>
  );
}
