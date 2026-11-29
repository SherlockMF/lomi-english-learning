import { useMemo, useState } from 'react'
import type { VocabularyItem } from '../domain/types'
import type { LearningEvidence } from '../lib/learningEvidence'
import { normalizePartOfSpeech } from '../lib/youdao'
import { findVocabularyCopies } from '../lib/vocabularyDuplicates'

interface Props {
  items: VocabularyItem[]
  evidence: ReadonlyMap<string, LearningEvidence>
  onMerge: (keep: VocabularyItem, copy: VocabularyItem) => Promise<void>
}

function compatibleGroups(items: VocabularyItem[]) {
  const parts = items.map(item => normalizePartOfSpeech(item.partOfSpeech))
  const known = [...new Set(parts.filter(part => part !== 'expression'))]
  if (known.length <= 1) return [items]
  return known.map(part => items.filter((_, i) => parts[i] === part || parts[i] === 'expression'))
}

export function VocabularyDuplicates({ items, evidence, onMerge }: Props) {
  const [open, setOpen] = useState(false)
  const [dismissed, setDismissed] = useState<string[]>([])
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const groups = useMemo(() => open ? findVocabularyCopies(items)
    .flatMap(compatibleGroups)
    .map(group => {
      const members = group.filter(item => !dismissed.includes(item.id))
      const seeds = members.filter(item => item.source === 'seed')
      const options = seeds.length ? seeds : members
      const key = JSON.stringify(group.map(item => item.id))
      const keep = options.find(item => item.id === choices[key]) ?? options[0]
      return { key, keep, options, copies: members.filter(item => item.source !== 'seed' && item !== keep) }
    })
    .filter(group => group.copies.length) : [], [open, items, dismissed, choices])

  async function merge(keep: VocabularyItem, copy: VocabularyItem) {
    setBusy(true)
    try {
      await onMerge(keep, copy)
      setNotice(`已合并 ${keep.expression}，学习记录和词库归属已保留。`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '合并未完成，请重新检查。')
    } finally {
      setBusy(false)
    }
  }

  function description(item: VocabularyItem) {
    const stage = evidence.get(item.id)?.label ?? '未开始'
    return <><strong>{item.expression}</strong> · {item.partOfSpeech} · {item.zhGloss}
      {item.enDefinition && <span> · {item.enDefinition}</span>} · {stage}{item.knownAt ? ' · 已会' : item.status === 'paused' ? ' · 已暂停' : ''}</>
  }

  return <section className="panel study-library" aria-label="重复词条">
    <div className="study-library-heading"><h2>词库去重</h2><button type="button" className="secondary-button"
      aria-expanded={open} disabled={busy} onClick={() => { setOpen(!open); setDismissed([]); setChoices({}); setNotice('') }}>
      {open ? '收起检查结果' : '检查重复'}</button></div>
    {open && <>
      <p role="status">{groups.length ? `发现 ${groups.length} 组疑似重复` : dismissed.length ? '本次检查已处理完毕。' : '未发现重复词条。'}</p>
      {groups.map(({ key, keep, options, copies }) => <div className="duplicate-group" key={key}>
        {options.length > 1 && <label>选择保留的词条 <select disabled={busy} value={keep.id}
          onChange={event => setChoices(previous => ({ ...previous, [key]: event.target.value }))}>
          {options.map((option, index) => <option key={option.id} value={option.id}>{index + 1}. {option.expression} · {option.partOfSpeech} · {option.enDefinition || option.zhGloss}</option>)}
        </select></label>}
        <p>保留词条 · {description(keep)}</p>
        {copies.map(copy => <div key={copy.id}>
          <p>待合并词条 · {description(copy)}</p>
          <div className="dialog-actions"><button type="button" className="secondary-button" disabled={busy}
            onClick={() => setDismissed(ids => [...ids, copy.id])}>本次分别保留</button>
            <button type="button" className="primary-button" disabled={busy} onClick={() => void merge(keep, copy)}>确认合并</button></div>
        </div>)}
      </div>)}
      {notice && <p role="status">{notice}</p>}
    </>}
  </section>
}
