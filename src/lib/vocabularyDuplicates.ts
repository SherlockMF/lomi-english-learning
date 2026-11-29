import { ALL_VOCABULARY_LISTS } from '../data/vocabularyLists'
import type { LearningTrack, Word, WordListItem } from '../domain/types'
import { getDatabaseSession } from './db'
import { dictionarySenseKey } from './wordSenses'
import { expressionKey, uniqueStrings } from './text'

function duplicateKey(word: Word) {
  const meaning = expressionKey(word.zhGloss || word.enDefinition)
  return meaning && JSON.stringify([expressionKey(word.expression), meaning])
}

// Prefer stable built-in IDs when the vocabulary pack is refreshed.
function sourceOrder(word: Word) {
  return word.source === 'seed' ? 0 : word.source === 'dictionary' ? 1 : 2
}

function uniqueObjects<T>(values: T[], key: (value: T) => string) {
  return [...new Map(values.map(value => [key(value), value])).values()]
}

export function findVocabularyCopies<T extends Word>(items: T[]) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = duplicateKey(item)
    if (!key) continue
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return [...groups.values()].filter(group => group.length > 1 && group.some(item => item.source !== 'seed'))
    .map(group => group.sort((a, b) => sourceOrder(a) - sourceOrder(b)
      || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)))
}

function combineWord(keep: Word, copy: Word): Word {
  return {
    ...keep, mergedWordIds: uniqueStrings([...(keep.mergedWordIds ?? []), copy.id, ...(copy.mergedWordIds ?? [])]),
    mergedSenseKeys: uniqueStrings([...(keep.mergedSenseKeys ?? []), ...(copy.mergedSenseKeys ?? []), copy.senseKey,
      dictionarySenseKey({ partOfSpeech: copy.partOfSpeech, zhGloss: copy.zhGloss, definition: copy.enDefinition, synonyms: [] }),
    ]).filter(key => key !== keep.senseKey), updatedAt: new Date().toISOString(), contentEdited: true,
    status: keep.status === 'active' || copy.status === 'active' ? 'active' : 'paused',
    knownAt: keep.knownAt ?? copy.knownAt, priority: Math.min(keep.priority, copy.priority),
    vocabularyLevel: keep.vocabularyLevel ?? copy.vocabularyLevel, enDefinition: keep.enDefinition || copy.enDefinition,
    partOfSpeech: keep.partOfSpeech || copy.partOfSpeech, zhGloss: keep.zhGloss || copy.zhGloss,
    ipaUk: keep.ipaUk || copy.ipaUk, ipaUs: keep.ipaUs || copy.ipaUs, audioUk: keep.audioUk || copy.audioUk, audioUs: keep.audioUs || copy.audioUs,
    acceptedZhAnswers: uniqueStrings([...keep.acceptedZhAnswers, ...copy.acceptedZhAnswers]),
    acceptedEnVariants: uniqueStrings([...keep.acceptedEnVariants, ...copy.acceptedEnVariants]),
    collocations: uniqueStrings([...keep.collocations, ...copy.collocations]), synonyms: uniqueStrings([...(keep.synonyms ?? []), ...(copy.synonyms ?? [])]),
    antonyms: uniqueStrings([...(keep.antonyms ?? []), ...(copy.antonyms ?? [])]),
    examples: uniqueObjects([...keep.examples, ...copy.examples], ex => JSON.stringify([ex.en, ex.zh])),
    usagePrompts: uniqueObjects([...copy.usagePrompts, ...keep.usagePrompts], prompt => prompt.id),
  }
}

export async function mergeVocabularyCopies(expectedKeep: Word, expectedCopy: Word) {
  const tx = await getDatabaseSession().transaction(['words', 'vocabularyLists', 'wordListItems', 'tracks', 'attempts'], 'readwrite')
  const words = tx.objectStore('words')
  const memberships = tx.objectStore('wordListItems')
  const tracks = tx.objectStore('tracks')
  const attempts = tx.objectStore('attempts')
  const [keep, copy] = await Promise.all([words.get(expectedKeep.id), words.get(expectedCopy.id)])
  const unchanged = (actual: Word, expected: Word) => actual.updatedAt === expected.updatedAt
    && actual.enDefinition === expected.enDefinition && actual.partOfSpeech === expected.partOfSpeech
    && duplicateKey(actual) === duplicateKey(expected)
  if (!keep || !copy || keep.id === copy.id || copy.source === 'seed' || !duplicateKey(keep)
    || duplicateKey(keep) !== duplicateKey(copy) || !unchanged(keep, expectedKeep) || !unchanged(copy, expectedCopy)) {
    throw new Error('词条已发生变化，请重新检查重复词条。')
  }
  const [keepLists, copyLists, keepTracks, copyTracks, history] = await Promise.all([
    memberships.index('by-word').getAll(keep.id), memberships.index('by-word').getAll(copy.id),
    tracks.index('by-item').getAll(keep.id), tracks.index('by-item').getAll(copy.id), attempts.index('by-item').getAll(copy.id),
  ])
  const targetTracks = new Map(keepTracks.map(track => [track.type, track]))
  const changedTracks = new Map<string, LearningTrack>()
  const incomingTracks = await Promise.all(copyTracks.map(async source => {
    const canonicalId = `${keep.id}:${source.type}`
    const occupied = !targetTracks.has(source.type) && await tracks.getKey(canonicalId)
    return { source, availableId: occupied ? `${canonicalId}:${crypto.randomUUID()}` : canonicalId }
  }))
  for (const { source, availableId } of incomingTracks) {
    const target = targetTracks.get(source.type)
    const id = target?.id ?? availableId
    const newer = !target || (source.lastReview ?? '') > (target.lastReview ?? '')
      || (source.lastReview === target.lastReview && source.reps > target.reps) ? source : target
    const merged = { ...newer, itemId: keep.id, id, unlocked: source.unlocked || !!target?.unlocked,
      reps: source.reps + (target?.reps ?? 0), lapses: source.lapses + (target?.lapses ?? 0) }
    targetTracks.set(source.type, merged)
    changedTracks.set(id, merged)
  }
  const movedHistory = history.map(attempt => {
    const target = targetTracks.get(attempt.trackType)
    if (!target) throw new Error('学习记录缺少对应轨道，已保留两个词条。')
    return { ...attempt, itemId: keep.id, trackId: target.id, ...(attempt.trackBefore
      ? { trackBefore: { ...attempt.trackBefore, itemId: keep.id, id: target.id } } : {}) }
  })
  const targetLists = new Map(keepLists.map(link => [link.listId, link]))
  const changedLists = new Map<string, WordListItem>()
  const removedLinks = []
  const incoming = await Promise.all(copyLists.map(async source => {
    const list = ALL_VOCABULARY_LISTS.find(entry => entry.id === source.listId)
      ?? await tx.objectStore('vocabularyLists').get(source.listId)
    const canonicalId = `membership-${keep.id}-${list?.slug ?? source.listId}`
    const collision = !targetLists.has(source.listId) && canonicalId !== source.id && await memberships.get(canonicalId)
    return { source, id: collision ? crypto.randomUUID() : canonicalId }
  }))
  for (const { source, id } of incoming) {
    const target = targetLists.get(source.listId)
    const merged = target ? { ...target, priority: Math.min(target.priority, source.priority),
      subcategory: target.subcategory || source.subcategory }
      : { ...source, id, wordId: keep.id }
    if (source.id !== merged.id) removedLinks.push(source.id)
    targetLists.set(source.listId, merged)
    changedLists.set(merged.id, merged)
  }
  try {
    await Promise.all([
      words.put(combineWord(keep, copy)), words.delete(copy.id),
      ...[...changedTracks.values()].map(track => tracks.put(track)), ...copyTracks.map(track => tracks.delete(track.id)),
      ...movedHistory.map(attempt => attempts.put(attempt)),
      ...[...changedLists.values()].map(link => memberships.put(link)), ...removedLinks.map(id => memberships.delete(id)),
    ])
    await tx.done
  } catch (error) {
    try { tx.abort() } catch { /* A failed IndexedDB request already aborted this transaction. */ }
    await tx.done.catch(() => undefined)
    throw error
  }
}
