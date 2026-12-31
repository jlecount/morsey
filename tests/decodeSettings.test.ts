import { describe, expect, it } from 'vitest'
import { DEFAULT_DECODER_CONFIG } from '../app/utils/cwDecoder'
import { defaultDecodeSettings, prefilterQ, restoreDecodeSettings, toEngineConfig } from '../app/utils/decodeSettings'
import { signalReport } from '../app/utils/signalReport'

describe('saved decode settings', () => {
  const restore = (s: object) => restoreDecodeSettings(JSON.stringify(s))

  it('come back exactly as they were saved', () => {
    const s = { ...defaultDecodeSettings(), centerHz: 885, monitorAgc: true, micDeviceId: 'abc', thresholdOffsetDb: -12 }
    expect(restore(s)).toEqual(s)
  })

  it('gain defaults for anything newer than the save', () => {
    expect(restore({ centerHz: 600, levellerDefaultOff: true })).toEqual({ ...defaultDecodeSettings(), centerHz: 600 })
  })

  it('are brought up to date from older versions', () => {
    // one device setting became two, the leveller stopped being on by default, the offset slider got shorter
    const s = restore({ deviceId: 'usb-1', monitorAgc: true, thresholdOffsetDb: -50 })
    expect(s).toMatchObject({ lineDeviceId: 'usb-1', micDeviceId: 'default', monitorAgc: false, thresholdOffsetDb: -20 })
    expect(s).not.toHaveProperty('deviceId')
    // the leveller is only switched off that once
    expect(restore({ ...s, monitorAgc: true }).monitorAgc).toBe(true)
  })

  it('never leave a device empty, which a select cannot show', () => {
    expect(restore({ lineDeviceId: '', outputDeviceId: '' })).toMatchObject({ lineDeviceId: 'default', outputDeviceId: 'default' })
  })

  it('reach the decoder in its own units, and the defaults are the tested ones', () => {
    const { manualThreshold, ...rest } = toEngineConfig(defaultDecodeSettings())
    expect(manualThreshold).toBeCloseTo(0.1) // −20 dBFS
    expect(DEFAULT_DECODER_CONFIG).toMatchObject(rest)
  })

  it('keep the pre-filter within what a rig\'s CW filter offers', () => {
    const q = (centerHz: number, bandwidthHz: number) => prefilterQ({ ...defaultDecodeSettings(), centerHz, bandwidthHz })
    expect([q(700, 50), q(200, 400), q(2000, 10)]).toEqual([7, 5, 50])
  })
})

describe('signal report', () => {
  const clean = Array(20).fill(true)
  const rst = (snrDb: number, recent = clean, confidence = 1) => signalReport({ floor: 0.001, snrDb, confidence }, recent).rst

  it('is blank while nothing is heard', () => {
    expect(rst(3)).toBe('—')
    expect(signalReport({ floor: 0, snrDb: 40, confidence: 1 }, []).rst).toBe('—')
  })

  it('strength rises 6 dB per S-unit up to S9, then counts dB over', () => {
    expect([rst(12), rst(24), rst(36)]).toEqual(['559', '579', '599'])
    expect(signalReport({ floor: 0.001, snrDb: 46, confidence: 1 }, clean)).toMatchObject({ rst: '599', plusDb: 10 })
  })

  it('readability falls with bad copy, a sloppy fist and a very weak signal', () => {
    const half = clean.map((_, i) => i % 2 === 0)
    expect(rst(36, half)).toBe('299')
    expect(rst(36, clean, 0.5)).toBe('499')
    expect([rst(9), rst(7)]).toEqual(['459', '349'])
  })
})
