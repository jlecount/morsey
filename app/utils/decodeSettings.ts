import { DEFAULT_DECODER_CONFIG, clampThresholdOffset, type CwDecoderConfig } from './cwDecoder'

/** The decode page's settings: defaults, what a saved copy turns into, and what the decoder is told. */

export interface DecodeSettings {
  centerHz: number
  bandwidthHz: number
  thresholdMode: 'auto' | 'manual'
  /** manual threshold in dBFS (-60 … 0) — shown to the operator in dB, converted for the engine */
  manualThresholdDb: number
  minSnrDb: number
  noiseBlankerMs: number
  speedAveraging: number
  initialWpm: number
  lockSpeed: boolean
  /** fine-tuning trims on the automatic decisions (see CwDecoderConfig) */
  thresholdOffsetDb: number
  squelch: boolean
  rejectRtty: boolean
  letterBreak: number
  wordBreak: number
  fadeFollowMs: number
  /** pass the line / aux input and audio files through to the output (headphones) */
  monitor: boolean
  /** pass a live microphone through to the output — off by default (feedback through speakers) */
  monitorMic: boolean
  /** monitor gain, 0–2 (unity = 1); the rig's AF gain sets the decoder level, this sets the headphone level */
  monitorLevel: number
  /** level the monitor (and recordings) with the AGC so transmit sidetone and receive audio come out at the same volume — off by default */
  monitorAgc: boolean
  /** the one-time migration that switched the old leveller-on default off has run */
  levellerDefaultOff?: boolean
  /** apply the analog-style bandpass pre-filter before the detector */
  prefilter: boolean
  /** remembered line / aux input device (`DEFAULT_DEVICE` = auto: the jack or USB codec if one is recognised, else the browser default) */
  lineDeviceId: string
  /** remembered microphone device (`DEFAULT_DEVICE` = browser default) */
  micDeviceId: string
  /** remembered output device for the monitor (`DEFAULT_DEVICE` = browser default; needs `setSinkId`) */
  outputDeviceId: string
}

/** Sentinel for "browser default / auto" — select items may not use an empty string as a value */
export const DEFAULT_DEVICE = 'default'

export function defaultDecodeSettings(): DecodeSettings {
  return {
    centerHz: DEFAULT_DECODER_CONFIG.centerHz,
    bandwidthHz: DEFAULT_DECODER_CONFIG.bandwidthHz,
    thresholdMode: 'auto',
    manualThresholdDb: -20,
    minSnrDb: DEFAULT_DECODER_CONFIG.minSnrDb,
    noiseBlankerMs: DEFAULT_DECODER_CONFIG.noiseBlankerMs,
    speedAveraging: DEFAULT_DECODER_CONFIG.speedAveraging,
    initialWpm: DEFAULT_DECODER_CONFIG.initialWpm,
    lockSpeed: false,
    thresholdOffsetDb: DEFAULT_DECODER_CONFIG.thresholdOffsetDb,
    squelch: DEFAULT_DECODER_CONFIG.squelch,
    rejectRtty: DEFAULT_DECODER_CONFIG.rejectRtty,
    letterBreak: DEFAULT_DECODER_CONFIG.letterBreak,
    wordBreak: DEFAULT_DECODER_CONFIG.wordBreak,
    fadeFollowMs: DEFAULT_DECODER_CONFIG.fadeFollowMs,
    monitor: true,
    monitorMic: false,
    monitorLevel: 1,
    monitorAgc: false,
    levellerDefaultOff: true,
    prefilter: true,
    lineDeviceId: DEFAULT_DEVICE,
    micDeviceId: DEFAULT_DEVICE,
    outputDeviceId: DEFAULT_DEVICE
  }
}

/** Saved settings brought up to date. Throws on anything that is not a settings object. */
export function restoreDecodeSettings(raw: string): DecodeSettings {
  const stored = JSON.parse(raw) as Partial<DecodeSettings> & { deviceId?: string }
  // v1 had a single "Radio input" device: that was the cable from the rig
  if (stored.deviceId && !stored.lineDeviceId) stored.lineDeviceId = stored.deviceId
  delete stored.deviceId
  // The leveller used to default on and could only be switched while the
  // Morsey monitor was; a stored "on" from then is the old default, not a
  // choice (it lifts the band noise in every recording)
  if (!stored.levellerDefaultOff) {
    stored.monitorAgc = false
    stored.levellerDefaultOff = true
  }
  const s = { ...defaultDecodeSettings(), ...stored }
  s.thresholdOffsetDb = clampThresholdOffset(s.thresholdOffsetDb)
  for (const k of ['lineDeviceId', 'micDeviceId', 'outputDeviceId'] as const) s[k] ||= DEFAULT_DEVICE
  return s
}

/** the settings in the decoder's own units */
export function toEngineConfig(s: DecodeSettings): Partial<CwDecoderConfig> {
  return {
    centerHz: s.centerHz,
    bandwidthHz: s.bandwidthHz,
    thresholdMode: s.thresholdMode,
    manualThreshold: Math.pow(10, s.manualThresholdDb / 20),
    minSnrDb: s.minSnrDb,
    noiseBlankerMs: s.noiseBlankerMs,
    speedAveraging: s.speedAveraging,
    initialWpm: s.initialWpm,
    lockSpeed: s.lockSpeed,
    thresholdOffsetDb: s.thresholdOffsetDb,
    squelch: s.squelch,
    rejectRtty: s.rejectRtty,
    letterBreak: s.letterBreak,
    wordBreak: s.wordBreak,
    fadeFollowMs: s.fadeFollowMs
  }
}

/** Biquad Q for the pre-filter: Q = f / bandwidth, kept in the 5–50 range a rig's CW filter offers */
export function prefilterQ(s: DecodeSettings): number {
  return Math.min(50, Math.max(5, s.centerHz / Math.max(20, s.bandwidthHz * 2)))
}
