import { useEffect, useRef, useState } from 'react'
import { getDatabaseSession } from '../lib/db'
import { listeningLabels, listeningQuestions, matchesListeningMeaning, type ListeningAttempt, type ListeningInputs } from '../lib/listening'
import { playListeningWord } from '../lib/speech'

export function ListeningQuiz(props: ListeningInputs & { onExit: () => void }) {
  const [inputs] = useState<ListeningInputs>(() => props)
  const [database] = useState(getDatabaseSession)
  const [round, setRound] = useState<ReturnType<typeof listeningQuestions>>()
  const [history, setHistory] = useState<ListeningAttempt[]>([])
  const [loadKey, setLoadKey] = useState(0)
  const [results, setResults] = useState<ListeningAttempt[]>([])
  const [index, setIndex] = useState(0)
  const [plays, setPlays] = useState(0)
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const playback = useRef<AbortController | null>(null)
  const question = round?.[index]
  const result = results[index]
  useEffect(() => {
    let active = true
    async function load() {
      const tx = await database.transaction(['listeningAttempts'], 'readonly')
      const records = await tx.store.getAll()
      if (active) {
        setHistory(records.sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt)))
        setRound(listeningQuestions(inputs, records))
      }
    }
    void load().catch(() => { if (active) setError('听力记录读取失败，请重试。') })
    return () => { active = false; playback.current?.abort() }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry the same database read when the learner requests it.
  }, [inputs, database, loadKey])

  async function play() {
    if (!question || lock.current || result) return
    lock.current = true
    playback.current?.abort()
    const controller = new AbortController()
    playback.current = controller
    setBusy(true)
    setError('')
    try {
      const started = await playListeningWord(question.word, question.accent, controller.signal)
      if (controller.signal.aborted) return
      if (started) setPlays(count => count + 1)
      else setError('播放失败，请重试或检查设备声音。')
    } catch {
      if (!controller.signal.aborted) setError('播放失败，请重试或检查设备声音。')
    } finally { lock.current = false; setBusy(false) }
  }

  async function submit(reveal: boolean) {
    if (!question || result || !plays || lock.current || (!reveal && !answer.trim())) return
    lock.current = true
    setBusy(true)
    setError('')
    playback.current?.abort()
    const outcome = reveal ? 'revealed' : !matchesListeningMeaning(question.entry, answer) ? 'unmatched'
      : plays === 1 ? 'first' : 'replayed'
    const record: ListeningAttempt = {
      id: crypto.randomUUID(), key: question.entry.key, expression: question.entry.expression,
      reviewedAt: new Date().toISOString(), plays, accent: question.accent, outcome, answer: reveal ? '' : answer.trim(),
    }
    try {
      const tx = await database.transaction(['listeningAttempts'], 'readwrite')
      await tx.store.add(record)
      await tx.done
      setResults(previous => [...previous, record])
    } catch {
      setError('作答未保存，请重试。')
    } finally { lock.current = false; setBusy(false) }
  }

  return <section className="panel listening-quiz" aria-labelledby="listening-title">
    <div className="panel-heading">
      <h1 id="listening-title">听音辨义</h1>
      <button type="button" className="secondary-button" onClick={props.onExit}>返回今日</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!round && (error
      ? <button type="button" className="secondary-button" onClick={() => { setError(''); setLoadKey(n => n + 1) }}>重新读取</button>
      : <p role="status">正在准备听力题…</p>)}
    {round && !question && <>
      <h2>{round.length ? '本轮结果' : '暂无可测词'}</h2>
      {!round.length && <p>无提示看词答对后，间隔 24 小时可抽测。已测的词满 7 天可换口音复测。</p>}
      {(round.length > 0 || history.length > 0) && <>
        <h3>{round.length ? '本轮作答' : '最近听力记录'}</h3>
        <ul>{(round.length ? results : history.slice(0, 10)).map(row => <li key={row.id}>
          <strong lang="en">{row.expression}</strong> · {listeningLabels[row.outcome]} · {new Date(row.reviewedAt).toLocaleDateString('zh-CN')}
        </li>)}</ul>
        {round.length > 0 && <p>本轮已逐题保存。7 天后可回来换口音复测。</p>}
      </>}
    </>}
    {question && <>
      <p className="quiet-copy">第 {index + 1} / {round!.length} 题</p>
      {result ? <div aria-live="polite">
        <h2>{listeningLabels[result.outcome]}</h2>
        <p><strong lang="en">{question.entry.expression}</strong> · {[...new Set(question.entry.senses.map(s => s.zhGloss))].join(' / ')}</p>
        {result.answer && <p>你的回答：{result.answer}</p>}
        {question.previous && <p>上次测验：{listeningLabels[question.previous.outcome]}</p>}
        <button type="button" className="primary-button" onClick={() => {
          setAnswer(''); setPlays(0); setIndex(n => n + 1)
        }}>{index + 1 === round!.length ? '查看本轮结果' : '下一题'}</button>
      </div> : <form onSubmit={event => { event.preventDefault(); void submit(false) }}>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void play()}>
          {plays ? '再听一次' : '播放发音'}
        </button>
        <label className="text-setting"><span>写下你听到的词的一个中文意思</span>
          <input value={answer} disabled={busy} autoComplete="off" onChange={e => setAnswer(e.target.value)} />
        </label>
        <div className="backup-actions">
          <button type="submit" className="primary-button" disabled={!plays || !answer.trim() || busy}>提交答案</button>
          <button type="button" className="secondary-button" disabled={!plays || busy} onClick={() => void submit(true)}>没听出来，揭晓答案</button>
        </div>
      </form>}
    </>}
    <p className="quiet-copy">听力记录仅保存在当前浏览器，单独统计，不参与云同步和学习备份。</p>
  </section>
}
