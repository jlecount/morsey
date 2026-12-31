import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startSite, stopSite, visit } from './site'

/** On a phone, and without a connection. */

beforeAll(startSite, 30_000)
afterAll(stopSite)

const paths = readdirSync(join(__dirname, '../../app/pages'))
  .map(f => f.replace(/\.vue$/, ''))
  .map(name => name === 'index' ? '/' : `/${name}/`)

describe.concurrent('on a phone', () => {
  it.each(paths)('%s fits the screen', async (path) => {
    // 360 px is the narrowest width still common; 320 is what accessibility rules ask for
    for (const width of [360, 320]) {
      const { page, problems } = await visit(path, {}, { viewport: { width, height: 700 }, isMobile: true, hasTouch: true })
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(sideways, `${width} px wide`).toBeLessThanOrEqual(0)
      // the last link of the menu is on screen, not scrolled out of reach
      const settings = await page.locator('header').getByRole('link', { name: 'Settings' }).last().boundingBox()
      expect(settings!.x + settings!.width).toBeLessThanOrEqual(width)
      expect(await problems()).toEqual([])
      await page.context().close()
    }
  })

  it('Decode fits before the browser has been allowed to name the audio inputs', async () => {
    const { page: any } = await visit('/about/', {}, { viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true })
    const page = await any.context().newPage()
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'))
      navigator.mediaDevices.enumerateDevices = async () => []
    })
    await page.goto(any.url().replace('/about/', '/decode/'))
    await page.getByText('Audio capture was denied').waitFor()
    await page.getByRole('button', { name: 'Detect' }).waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  })

  it('a character can be answered by touch', async () => {
    const { page } = await visit('/learn/', {}, { viewport: { width: 360, height: 700 }, isMobile: true, hasTouch: true })
    await page.evaluate(() => { Math.random = () => 0 })
    await page.getByRole('button', { name: 'Start training' }).tap()
    await page.getByRole('button', { name: 'K', exact: true }).tap()
    await page.getByText('Correct!').waitFor()
  })
})

describe('offline', () => {
  it('after one visit every page opens without a connection', async () => {
    const { page } = await visit('/', {}, { serviceWorkers: 'allow' })
    // ready once everything is stored; a failed install never gets there
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.context().setOffline(true)
    const origin = new URL(page.url()).origin
    for (const path of paths) {
      await page.goto(origin + path)
      await page.waitForFunction(() => (window as any).useNuxtApp?.().isHydrating === false)
      expect(await page.locator('h1').first().innerText(), path).not.toBe('500')
    }
  })
})
