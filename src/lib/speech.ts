import type { SpeechAccent, Word } from '../domain/types'
import { wordPronunciationUrls } from './youdao'

let activeAudio: HTMLAudioElement | undefined

/** Exported for tests — higher score = better match for natural English TTS. */
export function scoreVoice(
  voice: Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'localService'>,
  accent: SpeechAccent,
): number {
  const lang = voice.lang.toLowerCase()
  const prefix = accent === 'uk' ? 'en-gb' : 'en-us'
  if (!lang.startsWith(prefix) && !(accent === 'us' && lang === 'en')) return -1
  if (accent === 'uk' && !lang.startsWith('en-gb')) return -1

  let score = 10
  if (lang.startsWith(prefix)) score += 20
  if (voice.localService) score += 8

  const name = voice.name.toLowerCase()
  const premiums = [
    'natural',
    'neural',
    'premium',
    'enhanced',
    'online',
    'google',
    'microsoft',
    'samantha',
    'daniel',
    'martha',
    'moira',
    'karen',
    'serena',
    'raveena',
  ]
  for (const token of premiums) {
    if (name.includes(token)) score += 12
  }
  if (name.includes('compact') || name.includes('eloquence')) score -= 15
  return score
}

export function pickBestVoice(
  voices: SpeechSynthesisVoice[],
  accent: SpeechAccent,
): SpeechSynthesisVoice | undefined {
  let best: SpeechSynthesisVoice | undefined
  let bestScore = -1
  for (const voice of voices) {
    const score = scoreVoice(voice, accent)
    if (score > bestScore) {
      bestScore = score
      best = voice
    }
  }
  return bestScore >= 0 ? best : undefined
}

function stopAllSpeech() {
  if (activeAudio) {
    activeAudio.pause()
    activeAudio.currentTime = 0
    activeAudio = undefined
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel()
  }
}

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!('speechSynthesis' in window)) return Promise.resolve([])
  const existing = window.speechSynthesis.getVoices()
  if (existing.length > 0) return Promise.resolve(existing)

  return new Promise((resolve) => {
    const finish = () => {
      window.speechSynthesis.removeEventListener('voiceschanged', finish)
      resolve(window.speechSynthesis.getVoices())
    }
    window.speechSynthesis.addEventListener('voiceschanged', finish)
    window.setTimeout(finish, 400)
  })
}

async function startSpeech(
  text: string,
  accent: SpeechAccent,
  audioUrl?: string | readonly string[],
  rate = 0.92,
  signal?: AbortSignal,
): Promise<boolean> {
  const cleaned = text.trim()
  if (!cleaned || signal?.aborted) return false

  stopAllSpeech()

  const candidates = Array.isArray(audioUrl)
    ? audioUrl.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
    : typeof audioUrl === 'string' && audioUrl.trim()
      ? [audioUrl.trim()]
      : []

  for (const url of candidates) {
    if (signal?.aborted) return false
    try {
      const audio = new Audio(url)
      activeAudio = audio
      // oxlint-disable-next-line no-await-in-loop -- Play one pronunciation source at a time, in fallback order.
      await audio.play()
      return !signal?.aborted
    } catch {
      // Try the next source, then fall through to TTS.
    }
  }

  if (!('speechSynthesis' in window) || signal?.aborted) return false

  const utterance = new SpeechSynthesisUtterance(cleaned)
  utterance.lang = accent === 'uk' ? 'en-GB' : 'en-US'
  utterance.rate = rate
  utterance.pitch = 1.05
  const voice = pickBestVoice(await loadVoices(), accent)
  if (signal?.aborted) return false
  if (voice) utterance.voice = voice
  if (signal) {
    return new Promise(resolve => {
      const finish = (started: boolean) => {
        signal.removeEventListener('abort', cancel)
        resolve(started)
      }
      const cancel = () => finish(false)
      signal.addEventListener('abort', cancel, { once: true })
      utterance.addEventListener('start', () => finish(true), { once: true })
      utterance.addEventListener('error', cancel, { once: true })
      window.speechSynthesis.speak(utterance)
    })
  }
  window.speechSynthesis.speak(utterance)
  return true
}

export async function speakText(text: string, accent: SpeechAccent, audioUrl?: string | readonly string[], rate = 0.92): Promise<void> {
  await startSpeech(text, accent, audioUrl, rate)
}

/** Count a quiz playback only when recorded audio or synthesized speech actually starts. */
export async function playListeningWord(word: Pick<Word, 'expression' | 'audioUk' | 'audioUs'>, accent: SpeechAccent, signal: AbortSignal) {
  if (signal.aborted) return false
  const controller = new AbortController()
  const cancel = () => { controller.abort(); stopAllSpeech() }
  signal.addEventListener('abort', cancel, { once: true })
  const timer = window.setTimeout(cancel, 10000)
  const stored = accent === 'uk' ? word.audioUk : word.audioUs
  try {
    return await Promise.race([
      startSpeech(word.expression, accent, wordPronunciationUrls(word.expression, accent, stored), 0.92, controller.signal),
      new Promise<boolean>(resolve => controller.signal.addEventListener('abort', () => resolve(false), { once: true })),
    ])
  } finally {
    window.clearTimeout(timer)
    // A successfully started clip may still be playing when the learner leaves.
    signal.removeEventListener('abort', cancel)
    if (!signal.aborted && !controller.signal.aborted) signal.addEventListener('abort', stopAllSpeech, { once: true })
  }
}

export async function speakWord(
  word: Pick<Word, 'expression' | 'audioUk' | 'audioUs'>,
  accent: SpeechAccent,
): Promise<void> {
  const stored = accent === 'uk' ? word.audioUk : word.audioUs
  await speakText(
    word.expression,
    accent,
    wordPronunciationUrls(word.expression, accent, stored),
  )
}

export async function speakExample(text: string, accent: SpeechAccent = 'uk'): Promise<void> {
  await speakText(text, accent)
}
