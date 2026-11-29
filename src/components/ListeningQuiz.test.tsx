import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { handcraftedSeedWords } from '../data/seedVocabulary'
import { hydrateWord, type ReviewAttempt } from '../domain/types'
import { clearDatabase, getDatabase } from '../lib/db'
import { deriveLearningEvidence } from '../lib/learningEvidence'
import { playListeningWord } from '../lib/speech'
import { ListeningQuiz } from './ListeningQuiz'

vi.mock('../lib/speech', () => ({ playListeningWord: vi.fn() }))
const word = hydrateWord({ ...handcraftedSeedWords[0], id: 's1', expression: 'settlement', zhGloss: '结算', acceptedZhAnswers: [] }, ['finance'])
const other = { ...word, id: 's2', zhGloss: '和解；协议' }
const day = 86_400_000
const now = new Date('2026-11-29T10:00:00Z')
const attempt: ReviewAttempt = {
  id: 'written', itemId: word.id, trackId: 's1:receptive', trackType: 'receptive',
  reviewedAt: new Date(+now - day).toISOString(), evidenceVersion: 1, correctness: 'correct',
  matchKind: 'exact', evaluationSource: 'rules', hintLevel: 0, retryCount: 0,
  promptType: 'receptive', answer: '结算', responseMs: 1000, rating: 'good',
}
function mount(records = [attempt], date = now) {
  const items = [word, other]
  const evidence = new Map(items.map(item => [item.id, deriveLearningEvidence(item, [], records, date)]))
  return render(<ListeningQuiz items={items} evidence={evidence} attempts={records} now={date} accent="uk" onExit={() => {}} />)
}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  await clearDatabase()
  vi.mocked(playListeningWord).mockReset().mockResolvedValue(true)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

it('hides the word, counts only successful playback and accepts another sense; retests with the other accent after a week', async () => {
  const user = userEvent.setup()
  mount()
  expect(await screen.findByText('第 1 / 1 题')).toBeVisible()
  expect(screen.queryByText('settlement')).toBeNull()
  const submit = screen.getByRole('button', { name: '提交答案' })
  vi.mocked(playListeningWord).mockResolvedValueOnce(false)
  await user.click(screen.getByRole('button', { name: '播放发音' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('播放失败')
  expect(screen.getByRole('button', { name: '没听出来，揭晓答案' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '播放发音' }))
  await user.click(screen.getByRole('button', { name: '再听一次' }))
  await user.type(screen.getByRole('textbox'), '协议')
  await user.click(submit)
  expect(await screen.findByText('重播后听懂')).toBeVisible()
  const db = await getDatabase()
  const [saved] = await db.getAll('listeningAttempts')
  expect(saved).toMatchObject({ expression: 'settlement', plays: 2, outcome: 'replayed', accent: 'uk' })
  expect(await db.count('attempts')).toBe(0)
  cleanup()
  const date = Date.parse(saved.reviewedAt)
  mount([attempt], new Date(date + 7 * day - 1))
  expect(await screen.findByText('暂无可测词')).toBeVisible()
  cleanup()
  mount([attempt], new Date(date + 7 * day))
  vi.setSystemTime(date + 7 * day)
  await user.click(await screen.findByRole('button', { name: '播放发音' }))
  expect(vi.mocked(playListeningWord).mock.lastCall?.[1]).toBe('us')
  await user.click(screen.getByRole('button', { name: '没听出来，揭晓答案' }))
  await waitFor(async () => expect(await db.count('listeningAttempts')).toBe(2))
  await user.click(screen.getByRole('button', { name: '查看本轮结果' }))
  expect(screen.getByRole('heading', { name: '本轮结果' })).toBeVisible()
})

it.each([['结算', '首次听懂'], ['飞机', '答案未匹配']])('grades the first playback response %s', async (answer, label) => {
  const user = userEvent.setup()
  mount()
  await user.click(await screen.findByRole('button', { name: '播放发音' }))
  await user.type(screen.getByRole('textbox'), answer)
  await user.click(screen.getByRole('button', { name: '提交答案' }))
  expect(await screen.findByRole('heading', { name: label })).toBeVisible()
})
it('excludes fresh written practice across senses and prompted recall', async () => {
  mount([attempt, { ...attempt, id: 'recent', itemId: other.id, reviewedAt: now.toISOString() }])
  expect(await screen.findByText('暂无可测词')).toBeVisible()
  cleanup()
  mount([{ ...attempt, hintLevel: 1 }])
  expect(await screen.findByText('暂无可测词')).toBeVisible()
})
