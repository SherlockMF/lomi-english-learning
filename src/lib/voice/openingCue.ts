// Qwen starts a WebRTC response after speech on the RTP track. This short app cue
// is connected only to that track, never to the speakers or the user's transcript.
export function prepareOpeningCue(signal: AbortSignal) {
  const context = new AudioContext()
  const destination = context.createMediaStreamDestination()
  const track = destination.stream.getAudioTracks()[0]
  let source: AudioBufferSourceNode | undefined
  let closed = false
  let generation = 0
  const decoded = Promise.all([
    context.resume(),
    fetch(new URL('../../../scripts/voice-opening.wav', import.meta.url), { signal })
      .then(response => {
        if (!response.ok) throw new Error('无法加载口语开场音频。')
        return response.arrayBuffer()
      })
      .then(bytes => context.decodeAudioData(bytes)),
  ]).then(([, buffer]) => buffer)
  // Setup and the WebRTC handshake run in parallel; play() reports any failure.
  void decoded.catch(() => undefined)
  function stop() {
    generation++
    source?.stop()
    source?.disconnect()
    source = undefined
  }
  return {
    track, stop,
    async play(senderReady: Promise<unknown>) {
      stop()
      const active = generation
      const [buffer] = await Promise.all([decoded, senderReady])
      if (closed || active !== generation) return
      source = context.createBufferSource()
      source.buffer = buffer
      source.connect(destination)
      source.start(context.currentTime + 0.15)
    },
    close() {
      if (closed) return
      closed = true
      stop()
      track.stop()
      destination.disconnect()
      void context.close().catch(() => undefined)
    },
  }
}
