import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DailyPlan } from '../lib/scheduler'
import type { LearningStats } from '../lib/learningStats'
import { TodayView } from './TodayView'

afterEach(cleanup)

it('renders the actual plan counts and elapsed time without a time limit', () => {
  const plan = {
    tasks: [], cycleDay: 1, localDate: '2026-09-10', dailyMinutes: 20, usedMs: 900_000,
    remainingMs: 300_000, estimatedMinutes: 2.75, newItemCount: 0,
    reviewItemCount: 2, reviewTaskCount: 1, usageTaskCount: 1, totalTasks: 2,
    introducedToday: 5, remainingNewItems: 0, overflowDueCount: 4,
    reasons: ['今日新表达上限已用完。'],
  } satisfies DailyPlan
  const stats = {
    evidenceByItemId: new Map(), introducedToday: 5, practicedItems: 8,
    taskCount: 12, attemptCount: 15, activeMs: 900_000, recallCount: 3,
    retainedCount: 1, applicationCount: 2, delayedRecall: { total: 0, correct: 0, rate: null },
  } satisfies LearningStats
  render(<TodayView now={new Date('2026-09-10T10:00:00Z')} plan={plan} stats={stats}
    tracks={[]} mapProgress={{ started: 8, usable: 3, total: 100 }} recentWords={[]}
    onStart={vi.fn()} />)
  expect(screen.getByText('今日学习计划')).toBeInTheDocument()
  expect(screen.getByLabelText('预计 2.75 分钟，共 2 道练习')).toBeInTheDocument()
  expect(screen.getByText('今日已学习 15 分钟 · 按自己的节奏完成')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /继续学习 5 分钟/ })).not.toBeInTheDocument()
  expect(screen.getByText('今日新表达上限已用完。')).toBeInTheDocument()
  expect(screen.getByText('仍有 4 道到期练习未安排')).toBeInTheDocument()
  expect(screen.queryByText(/谨慎增加/)).not.toBeInTheDocument()
})

it('shows the remaining review count and keeps the review-day completion visible', () => {
  const plan: DailyPlan = {
    tasks: [], cycleDay: 4, localDate: '2026-09-10', dailyMinutes: 20, usedMs: 0,
    remainingMs: 0, estimatedMinutes: 1.5, newItemCount: 0, reviewItemCount: 2, reviewTaskCount: 2,
    usageTaskCount: 0, totalTasks: 2, introducedToday: 0, remainingNewItems: 0, overflowDueCount: 0, reasons: [],
  }
  const props = { now: new Date(), tracks: [], mapProgress: { started: 2, usable: 2, total: 2 }, recentWords: [],
    onStart: vi.fn(), stats: { evidenceByItemId: new Map(), introducedToday: 0, practicedItems: 2, taskCount: 2,
      attemptCount: 2, activeMs: 0, recallCount: 2, retainedCount: 0, applicationCount: 0,
      delayedRecall: { total: 0, correct: 0, rate: null } } }
  const { rerender } = render(<TodayView {...props} plan={plan} />)
  expect(screen.getByRole('heading', { name: '今日集中复习' })).toBeVisible()
  expect(screen.getByText(/还有 2 个表达待复习/)).toBeVisible()
  expect(screen.getByRole('button', { name: '开始集中复习' })).toBeEnabled()
  rerender(<TodayView {...props} plan={{ ...plan, reviewItemCount: 0, reviewTaskCount: 0, totalTasks: 0 }} />)
  expect(screen.getByText('本轮集中复习已完成，下个学习日开始新一轮。')).toBeVisible()
  expect(screen.queryByRole('button', { name: '再学一组' })).not.toBeInTheDocument()
})
