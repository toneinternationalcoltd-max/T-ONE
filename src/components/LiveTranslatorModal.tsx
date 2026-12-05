import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2, X } from 'lucide-react';
import type { Language } from '../types/erp';
import { t } from '../utils/i18n';

interface LiveTranslatorModalProps {
  open: boolean;
  lang: Language;
  onClose: () => void;
}

const TARGET_LANGUAGES = [
  { code: 'bn', label: 'Bangla (বাংলা)' },
  { code: 'en', label: 'English' },
  { code: 'zh', label: 'Chinese (中文)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'es', label: 'Spanish (Español)' },
];

function floatTo16BitPcmBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64PcmToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export const LiveTranslatorModal: React.FC<LiveTranslatorModalProps> = ({
  open,
  lang,
  onClose,
}) => {
  const [targetLang, setTargetLang] = useState<string>(lang === 'zh' ? 'zh' : lang === 'bn' ? 'bn' : 'bn');
  const [isListening, setIsListening] = useState(false);
  const [inputTranscript, setInputTranscript] = useState('');
  const [outputTranscript, setOutputTranscript] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);

  const stopSession = () => {
    setIsListening(false);
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    processorRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }

    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }
    nextStartTimeRef.current = 0;
  };

  useEffect(() => {
    if (!open) {
      stopSession();
    }
    return () => {
      stopSession();
    };
  }, [open]);

  const startSession = async () => {
    setErrorMsg('');
    setInputTranscript('');
    setOutputTranscript('');

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone capture is not supported in this browser.');
      return;
    }

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${protocol}//${window.location.host}/api/live-translate?targetLang=${encodeURIComponent(targetLang)}`
      );
      wsRef.current = ws;

      const inputAudioCtx = new AudioContext({ sampleRate: 16000 });
      const outputAudioCtx = new AudioContext({ sampleRate: 24000 });
      inputCtxRef.current = inputAudioCtx;
      outputCtxRef.current = outputAudioCtx;
      nextStartTimeRef.current = outputAudioCtx.currentTime;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const source = inputAudioCtx.createMediaStreamSource(stream);
      const processor = inputAudioCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(processor);
      processor.connect(inputAudioCtx.destination);

      processor.onaudioprocess = (event) => {
        const socket = wsRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) return;
        const pcmBase64 = floatTo16BitPcmBase64(event.inputBuffer.getChannelData(0));
        socket.send(JSON.stringify({ audio: pcmBase64 }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            audio?: string;
            inputTranscript?: string;
            outputTranscript?: string;
            interrupted?: boolean;
            error?: string;
          };
          if (msg.error) {
            setErrorMsg(msg.error);
            stopSession();
            return;
          }
          if (msg.inputTranscript) {
            setInputTranscript((prev) => `${prev} ${msg.inputTranscript}`.trim());
          }
          if (msg.outputTranscript) {
            setOutputTranscript((prev) => `${prev} ${msg.outputTranscript}`.trim());
          }
          if (msg.interrupted && outputCtxRef.current) {
            nextStartTimeRef.current = outputCtxRef.current.currentTime;
          }
          if (msg.audio && outputCtxRef.current) {
            const float32 = base64PcmToFloat32(msg.audio);
            const buffer = outputCtxRef.current.createBuffer(1, float32.length, 24000);
            buffer.getChannelData(0).set(float32);
            const bufSource = outputCtxRef.current.createBufferSource();
            bufSource.buffer = buffer;
            bufSource.connect(outputCtxRef.current.destination);
            const startAt = Math.max(
              outputCtxRef.current.currentTime,
              nextStartTimeRef.current
            );
            bufSource.start(startAt);
            nextStartTimeRef.current = startAt + buffer.duration;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        setErrorMsg('Live translation WebSocket connection failed.');
        stopSession();
      };

      ws.onclose = () => {
        setIsListening(false);
      };

      setIsListening(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start live voice interpreter.');
      stopSession();
    }
  };

  if (!open) return null;

  return (
    <div
      className="liquid-glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-translate-title"
    >
      <div className="liquid-glass-modal liquid-modal-enter max-h-[90vh] w-full max-w-lg overflow-y-auto p-5 sm:p-6">
        <div className="flex items-center justify-between border-b border-white/60 pb-3">
          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4 text-blue-700" />
            <h3 id="live-translate-title" className="text-base font-semibold text-slate-900">
              {t(lang, 'voiceTranslator')} · Floor &amp; Supplier Interpreter
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopSession();
              onClose();
            }}
            aria-label="Close live voice translator"
            className="liquid-drop-icon p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <p className="text-xs text-slate-600">
            Speak into your microphone for real-time speech-to-speech translation across factory floor teams and international suppliers.
          </p>

          <div>
            <label htmlFor="live-target-lang" className="block text-xs font-medium text-slate-700">
              Target Output Language
            </label>
            <select
              id="live-target-lang"
              value={targetLang}
              disabled={isListening}
              onChange={(e) => setTargetLang(e.target.value)}
              className="liquid-input mt-1 w-full px-3 py-2 text-xs disabled:opacity-50"
            >
              {TARGET_LANGUAGES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2 text-xs text-rose-700 shadow-sm">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="liquid-glass-subsurface p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Spoken Input
              </div>
              <div className="mt-1.5 min-h-[72px] text-xs text-slate-800">
                {inputTranscript || 'Waiting for microphone audio...'}
              </div>
            </div>
            <div className="liquid-glass-subsurface p-3 border-sky-200/80 bg-sky-50/40">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                Translated Output
              </div>
              <div className="mt-1.5 min-h-[72px] text-xs text-slate-900">
                {outputTranscript || 'Translated speech & captions appear here.'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/60 pt-4">
            <button
              type="button"
              onClick={() => {
                stopSession();
                onClose();
              }}
              className="liquid-drop-glass px-4 py-2 text-xs font-medium text-slate-700"
            >
              Close
            </button>
            {!isListening ? (
              <button
                type="button"
                onClick={startSession}
                className="liquid-drop-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white"
              >
                <Mic className="h-3.5 w-3.5" /> Start Live Translation
              </button>
            ) : (
              <button
                type="button"
                onClick={stopSession}
                className="liquid-drop-danger inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white"
              >
                <MicOff className="h-3.5 w-3.5" /> Stop Session
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
