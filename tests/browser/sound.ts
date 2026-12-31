import type { Page } from 'playwright-core'

/**
 * Hear the app: everything sent to the speakers is also measured, so a test
 * can tell whether a tone is really sounding, whatever the page says. Call it
 * before the page makes its first sound.
 */
export async function listen(page: Page) {
  await page.evaluate(() => {
    const meters: AnalyserNode[] = []
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      if (args[0] instanceof AudioDestinationNode) {
        const meter = this.context.createAnalyser()
        connect.call(this, meter)
        meters.push(meter)
      }
      return connect.apply(this, args)
    } as typeof AudioNode.prototype.connect
    const start = OscillatorNode.prototype.start
    ;(window as any).__started = 0
    OscillatorNode.prototype.start = function (when) {
      ;(window as any).__started++
      start.call(this, when)
    }
    const buffer = new Float32Array(2048)
    ;(window as any).__loud = () => meters.some((m) => {
      m.getFloatTimeDomainData(buffer)
      return buffer.some(v => Math.abs(v) > 0.01)
    })
    ;(window as any).__heard = 0
    setInterval(() => { if ((window as any).__loud()) (window as any).__heard++ }, 20)
  })
  return {
    /** resolves once a tone is sounding */
    tone: () => page.waitForFunction(() => (window as any).__loud()),
    /** resolves once it is quiet */
    quiet: () => page.waitForFunction(() => !(window as any).__loud()),
    /**
     * How many tones does the app begin during the next `ms`? The way to check
     * that nothing *new* plays: on a busy machine a sound that began earlier
     * can take a second to come out, so hearing one proves nothing.
     */
    startedIn: async (ms: number): Promise<number> => {
      const before = await page.evaluate(() => (window as any).__started)
      await page.waitForTimeout(ms)
      return await page.evaluate(() => (window as any).__started) - before
    },
    /** was anything heard during the next `ms`? */
    heardIn: async (ms: number): Promise<boolean> => {
      await page.evaluate(() => { (window as any).__heard = 0 })
      await page.waitForTimeout(ms)
      return page.evaluate(() => (window as any).__heard > 0)
    }
  }
}
