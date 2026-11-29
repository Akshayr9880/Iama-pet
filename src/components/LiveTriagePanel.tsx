import React, { useEffect, useRef, useState } from 'react';
import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai';
import {
  CheckCircle2,
  MessageCircle,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Send,
  Sparkles,
} from 'lucide-react';
import { createLiveTriageToken, triageFollowUp } from '../lib/api';
import type { Assessment } from '../types';

interface Props {
  assessment: Assessment;
  area: string;
  onUpdateAssessment: (patch: Partial<Assessment>) => void;
  onAppendDescription: (note: string) => void;
}

interface QaTurn {
  question: string;
  answer: string;
  immediateAction?: string;
  whatNotToDo?: string;
  reply?: string;
}

interface LiveLine {
  role: 'assistant' | 'user';
  text: string;
}

function downsampleTo16kPcmBase64(float32: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const outLength = Math.max(1, Math.floor(float32.length / ratio));
  const pcm = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(float32.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += float32[j];
      count++;
    }
    const sample = count > 0 ? sum / count : float32[start] || 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decodePcm24kBase64(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

export function LiveTriagePanel({
  assessment,
  area,
  onUpdateAssessment,
  onAppendDescription,
}: Props) {
  const [mode, setMode] = useState<'qa' | 'voice'>('qa');

  // Interactive Q&A state
  const [turns, setTurns] = useState<QaTurn[]>([]);
  const [currentQuestion, setCurrentQuestion] = useState<string>(
    assessment.questions[0] || 'Is the animal able to stand or move away from traffic?'
  );
  const [quickOptions, setQuickOptions] = useState<string[]>(['Yes', 'No', 'Not sure']);
  const [answerInput, setAnswerInput] = useState('');
  const [qaBusy, setQaBusy] = useState(false);
  const [qaDone, setQaDone] = useState(false);
  const [qaError, setQaError] = useState('');

  // Live Voice state
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [liveError, setLiveError] = useState('');
  const [muted, setMuted] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [transcript, setTranscript] = useState<LiveLine[]>([]);

  const sessionRef = useRef<Session | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const mutedRef = useRef<boolean>(false);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const stopPlaybackQueue = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current = [];
    if (playbackCtxRef.current) {
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    }
    setAiSpeaking(false);
  };

  const cleanupLive = () => {
    stopPlaybackQueue();
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (captureCtxRef.current) {
      void captureCtxRef.current.close();
      captureCtxRef.current = null;
    }
    if (playbackCtxRef.current) {
      void playbackCtxRef.current.close();
      playbackCtxRef.current = null;
    }
    if (sessionRef.current) {
      try {
        sessionRef.current.close();
      } catch {
        // ignore
      }
      sessionRef.current = null;
    }
    setAiSpeaking(false);
    setLiveStatus('idle');
  };

  useEffect(() => {
    return () => {
      cleanupLive();
    };
  }, []);

  const appendTranscript = (role: 'assistant' | 'user', chunk: string) => {
    const clean = chunk.trim();
    if (!clean) return;
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role) {
        const joined = `${last.text} ${clean}`.replace(/\s+/g, ' ').trim();
        return [...prev.slice(0, -1), { role, text: joined }];
      }
      return [...prev, { role, text: clean }];
    });
  };

  const schedulePcmAudio = (base64: string) => {
    const ctx = playbackCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const samples = decodePcm24kBase64(base64);
    if (!samples.length) return;

    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
    nextPlayTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(source);
    setAiSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0) {
        setAiSpeaking(false);
      }
    };

    source.start(startAt);
  };

  const handleStartLiveVoice = async () => {
    setLiveError('');
    setLiveStatus('connecting');
    setTranscript([]);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const { token, model } = await createLiveTriageToken({
        species: assessment.species,
        observations: assessment.observations,
        urgency: assessment.urgency,
        questions: assessment.questions,
        area,
        animalVoice: assessment.animalVoice,
      });

      const playbackCtx = new AudioContext({ sampleRate: 24000 });
      playbackCtxRef.current = playbackCtx;
      nextPlayTimeRef.current = playbackCtx.currentTime;

      const captureCtx = new AudioContext();
      captureCtxRef.current = captureCtx;

      const liveAi = new GoogleGenAI({
        apiKey: token,
        httpOptions: { apiVersion: 'v1alpha' },
      });
      const session = await liveAi.live.connect({
        model,
        config: {
          responseModalities: [Modality.AUDIO],
        },
        callbacks: {
          onopen: () => {
            setLiveStatus('connected');
          },
          onmessage: (msg: LiveServerMessage) => {
            const sc = msg.serverContent;
            if (!sc) return;
            if (sc.interrupted) {
              stopPlaybackQueue();
            }
            if (sc.inputTranscription?.text) {
              appendTranscript('user', sc.inputTranscription.text);
            }
            if (sc.outputTranscription?.text) {
              appendTranscript('assistant', sc.outputTranscription.text);
            }
            const parts = sc.modelTurn?.parts || [];
            for (const part of parts) {
              if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/')) {
                schedulePcmAudio(part.inlineData.data);
              }
            }
          },
          onerror: (ev: ErrorEvent) => {
            setLiveError(ev.message || 'Live voice connection interrupted.');
            setLiveStatus('error');
          },
          onclose: (ev: CloseEvent) => {
            if (ev && ev.code !== 1000 && ev.reason) {
              setLiveError(ev.reason);
              setLiveStatus('error');
            } else {
              setLiveStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
            }
          },
        },
      });

      sessionRef.current = session;

      // Stream microphone audio as 16kHz PCM chunks
      const source = captureCtx.createMediaStreamSource(stream);
      const processor = captureCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        if (mutedRef.current || !sessionRef.current) return;
        const input = e.inputBuffer.getChannelData(0);
        const base64Pcm = downsampleTo16kPcmBase64(input, captureCtx.sampleRate);
        try {
          sessionRef.current.sendRealtimeInput({
            audio: {
              data: base64Pcm,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // session closed
        }
      };

      source.connect(processor);
      processor.connect(captureCtx.destination);

      // Prompt the pet to greet the rescuer in first person and ask its first gentle check question
      session.sendClientContent({
        turns: [
          {
            role: 'user',
            parts: [
              {
                text: `Hi little friend, I just saw you and took your photo so I can help you. Talk to me as yourself and ask me your first quick question so I know how to help.`,
              },
            ],
          },
        ],
        turnComplete: true,
      });
    } catch (err) {
      cleanupLive();
      setLiveStatus('error');
      setLiveError(
        err instanceof Error ? err.message : 'Unable to start live voice triage. Check microphone permission.'
      );
    }
  };

  const handleSyncVoiceNotes = () => {
    const userNotes = transcript
      .filter((l) => l.role === 'user')
      .map((l) => l.text)
      .join(' ');
    if (userNotes.trim()) {
      onAppendDescription(`Voice check notes: ${userNotes.trim()}`);
    }
    cleanupLive();
  };

  const submitAnswer = async (answerText: string) => {
    const clean = answerText.trim();
    if (!clean || qaBusy || qaDone) return;

    const asked = currentQuestion;
    const nextHistory = [...turns, { question: asked, answer: clean }];
    setTurns(nextHistory);
    setAnswerInput('');
    setQaError('');
    setQaBusy(true);

    try {
      const res = await triageFollowUp({
        species: assessment.species,
        observations: assessment.observations,
        urgency: assessment.urgency,
        history: nextHistory.map(({ question, answer }) => ({ question, answer })),
        area,
      });

      setTurns((prev) =>
        prev.map((t, idx) =>
          idx === prev.length - 1
            ? {
                ...t,
                immediateAction: res.immediateAction,
                whatNotToDo: res.whatNotToDo,
                reply: res.assistantReply,
              }
            : t
        )
      );

      if (res.summaryNote) {
        onAppendDescription(res.summaryNote);
      }

      onUpdateAssessment({
        urgency: res.urgency || assessment.urgency,
        guidance: res.guidance.length > 0 ? res.guidance : assessment.guidance,
      });

      if (res.done || !res.nextQuestion) {
        setQaDone(true);
        setCurrentQuestion('');
      } else {
        setCurrentQuestion(res.nextQuestion);
        setQuickOptions(res.quickOptions.length > 0 ? res.quickOptions : ['Yes', 'No', 'Not sure']);
      }
    } catch (err) {
      setQaError(err instanceof Error ? err.message : 'Could not fetch next question.');
    } finally {
      setQaBusy(false);
    }
  };

  return (
    <div className="interactive-triage-card">
      <div className="triage-card-head">
        <div>
          <h4>
            <Sparkles size={16} /> Guided Rescue Steps
          </h4>
          <p className="muted">
            Tell us what you see — get instant, step-by-step instructions on what to do right now.
          </p>
        </div>
        <div className="triage-mode-switch" role="tablist">
          <button
            type="button"
            className={mode === 'qa' ? 'active' : ''}
            onClick={() => {
              if (liveStatus === 'connected' || liveStatus === 'connecting') cleanupLive();
              setMode('qa');
            }}
          >
            <MessageCircle size={14} /> Step-by-step
          </button>
          <button
            type="button"
            className={mode === 'voice' ? 'active' : ''}
            onClick={() => setMode('voice')}
          >
            <Radio size={14} /> Talk to pet
          </button>
        </div>
      </div>

      {mode === 'qa' && (
        <div className="qa-flow">
          {turns.map((t, i) => (
            <div key={i} className="qa-turn">
              <div className="qa-bubble ai">
                <b>Check:</b> {t.question}
              </div>
              <div className="qa-bubble user">{t.answer}</div>
              {t.immediateAction && (
                <div className="action-step-card">
                  <div className="action-step-title">Do this right now</div>
                  <p>{t.immediateAction}</p>
                  {t.whatNotToDo && (
                    <div className="action-avoid">
                      <b>Avoid:</b> {t.whatNotToDo}
                    </div>
                  )}
                </div>
              )}
              {!t.immediateAction && t.reply && <div className="qa-reply-note">{t.reply}</div>}
            </div>
          ))}

          {!qaDone && currentQuestion && (
            <div className="qa-active">
              <div className="qa-bubble ai current">
                <b>Quick check to guide your next step:</b> {currentQuestion}
              </div>
              <div className="qa-chips">
                {quickOptions.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className="qa-chip"
                    disabled={qaBusy}
                    onClick={() => void submitAnswer(opt)}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              <form
                className="qa-input-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitAnswer(answerInput);
                }}
              >
                <input
                  value={answerInput}
                  onChange={(e) => setAnswerInput(e.target.value)}
                  placeholder="Tell us what is happening..."
                  disabled={qaBusy}
                />
                <button type="submit" className="primary compact-btn" disabled={qaBusy || !answerInput.trim()}>
                  <Send size={15} />
                </button>
              </form>
            </div>
          )}

          {qaBusy && <p className="muted qa-status">Preparing your next step...</p>}

          {qaDone && (
            <div className="notice compact-notice">
              <CheckCircle2 size={17} /> Immediate rescue steps ready above. You can now submit this
              case to alert nearby responders.
            </div>
          )}

          {qaError && <div className="error">{qaError}</div>}
        </div>
      )}

      {mode === 'voice' && (
        <div className="live-voice-box">
          {liveStatus === 'idle' && (
            <div className="live-voice-idle">
              <p className="muted">
                Talk directly with this {assessment.species.toLowerCase()} in real-time voice. They
                will speak to you in their own voice, ask how you can help, and save your answers to
                the rescue report.
              </p>
              <button type="button" className="primary" onClick={() => void handleStartLiveVoice()}>
                <Mic size={17} /> Talk to {assessment.species}
              </button>
            </div>
          )}

          {liveStatus === 'connecting' && (
            <div className="live-voice-active">
              <span className="live-dot pulse" /> Connecting with {assessment.species}...
            </div>
          )}

          {liveStatus === 'connected' && (
            <>
              <div className="live-voice-bar">
                <div className="live-status-pill">
                  <span className={`live-dot ${aiSpeaking ? 'speaking' : 'listening'}`} />
                  {muted
                    ? 'Microphone muted'
                    : aiSpeaking
                      ? `${assessment.species} is speaking — interrupt anytime`
                      : `${assessment.species} is listening — speak gently`}
                </div>
                <div className="live-controls">
                  <button
                    type="button"
                    className="secondary compact-btn"
                    onClick={() => setMuted((m) => !m)}
                  >
                    {muted ? <MicOff size={15} /> : <Mic size={15} />}
                    {muted ? 'Unmute' : 'Mute'}
                  </button>
                  <button
                    type="button"
                    className="danger-btn compact-btn"
                    onClick={handleSyncVoiceNotes}
                  >
                    <PhoneOff size={15} /> End &amp; save notes
                  </button>
                </div>
              </div>

              {transcript.length > 0 && (
                <div className="live-transcript">
                  {transcript.map((line, i) => (
                    <div key={i} className={`qa-bubble ${line.role === 'user' ? 'user' : 'ai'}`}>
                      <b>{line.role === 'user' ? 'You' : assessment.species}:</b> {line.text}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {liveStatus === 'error' && (
            <div className="live-voice-idle">
              <div className="error">{liveError}</div>
              <button type="button" className="secondary" onClick={() => void handleStartLiveVoice()}>
                <Mic size={16} /> Try talking again
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
