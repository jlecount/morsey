import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, type Ref } from 'vue'
import { PHRASE_MASTERY, UNLOCK_WINDOW, parseProgressJson, useProgress } from '../app/composables/useProgress'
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

describe('practice days are the operator\'s own, wherever they are', () => {
  /** practise at these local times, in this time zone */
  function practise(zone: string, times: [month: number, day: number, hour: number][], saved = {}) {
    vi.stubEnv('TZ', zone)
    const p = useProgress()
    Object.assign(p.progress.value, saved)
    for (const [month, day, hour] of times) {
      vi.setSystemTime(new Date(2026, month - 1, day, hour))
      p.addXp(10)
    }
    return p.progress.value
  }

  afterEach(() => { vi.unstubAllEnvs() })

  it.each([
    ['America/New_York', 18, 21], // the second evening is already the next day in UTC
    ['Asia/Tokyo', 20, 7], // the second morning is still the day before in UTC
    ['UTC', 0, 23]
  ])('%s: two days running is a streak of two, filed under those two days', (zone, first, second) => {
    const p = practise(zone, [[6, 10, first], [6, 11, second]])
    expect(p.streakDays).toBe(2)
    expect(Object.keys(p.history)).toEqual(['2026-06-10', '2026-06-11'])
  })

  it('an evening and the next morning are two days, a morning and that evening are one', () => {
    expect(practise('America/New_York', [[6, 10, 21], [6, 11, 7]]).streakDays).toBe(2)
    shared.clear()
    expect(practise('America/New_York', [[6, 10, 7], [6, 10, 21]]).streakDays).toBe(1)
  })

  it('survives the clocks changing, late in the evening of a 23 and a 25 hour day', () => {
    expect(practise('America/New_York', [[3, 7, 23], [3, 8, 23], [3, 9, 0]]).streakDays).toBe(3)
    shared.clear()
    expect(practise('America/New_York', [[10, 31, 0], [11, 1, 23], [11, 2, 23]]).streakDays).toBe(3)
  })

  it('still ends a streak after a missed day', () => {
    expect(practise('America/New_York', [[6, 10, 21], [6, 12, 21]]).streakDays).toBe(1)
  })

  describe('a streak saved with UTC dates carries on', () => {
    const old = (lastPracticeDay: string) => ({ streakDays: 9, lastPracticeDay, localDays: false })

    it('west of UTC, where the saved day can be tomorrow', () => {
      expect(practise('America/New_York', [[6, 10, 22]], old('2026-06-11')).streakDays).toBe(9)
      shared.clear()
      expect(practise('America/New_York', [[6, 11, 21], [6, 12, 21]], old('2026-06-11')).streakDays).toBe(10)
    })

    it('east of UTC, where it can be a day behind, but only for the first step', () => {
      // practised on the morning of the 10th, saved as the 9th
      const p = practise('Asia/Tokyo', [[6, 11, 20]], old('2026-06-09'))
      expect(p.streakDays).toBe(10)
      vi.setSystemTime(new Date(2026, 5, 13, 20))
      useProgress().addXp(10)
      expect(p.streakDays).toBe(1)
    })

    it('and a backup from before the change is known to hold UTC dates', () => {
      const backup = { xp: 10, koch: { lesson: 1 }, streakDays: 9, lastPracticeDay: '2026-06-09' }
      const r = parseProgressJson(JSON.stringify(backup))
      expect('state' in r && r.state.localDays).toBe(false)
    })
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
