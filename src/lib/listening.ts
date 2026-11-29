import type { ReviewAttempt, SpeechAccent, VocabularyItem } from '../domain/types'
import { normalizeChinese } from './grading'
import type { LearningEvidence } from './learningEvidence'
import { groupWordsByExpression, type WordEntry } from './wordSenses'

export const LISTENING_WEEK = 7 * 86_400_000
export const listeningLabels = {
  first: '首次听懂', replayed: '重播后听懂', revealed: '已揭晓', unmatched: '答案未匹配',
} as const

export interface ListeningAttempt {
  id: string
  key: string
  expression: string
  reviewedAt: string
  accent: SpeechAccent
  plays: number
  outcome: keyof typeof listeningLabels
  answer: string
}

export interface ListeningInputs {
  items: VocabularyItem[]
  attempts: ReviewAttempt[]
  evidence: ReadonlyMap<string, LearningEvidence>
  accent: SpeechAccent
  now: Date
}

export function listeningQuestions({ items, attempts, evidence, accent, now }: ListeningInputs, history: ListeningAttempt[]) {
  const latest = new Map<string, ListeningAttempt>()
  for (const record of history) {
    if (!latest.has(record.key) || latest.get(record.key)!.reviewedAt < record.reviewedAt) latest.set(record.key, record)
  }
  const recent = new Set(attempts.filter(a => Date.parse(a.reviewedAt) > +now - 86_400_000).map(a => a.itemId))
  return groupWordsByExpression(items).flatMap(entry => {
    const known = entry.senses.find(s => s.status === 'active' && evidence.get(s.id)?.directions.receptive.successAt)
    if (!known || entry.senses.some(s => recent.has(s.id))) return []
    const previous = latest.get(entry.key)
    if (previous && +now - Date.parse(previous.reviewedAt) < LISTENING_WEEK) return []
    const nextAccent: SpeechAccent = previous ? (previous.accent === 'uk' ? 'us' : 'uk') : accent
    return [{ entry, word: known, accent: nextAccent, previous, shuffle: Math.random() }]
  }).sort((a, b) => {
    // Due retests first, with the oldest due word at the front.
    if (a.previous && b.previous) return a.previous.reviewedAt.localeCompare(b.previous.reviewedAt)
    return Number(Boolean(b.previous)) - Number(Boolean(a.previous)) || a.shuffle - b.shuffle
  }).slice(0, 10)
}

export function matchesListeningMeaning(entry: WordEntry, answer: string) {
  const normalized = normalizeChinese(answer)
  return Boolean(normalized) && entry.senses.some(sense =>
    [sense.zhGloss, ...sense.acceptedZhAnswers].some(gloss =>
      [gloss, ...gloss.split(/[；;、，,]/u)].some(part => normalizeChinese(part) === normalized)))
}
