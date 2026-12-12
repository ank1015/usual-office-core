import { useEffect, useRef, useState } from 'react';

type Playback = 'stopped' | 'playing' | 'paused';

function speechChunks(text: string): string[] {
  const chunks: string[] = [];
  const words = text.trim().split(/\s+/);
  let chunk = '';
  for (const word of words) {
    if (chunk && chunk.length + word.length > 180) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += (chunk ? ' ' : '') + word;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

export function useReadAloud(text: string) {
  const synth = window.speechSynthesis;
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceId, setVoiceId] = useState('');
  const [rate, setRate] = useState(1);
  const [playback, setPlayback] = useState<Playback>('stopped');
  const [error, setError] = useState('');
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const at = useRef(0);
  const [chunks] = useState(() => speechChunks(text));

  useEffect(() => {
    if (!synth) return;
    function update() {
      setVoices(synth.getVoices().filter((voice) => voice.localService));
    }
    update();
    synth.addEventListener('voiceschanged', update);
    return () => {
      synth.removeEventListener('voiceschanged', update);
      if (utterance.current) {
        utterance.current = null;
        synth.cancel();
      }
    };
  }, [synth]);

  const voice =
    voices.find((option) => option.voiceURI === voiceId) ??
    voices.find((option) => option.default) ??
    voices[0];

  function speak(nextVoice: SpeechSynthesisVoice, speed: number) {
    const chunk = chunks[at.current];
    if (!chunk) {
      at.current = 0;
      utterance.current = null;
      setPlayback('stopped');
      return;
    }
    const next = new SpeechSynthesisUtterance(chunk);
    next.voice = nextVoice;
    next.lang = nextVoice.lang;
    next.rate = speed;
    next.addEventListener(
      'end',
      () => {
        if (utterance.current !== next) return;
        at.current += 1;
        speak(nextVoice, speed);
      },
      { once: true },
    );
    next.addEventListener(
      'error',
      () => {
        if (utterance.current !== next) return;
        utterance.current = null;
        setPlayback('stopped');
        setError('This voice could not read the text.');
      },
      { once: true },
    );
    utterance.current = next;
    setError('');
    setPlayback('playing');
    if (synth.paused) synth.resume();
    synth.speak(next);
  }

  function toggle() {
    if (!voice) return;
    if (playback === 'playing') {
      synth.pause();
      setPlayback('paused');
    } else if (playback === 'paused' && utterance.current) {
      synth.resume();
      setPlayback('playing');
    } else {
      speak(voice, rate);
    }
  }

  function restart(nextVoice: SpeechSynthesisVoice | undefined, speed: number) {
    if (!nextVoice || playback === 'stopped') return;
    utterance.current = null;
    synth.cancel();
    // A paused reader uses the new setting when resumed at the current passage.
    if (playback === 'playing') speak(nextVoice, speed);
  }

  return {
    available: !!voice && chunks.length > 0,
    hasLocalVoice: voices.length > 0,
    voices,
    voice,
    rate,
    playback,
    error,
    toggle,
    setRate: (value: number) => {
      setRate(value);
      restart(voice, value);
    },
    setVoice: (value: string) => {
      setVoiceId(value);
      restart(
        voices.find((option) => option.voiceURI === value),
        rate,
      );
    },
  };
}
