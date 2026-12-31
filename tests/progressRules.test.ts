import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, type Ref } from 'vue'
import { PHRASE_MASTERY, UNLOCK_WINDOW, useProgress } from '../app/composables/useProgress'
import { PHRASE_TIERS } from '../app/utils/abbreviations'
import { KOCH_ORDER, TOTAL_LESSONS } from '../app/utils/morse'

/**
 * How progress is earned: lesson unlocks, streaks, XP, phrase tiers and free
 * play. It is stored only in the user's browser, so a wrong rule here loses
 * something nobody can give back. Saving and restoring is covered in the real
 * app by the browser tests.
 */

let shared: Map<string, Ref<unknown>>

beforeEach(() => {
  shared = new Map()
  // The two Nuxt auto-imports the composable needs. `useState` hands out one
  // shared ref per key, as Nuxt does.
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useState', (key: string, init: () => unknown) => {
    if (!shared.has(key)) shared.set(key, ref(init()))
    return shared.get(key)
  })
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 5, 10, 12))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type Progress = ReturnType<typeof useProgress>

/** `wrong` misses first, then correct answers up to `total` */
function answer(p: Progress, total: number, wrong = 0) {
  for (let i = 0; i < total; i++) p.recordCharAnswer('K', i >= wrong)
}

function master(p: Progress, abbr: string) {
  for (let i = 0; i < PHRASE_MASTERY; i++) p.recordPhraseAnswer(abbr, true)
}

describe('unlocking the next Koch character', () => {
  it('needs a full window of answers, however good they are', () => {
    const p = useProgress()
    answer(p, UNLOCK_WINDOW - 1)
    expect(p.canAdvance.value).toBe(false)
    answer(p, 1)
    expect(p.canAdvance.value).toBe(true)
  })

  it('opens at exactly 90 % and not one answer below', () => {
    const p = useProgress()
    answer(p, 30, 4)
    expect(p.canAdvance.value).toBe(false)
    p.resetProgress()
    answer(p, 30, 3)
    expect(p.canAdvance.value).toBe(true)
  })

  it('judges only the most recent answers, so a bad start is forgotten', () => {
    const p = useProgress()
    answer(p, 20, 20)
    answer(p, UNLOCK_WINDOW)
    expect(p.progress.value.koch.window).toHaveLength(UNLOCK_WINDOW)
    expect(p.canAdvance.value).toBe(true)
  })

  it('adds one character, starts a fresh window and pays the bonus', () => {
    const p = useProgress()
    expect(p.unlockedChars.value).toEqual(KOCH_ORDER.slice(0, 2))
    answer(p, UNLOCK_WINDOW)
    p.advanceLesson()
    expect(p.progress.value.koch).toEqual({ lesson: 2, window: [], attemptsInLesson: 0 })
    expect(p.unlockedChars.value).toEqual(KOCH_ORDER.slice(0, 3))
    expect(p.progress.value.xp).toBe(100)
    expect(p.canAdvance.value).toBe(false)
  })

  it('refuses to advance before the lesson is earned', () => {
    const p = useProgress()
    answer(p, 5)
    p.advanceLesson()
    expect(p.progress.value.koch.lesson).toBe(1)
    expect(p.progress.value.koch.window).toHaveLength(5)
    expect(p.progress.value.xp).toBe(0)
  })

  it('reaches every character and then stops', () => {
    const p = useProgress()
    for (let i = 0; i < TOTAL_LESSONS + 3; i++) {
      answer(p, UNLOCK_WINDOW)
      p.advanceLesson()
    }
    expect(p.unlockedChars.value).toEqual([...KOCH_ORDER])
    expect(p.kochComplete.value).toBe(true)
    expect(p.canAdvance.value).toBe(false)
  })
})

describe('daily streak and history', () => {
  const noon = (day: number) => vi.setSystemTime(new Date(2026, 5, day, 12))

  it('counts a day once, grows on the next day and restarts after a missed one', () => {
    const p = useProgress()
    noon(10)
    p.addXp(10)
    p.addXp(10)
    expect(p.progress.value.streakDays).toBe(1)
    noon(11)
    p.addXp(10)
    expect(p.progress.value.streakDays).toBe(2)
    noon(13)
    p.addXp(10)
    expect(p.progress.value.streakDays).toBe(1)
  })

  it('keeps each day\'s answers and XP apart', () => {
    const p = useProgress()
    noon(10)
    answer(p, 4, 1)
    p.addXp(30)
    noon(11)
    answer(p, 2)
    p.addXp(20)
    expect(Object.values(p.progress.value.history)).toEqual([
      { answers: 4, correct: 3, xp: 30 },
      { answers: 2, correct: 2, xp: 20 }
    ])
  })
})

describe('XP levels', () => {
  it('level n starts at (n − 1)² × 100 XP', () => {
    const p = useProgress()
    expect(p.level.value).toBe(1)
    p.addXp(99)
    expect([p.level.value, p.levelProgress.value, p.xpToNextLevel.value]).toEqual([1, 99, 1])
    p.addXp(1)
    expect([p.level.value, p.levelProgress.value, p.xpToNextLevel.value]).toEqual([2, 0, 300])
    p.addXp(300)
    expect(p.level.value).toBe(3)
  })
})

describe('phrase mastery and tiers', () => {
  const first = PHRASE_TIERS[0]!.items
  const enough = Math.ceil(first.length * 0.8)

  it('a phrase is mastered by consecutive correct answers; a miss starts it over', () => {
    const p = useProgress()
    const abbr = first[0]!.abbr
    p.recordPhraseAnswer(abbr, true)
    p.recordPhraseAnswer(abbr, true)
    p.recordPhraseAnswer(abbr, false)
    p.recordPhraseAnswer(abbr, true)
    expect(p.masteredPhrases.value).toEqual([])
    p.recordPhraseAnswer(abbr, true)
    p.recordPhraseAnswer(abbr, true)
    expect(p.masteredPhrases.value).toEqual([abbr])
  })

  it('the next tier opens at 80 % mastered and stays open after a miss', () => {
    const p = useProgress()
    for (const item of first.slice(0, enough - 1)) master(p, item.abbr)
    expect(p.unlockedTierCount.value).toBe(1)
    master(p, first[enough - 1]!.abbr)
    expect(p.unlockedTierCount.value).toBe(2)
    p.recordPhraseAnswer(first[0]!.abbr, false)
    expect(p.unlockedTierCount.value).toBe(2)
  })
})

describe('free play', () => {
  it('opens everything without touching the lesson, and turning it off restores it exactly', () => {
    const p = useProgress()
    answer(p, 12, 2)
    const lesson = JSON.stringify(p.progress.value.koch)

    p.freePlay.value = true
    expect(p.unlockedChars.value).toEqual([...KOCH_ORDER])
    expect(p.unlockedTierCount.value).toBe(PHRASE_TIERS.length)
    answer(p, UNLOCK_WINDOW)
    expect(p.canAdvance.value).toBe(false)
    p.advanceLesson()

    p.freePlay.value = false
    expect(JSON.stringify(p.progress.value.koch)).toBe(lesson)
    expect(p.unlockedChars.value).toEqual(KOCH_ORDER.slice(0, 2))
    expect(p.unlockedTierCount.value).toBe(1)
  })

  it('answers still count towards lifetime stats', () => {
    const p = useProgress()
    p.freePlay.value = true
    answer(p, 10, 1)
    expect(p.progress.value.chars.K).toEqual({ seen: 10, correct: 9 })
    expect(p.lifetimeAccuracy.value).toBe(90)
  })
})

describe('resets', () => {
  it('resetting progress keeps the settings, and the other way round', () => {
    const p = useProgress()
    p.progress.value.settings.myCall = 'W1AW'
    answer(p, 3)
    p.addXp(50)
    p.resetSettings()
    expect(p.progress.value.settings.myCall).toBe('N0CALL')
    expect([p.progress.value.xp, p.progress.value.totalAnswers]).toEqual([50, 3])

    p.progress.value.settings.myCall = 'W1AW'
    p.resetProgress()
    expect([p.progress.value.xp, p.progress.value.totalAnswers]).toEqual([0, 0])
    expect(p.progress.value.settings.myCall).toBe('W1AW')
  })
})
