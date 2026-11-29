import { afterEach, describe, expect, it, vi } from 'vitest'
import { pickBestVoice, playListeningWord, scoreVoice } from './speech'

function voice(
  overrides: Partial<Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'localService'>>,
): Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'localService'> {
  return {
    lang: 'en-US',
    name: 'Generic',
    localService: true,
    ...overrides,
  }
}

describe('speech voice selection', () => {
  it('prefers matching accent language', () => {
    expect(scoreVoice(voice({ lang: 'en-GB', name: 'Daniel' }), 'uk')).toBeGreaterThan(
      scoreVoice(voice({ lang: 'en-US', name: 'Samantha' }), 'uk'),
    )
  })

  it('prefers natural-sounding voice names', () => {
    const plain = scoreVoice(voice({ lang: 'en-US', name: 'Microsoft David' }), 'us')
    const natural = scoreVoice(voice({ lang: 'en-US', name: 'Microsoft Aria Online (Natural)' }), 'us')
    expect(natural).toBeGreaterThan(plain)
  })

  it('picks the highest scoring voice', () => {
    const voices = [
      voice({ lang: 'en-US', name: 'Compact' }),
      voice({ lang: 'en-US', name: 'Google US English', localService: true }),
      voice({ lang: 'en-GB', name: 'Daniel' }),
    ] as SpeechSynthesisVoice[]
    expect(pickBestVoice(voices, 'us')?.name).toBe('Google US English')
    expect(pickBestVoice(voices, 'uk')?.name).toBe('Daniel')
  })
})

describe('listening playback', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('stops pending playback on exit without trying a fallback voice', async () => {
    const pause = vi.fn()
    vi.stubGlobal('Audio', class {
      pause = pause
      play() { return new Promise<void>(() => {}) }
    })
    const controller = new AbortController()
    const pending = playListeningWord({ expression: 'settlement' }, 'uk', controller.signal)
    controller.abort()
    await expect(pending).resolves.toBe(false)
    expect(pause).toHaveBeenCalled()
  })

  it('waits for a real synthesis start after recorded audio fails', async () => {
    vi.stubGlobal('Audio', class {
      pause() {}
      play() { return Promise.reject(new Error('offline')) }
    })
    vi.stubGlobal('SpeechSynthesisUtterance', EventTarget)
    const speak = vi.fn<(utterance: SpeechSynthesisUtterance) => void>()
    vi.stubGlobal('speechSynthesis', { getVoices: () => [voice({})], cancel: vi.fn(), speak })
    const controller = new AbortController()
    const pending = playListeningWord({ expression: 'settlement' }, 'us', controller.signal)
    await vi.waitFor(() => expect(speak).toHaveBeenCalledTimes(1))
    const utterance = speak.mock.calls[0][0]
    utterance.dispatchEvent(new Event('start'))
    await expect(pending).resolves.toBe(true)
    controller.abort()
  })
})
