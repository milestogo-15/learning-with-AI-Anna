function asWav(chunks) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(length + 44);
  const header = new DataView(result.buffer);
  const field = (offset, token) => result.set(new TextEncoder().encode(token), offset);
  field(0, 'RIFF'); header.setUint32(4, 36 + length, true); field(8, 'WAVE'); field(12, 'fmt ');
  header.setUint32(16,16,true); header.setUint16(20,1,true); header.setUint16(22,1,true);
  header.setUint32(24,16000,true); header.setUint32(28,32000,true); header.setUint16(32,2,true); header.setUint16(34,16,true);
  field(36,'data'); header.setUint32(40,length,true);
  let offset = 44;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return new Blob([result], { type: 'audio/wav' });
}

export function voiceSession(config, observe) {
  let agent;
  let ended = false;
  let playback;
  let playbackUrl;
  let current = [];
  let currentSize = 0;
  let last = [];
  let status = 'connecting';
  let restoreMic = false;

  function emit(next = status) {
    status = next;
    observe({ phase: playback ? 'replaying' : status, muted: agent?.isMuted() || false, canReplay: last.length > 0 && status === 'listening' && !playback });
  }

  function finishReplay() {
    if (!playback) return;
    playback.onended = null;
    playback.pause();
    playback = null;
    URL.revokeObjectURL(playbackUrl);
    playbackUrl = null;
    if (restoreMic && !ended) agent?.unmute();
    restoreMic = false;
    if (!ended) emit();
  }

  return {
    async start() {
      if (!navigator.mediaDevices?.getUserMedia) throw Error('Use HTTPS or localhost and a browser with microphone access.');
      const { ConversationAgent, BrowserAudioInterface, InteractionType } = await import('./voice-sdk.mjs');
      if (ended) return;
      const audioInterface = new BrowserAudioInterface(16000);
      agent = new ConversationAgent({ apiKey: '', baseUrl: `${location.origin}/api/sarvam/`,
        config: { ...config, interaction_type: InteractionType.CALL, input_sample_rate: 16000, output_sample_rate: 16000 },
        audioInterface,
        stateCallback(next) {
          if (ended) return;
          if (next === 'listening' && current.length) { last = current; current = []; currentSize = 0; }
          if (next === 'speaking') finishReplay();
          emit(next === 'connected' ? 'listening' : next);
        },
        async audioCallback(message) {
          if (ended || typeof message.audio_base64 !== 'string' || currentSize >= 1_920_000) return;
          const bytes = Uint8Array.from(atob(message.audio_base64), char => char.charCodeAt(0));
          current.push(bytes);
          currentSize += bytes.length;
        },
        async endCallback() { if (!ended) observe({ phase: 'disconnected', muted: false, canReplay: false }); },
      });
      await agent.start();
      if (ended) { await agent.stop(); return; }
      if (!(await agent.waitForConnect(12)) && !ended) throw Error('The voice connection timed out. Try again.');
    },
    mute() {
      if (!agent || ended) return;
      if (playback) { restoreMic = !restoreMic; return; }
      if (agent.isMuted()) agent.unmute(); else agent.mute();
      emit();
    },
    async repeat(speed = 1) {
      if (ended || !agent || last.length === 0 || status !== 'listening') return;
      finishReplay();
      restoreMic = !agent.isMuted();
      agent.mute();
      playbackUrl = URL.createObjectURL(asWav(last));
      playback = new Audio(playbackUrl);
      playback.playbackRate = speed;
      playback.preservesPitch = true;
      playback.onended = finishReplay;
      emit();
      try { await playback.play(); } catch { finishReplay(); throw Error('Replay could not start. Try again.'); }
    },
    async stop() {
      ended = true;
      finishReplay();
      current = []; last = [];
      if (agent) await agent.stop();
    },
  };
}
