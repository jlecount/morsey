import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { PHRASE_TIERS } from '../../app/utils/abbreviations'
import { KOCH_ORDER, morseTimings, textToSchedule } from '../../app/utils/morse'
import { buildQso } from '../../app/utils/qso'
import { saved, startSite, stopSite, visit } from './site'
import { listen } from './sound'

/** The trainers beyond the first question: every mode, and what happens when you leave in the middle. */

beforeAll(startSite, 30_000)
afterAll(stopSite)

const PROGRESS = 'morsey-progress-v1'
/** far beyond any real speed, so long messages play in a moment */
const FAST = { charWpm: 300, effectiveWpm: 300 }

function progress(settings: Record<string, unknown>, rest: Record<string, unknown> = {}) {
  return { [PROGRESS]: { xp: 0, koch: { lesson: 1, window: [] }, ...rest, settings } }
}
const lesson = (n: number) => ({ koch: { lesson: n, window: [], attemptsInLesson: 0 } })

/** make every random pick the first candidate */
const pickFirst = (page: Page) => page.evaluate(() => { Math.random = () => 0 })
/** leave for Stats, and be there: until then the old page may rightly still be playing */
async function leave(page: Page) {
  await page.locator('header').getByRole('link', { name: 'Stats' }).first().click()
  await page.getByRole('heading', { name: 'Stats', exact: true, level: 1 }).waitFor()
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })

describe.concurrent('leaving in the middle of a question', () => {
  it('Learn: nothing plays after leaving during the replay of a missed character', async () => {
    const { page, problems } = await visit('/learn/')
    const sound = await listen(page)
    await pickFirst(page)
    await button(page, 'Start training').click()
    await sound.tone()
    await page.keyboard.press('m')
    await page.getByText('It was K').waitFor()
    await page.waitForTimeout(400) // the replay has begun
    await leave(page)
    await sound.quiet()
    expect(await sound.heardIn(2500)).toBe(false)
    expect(await problems()).toEqual([])
  })

  it('Learn: Skip after a miss asks one new question, not two', async () => {
    const { page } = await visit('/learn/')
    const sound = await listen(page)
    await pickFirst(page)
    await button(page, 'Start training').click()
    await page.keyboard.press('m')
    await page.getByText('It was K').waitFor()
    await page.waitForTimeout(400)
    await button(page, 'Skip').click()
    await page.getByText('Which character was that?').waitFor()
    expect(await sound.heardIn(2500)).toBe(false)
    await page.getByText('Which character was that?').waitFor()
  })

  it('Learn: changing mode right after an answer cancels the next question', async () => {
    const { page } = await visit('/learn/')
    const sound = await listen(page)
    await pickFirst(page)
    await button(page, 'Start training').click()
    await page.keyboard.press('k')
    await page.getByText('Correct!').waitFor()
    await button(page, 'Copy Groups').click()
    await page.waitForTimeout(200) // the chirp fades
    expect(await sound.heardIn(1500)).toBe(false)
  })

  it('Phrases: nothing plays after leaving during the replay of a missed phrase', async () => {
    const { page } = await visit('/phrases/')
    const sound = await listen(page)
    await pickFirst(page)
    await missPhrase(page)
    await sound.tone()
    await leave(page)
    await sound.quiet()
    expect(await sound.heardIn(3000)).toBe(false)
  })

  it('Send: a finished challenge does not wipe what you key after switching to Free key', async () => {
    const { page } = await visit('/send/', progress({ keyType: 'straight', sendWpm: 20 }))
    await pickFirst(page)
    await button(page, 'See it → key it').click()
    await sendOnStraightKey(page, 'K', 20)
    await page.getByText('Clean fist!').waitFor()
    await button(page, 'Free key').click()
    await sendOnStraightKey(page, 'E', 20)
    await page.waitForTimeout(1200)
    await page.locator('main .min-h-16', { hasText: 'E' }).waitFor()
  })
})

/** the first phrase of the first tier, the one `pickFirst` asks for */
const first = PHRASE_TIERS[0]!.items[0]!

async function missPhrase(page: Page) {
  await button(page, 'Start quiz').click()
  await page.getByText('What did you hear?').waitFor({ timeout: 20_000 })
  const wrong = PHRASE_TIERS[0]!.items.filter(p => p.abbr !== first.abbr)
  for (const p of wrong) {
    const option = page.locator('main .grid button', { hasText: p.meaning })
    if (await option.count()) { await option.first().click(); return }
  }
  throw new Error('no wrong option on screen')
}

/** key a text by hand, on the page's own clock */
async function sendOnStraightKey(page: Page, text: string, wpm: number) {
  // hand keying: letters are committed after 450 ms, words after 1.2 s
  const t = morseTimings(wpm, wpm)
  const { segments } = textToSchedule(text, t)
  let at = 0
  let last = 0
  const presses = segments.map((s, i) => {
    const gap = i ? s.at - last : 0
    last = s.at + s.dur
    at += gap > t.dit * 5 ? 1.35 : gap > t.dit * 2 ? 0.52 : gap
    const down = at
    at += s.dur
    return [down * 1000, at * 1000] as const
  })
  await page.evaluate(list => Promise.all(list.flatMap(([down, up]) => [['keydown', down], ['keyup', up]] as const).map(
    ([type, ms]) => new Promise<void>(done => setTimeout(() => {
      window.dispatchEvent(new KeyboardEvent(type, { code: 'Space', bubbles: true, cancelable: true }))
      done()
    }, ms))
  )), presses)
}

describe.concurrent('Learn', () => {
  it.each([
    ['Copy Groups', 1, 'KKKKK'],
    ['Words', KOCH_ORDER.length - 1, null],
    ['Callsigns', KOCH_ORDER.length - 1, null]
  ])('%s: copy, submit and see the result', async (mode, at, expected) => {
    const { page, problems } = await visit('/learn/', progress(FAST, lesson(at)))
    await page.getByText(`Lesson ${at} /`).or(page.getByText('All characters unlocked')).first().waitFor()
    await pickFirst(page)
    await button(page, mode).click()
    await button(page, /^Play$/).click()
    await button(page, 'Submit').waitFor()
    // a group is known; for the others a wrong guess reveals the answer
    await page.locator('main input').fill(expected ?? 'E')
    await button(page, 'Submit').click()
    if (expected) await page.getByText('+75 XP').waitFor()
    await button(page, 'Next').waitFor()
    const s = await saved(page, PROGRESS)
    expect(s.totalAnswers).toBeGreaterThan(2)
    if (expected) expect(s).toMatchObject({ xp: 75, totalCorrect: 5 })
    expect(await problems()).toEqual([])
  })

  it('Words and Callsigns stay closed until there are characters for them', async () => {
    const { page } = await visit('/learn/')
    expect(await button(page, 'Words').isDisabled()).toBe(true)
    expect(await button(page, 'Callsigns').isDisabled()).toBe(true)
    await button(page, 'Free play').click()
    expect(await button(page, 'Words').isDisabled()).toBe(false)
    expect(await button(page, 'Callsigns').isDisabled()).toBe(false)
  })
})

describe.concurrent('Phrases', () => {
  it('a phrase typed right three times is mastered', async () => {
    const { page, problems } = await visit('/phrases/', progress(FAST, { phraseStreaks: { [first.abbr]: 2 } }))
    await pickFirst(page)
    await button(page, 'Type it').click()
    await button(page, 'Start quiz').click()
    await page.getByText('Type the abbreviation you heard.').waitFor()
    await page.locator('main input').fill(first.abbr.toLowerCase())
    await page.keyboard.press('Enter')
    await page.getByText(`${first.abbr} mastered`).waitFor()
    expect(await saved(page, PROGRESS)).toMatchObject({ phraseStreaks: { [first.abbr]: 3 }, totalCorrect: 1 })
    expect(await problems()).toEqual([])
  })

  it('a miss shows the answer, resets the streak and goes on to the next phrase', async () => {
    const { page } = await visit('/phrases/', progress(FAST, { phraseStreaks: { [first.abbr]: 2 } }))
    await pickFirst(page)
    await missPhrase(page)
    await page.waitForFunction(([k, abbr]) => JSON.parse(localStorage.getItem(k!)!).phraseStreaks[abbr!] === 0, [PROGRESS, first.abbr])
    await page.getByText('What did you hear?').waitFor()
  })

  it('a locked tier cannot be opened, an earned one can', async () => {
    const { page } = await visit('/phrases/', progress(FAST, { tierHighWater: 2 }))
    const open = (n: number) => page.getByText(new RegExp(`study list — ${PHRASE_TIERS[n]!.name}`, 'i'))
    const tier = (n: number) => page.locator('main button', { hasText: PHRASE_TIERS[n]!.name }).first()
    await open(1).waitFor() // the newest one open is where you start
    await tier(2).click()
    expect(await open(1).isVisible()).toBe(true)
    await tier(0).click()
    await open(0).waitFor()
  })
})

describe.concurrent('Send', () => {
  it('"Hear it" plays the target, hides it, and accepts it keyed back', async () => {
    const { page, problems } = await visit('/send/', progress({ keyType: 'straight', sendWpm: 20 }))
    const sound = await listen(page)
    await pickFirst(page)
    await button(page, 'Hear it → key it').click()
    await sound.tone()
    await page.getByText('Key back what you hear').waitFor()
    await page.waitForTimeout(900)
    await sendOnStraightKey(page, 'K', 20)
    await page.getByText('Clean fist! +30 XP').waitFor()
    expect(await problems()).toEqual([])
  })

  it('a wrong letter is marked wrong and earns nothing', async () => {
    const { page } = await visit('/send/', progress({ keyType: 'straight', sendWpm: 20 }))
    await pickFirst(page)
    await button(page, 'See it → key it').click()
    await sendOnStraightKey(page, 'E', 20)
    await page.getByText('next one coming').waitFor()
    expect((await saved(page, PROGRESS)).xp).toBe(0)
  })

  it('the on-screen key works too', async () => {
    const { page } = await visit('/send/', progress({ keyType: 'straight', sendWpm: 20 }))
    const sound = await listen(page)
    const key = button(page, /^Key$/)
    await key.hover()
    await page.mouse.down()
    await sound.tone()
    await page.mouse.up()
    await sound.quiet()
  })

  it('leaving the page with the key held down silences the tone', async () => {
    const { page } = await visit('/send/', progress({ keyType: 'straight', sendWpm: 20 }))
    const sound = await listen(page)
    await page.keyboard.down('Space')
    await sound.tone()
    await leave(page)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await sound.quiet()
    expect(await sound.heardIn(800)).toBe(false)
  })
})

describe.concurrent('QSO', () => {
  /** the contact `pickFirst` produces */
  function script() {
    const random = Math.random
    Math.random = () => 0
    try { return buildQso('K1T', 'AL') } finally { Math.random = random }
  }

  it('a whole contact, copied and keyed', async () => {
    const { page, problems } = await visit('/qso/', progress({ ...FAST, keyType: 'straight', sendWpm: 25, myCall: 'k1t', myName: 'al' }))
    await pickFirst(page)
    const qso = script()
    await button(page, /answer one/).click()

    const copy = async (values: string[]) => {
      await button(page, 'Check copy').waitFor()
      for (const [i, v] of values.entries()) await page.locator('main input').nth(i).fill(v)
      await button(page, 'Check copy').click()
      await button(page, 'Continue').click()
    }
    await copy([qso.their.toLowerCase()])
    await page.getByText(qso.steps[1]!.text, { exact: true }).waitFor()
    await sendOnStraightKey(page, qso.steps[1]!.text, 25)
    await page.getByText('Clean copy — they heard you!').waitFor()
    await copy([qso.rst, qso.name, 'NOWHERE'])
    await button(page, 'Skip sending').click()
    await button(page, 'Continue').click()

    await page.getByText(`QSO complete — ${qso.their} in the log!`).waitFor()
    await page.getByText(/3\/4 exchange fields/).waitFor()
    // at least 3 fields, the transmission that was keyed, and the contact itself
    expect((await saved(page, PROGRESS)).xp).toBeGreaterThanOrEqual(3 * 20 + 15 + 100)
    expect(await problems()).toEqual([])
  })

  it('receive-only mode needs no key', async () => {
    const { page } = await visit('/qso/', progress(FAST))
    await page.getByRole('switch').first().click()
    await button(page, /answer one/).click()
    await button(page, 'Check copy').click()
    await button(page, 'Continue').click()
    await button(page, 'Sent — continue').click()
    await button(page, 'Check copy').waitFor()
  })
})
