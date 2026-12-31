import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { encodeWav16, renderCw } from '../../app/utils/cwSynth'
import { KOCH_ORDER, MORSE } from '../../app/utils/morse'
import { saved, startSite, stopSite, visit } from './site'

/**
 * The built app in a real browser: does each page work, and is the logic the
 * unit tests cover actually wired to the screen? Only the main path of each
 * trainer belongs here; rules and edge cases go in the unit tests.
 */

beforeAll(startSite, 30_000)
afterAll(stopSite)

const PROGRESS = 'morsey-progress-v1'

function progress(settings: Record<string, unknown>, rest: Record<string, unknown> = {}) {
  return { [PROGRESS]: { xp: 0, ...rest, settings } }
}

/** make the trainers' random pick predictable: 0 is the first candidate */
function fixRandom(page: Page, value: number) {
  return page.evaluate((v) => { Math.random = () => v }, value)
}

describe('every page', () => {
  // read from disk, so a new page is covered the day it is added
  const paths = readdirSync(join(__dirname, '../../app/pages'))
    .map(f => f.replace(/\.vue$/, ''))
    .map(name => name === 'index' ? '/' : `/${name}/`)

  it.concurrent.each(paths)('%s opens without errors', async (path) => {
    const { page, problems } = await visit(path)
    expect(await page.locator('h1').first().isVisible()).toBe(true)
    // time for the deferred work: restored state, audio, the first frames
    await page.waitForTimeout(1000)
    expect(await problems()).toEqual([])
  })

  it('links in the navigation lead to working pages', async () => {
    const { page, problems } = await visit('/')
    await page.locator('header').getByRole('link', { name: 'Send' }).first().click()
    await page.getByRole('heading', { name: 'Sending Practice' }).waitFor()
    await page.locator('header').getByRole('link', { name: 'Learn' }).first().click()
    await page.getByRole('heading', { name: 'Koch Trainer' }).waitFor()
    expect(await problems()).toEqual([])
  })
})

describe('Learn', () => {
  it('marks a right and a wrong answer, and remembers them after a reload', async () => {
    const { page, problems } = await visit('/learn/')
    await fixRandom(page, 0) // always K, of the first lesson's K and M
    await page.getByRole('button', { name: 'Start training' }).click()
    await page.keyboard.press('k')
    await page.getByText('Correct! +11 XP').waitFor()
    await page.getByText('Listening…').waitFor()
    await page.keyboard.press('m')
    await page.getByText('It was K').waitFor()

    await page.reload()
    await page.getByText('2 / 30').waitFor()
    expect(await saved(page, PROGRESS)).toMatchObject({
      xp: 11, totalAnswers: 2, totalCorrect: 1, koch: { lesson: 1, window: [true, false] }
    })
    expect(await problems()).toEqual([])
  })

  it('unlocks the next character when the lesson is earned', async () => {
    const { page } = await visit('/learn/', progress({}, {
      koch: { lesson: 1, window: Array(29).fill(true), attemptsInLesson: 29 }
    }))
    await page.getByText('29 / 30').waitFor()
    await fixRandom(page, 0)
    await page.getByRole('button', { name: 'Start training' }).click()
    await page.keyboard.press('k')
    await page.getByRole('button', { name: 'Unlock next character' }).click()
    await page.getByText('Lesson 2 /').waitFor()
    await page.getByRole('button', { name: KOCH_ORDER[2], exact: true }).waitFor()
  })
})

describe('Send', () => {
  /** press and release on the page's own clock, so a slow test machine cannot stretch a dit */
  function key(page: Page, presses: { code: string, down: number, up: number }[]) {
    return page.evaluate(async (list) => {
      await Promise.all(list.flatMap(({ code, down, up }) => ([['keydown', down], ['keyup', up]] as const).map(
        ([type, at]) => new Promise<void>(resolve => setTimeout(() => {
          window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }))
          resolve()
        }, at))
      )))
    }, presses)
  }

  it('copies a letter sent on a straight key', async () => {
    const { page, problems } = await visit('/send/', progress({ keyType: 'straight', sendWpm: 12 }))
    await fixRandom(page, 0) // K
    await page.getByRole('button', { name: 'See it → key it' }).click()
    let at = 0
    await key(page, [...MORSE.K!].map((el) => {
      const down = at
      const up = down + (el === '-' ? 330 : 100)
      at = up + 120
      return { code: 'Space', down, up }
    }))
    await page.getByText('Clean fist!').waitFor()
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)!).xp === 20, PROGRESS)
    expect(await problems()).toEqual([])
  })

  it('makes dahs from a held paddle', async () => {
    const { page, problems } = await visit('/send/', progress({ keyType: 'iambic-b', sendWpm: 12 }))
    await fixRandom(page, 0.9) // M
    await page.getByRole('button', { name: 'See it → key it' }).click()
    // 300 ms dahs, 100 ms apart: let go in the middle of the second
    await key(page, [{ code: 'BracketRight', down: 0, up: 550 }])
    await page.getByText('Clean fist!').waitFor()
    expect(await problems()).toEqual([])
  })
})

describe('Decode', () => {
  const recording = (text: string) => {
    const { samples, sampleRate } = renderCw({ text, wpm: 30, sampleRate: 8000, snrDb: 20, seed: 1 })
    return { name: 'take.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeWav16(samples, sampleRate)) }
  }

  it('prints the Morse in a recording', async () => {
    const { page, problems } = await visit('/decode/')
    await page.getByRole('button', { name: /Audio file/i }).click()
    await page.locator('input[type=file]').setInputFiles(recording('CQ DE W1AW K'))
    await page.getByRole('link', { name: 'W1AW' }).first().waitFor({ timeout: 20_000 })
    await page.waitForFunction(() => localStorage.getItem('morsey-decode-log-v1')?.includes('CQ DE W1AW K'))
    expect(await problems()).toEqual([])
  })

  it('moves the threshold mark with its slider, listening or stopped', async () => {
    const { page } = await visit('/decode/', {
      'morsey-decode-cards-v1': { source: true, filter: true, timing: false, trims: true }
    })
    const slider = page.locator('[role=slider][aria-valuemin="-20"][aria-valuemax="12"]')
    const readout = page.getByText(/gate -[\d.]+ dBFS/)
    // the amber line on the level meter, found by the scale printed in the same bar
    const mark = page.locator('div:has(> div > span:text-is("-60 dB")) > .bg-amber-400')
    const at = async (end: 'Home' | 'End') => {
      await slider.press(end)
      await page.waitForTimeout(300)
      const gate = Number((await readout.innerText()).match(/gate (-[\d.]+)/)![1])
      const left = Number((await mark.getAttribute('style'))!.match(/left: ([\d.]+)%/)![1])
      return { gate, onMeter: left * 0.6 - 60 }
    }
    const check = async () => {
      const low = await at('Home')
      const high = await at('End')
      expect(high.gate - low.gate).toBeGreaterThan(20)
      return high
    }
    await page.getByRole('button', { name: 'Stop', exact: true }).waitFor()
    await readout.waitFor()
    await check()
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    const stopped = await check()
    expect(stopped.onMeter).toBeCloseTo(stopped.gate, 0)
  })
})
