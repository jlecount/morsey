import type { CwDecoderState } from './cwDecoder'

export interface SignalReport {
  /** S-units 0–9 from the in-passband signal-to-noise (noise floor ≈ S3, 36 dB over it = S9) */
  sUnits: number
  /** dB over S9 */
  plusDb: number
  /** RST readability 1–5 from recent decode quality, 0 when nothing is heard */
  r: number
  /** RST strength 1–9 */
  s: number
  /** RST tone — 9 assumed for a keyed carrier (tone quality is not assessed) */
  t: number
  /** '599' style string, or '—' with no signal */
  rst: string
  /** fraction of the recent characters that decoded to a known pattern */
  copyQuality: number
  /** decoder timing confidence 0..1 (elements clear of the dit/dah and gap boundaries) */
  confidence: number
}

/**
 * Signal report in the operator's own terms. Strength follows the S-meter
 * convention of 6 dB per S-unit with the band noise sitting around S3.
 * Readability combines how much of the recent copy decoded to known
 * characters with the decoder's own timing confidence (how far elements
 * sat from the dit/dah and gap boundaries), so a strong but sloppy fist
 * and a weak clean one read differently. Very low signal-to-noise caps it.
 * `recent`: the last characters, true = a known pattern.
 */
export function signalReport(m: Pick<CwDecoderState, 'floor' | 'snrDb' | 'confidence'>, recent: boolean[]): SignalReport {
  // the meter holds its last reading after Stop, so the report does too (like an S-meter's peak hold)
  const heard = m.floor > 0 && m.snrDb >= 6
  const snr = heard ? m.snrDb : 0
  const sRaw = heard ? 3 + snr / 6 : 0
  const sUnits = Math.min(9, Math.max(0, sRaw))
  const plusDb = Math.max(0, Math.round(snr - 36))
  const copyQuality = recent.length ? recent.filter(Boolean).length / recent.length : 1
  const confidence = Math.min(1, Math.max(0, m.confidence))
  let r = 0
  if (heard || recent.length) {
    // unknown patterns weigh most; timing ambiguity trims the rest
    const score = copyQuality * (0.6 + 0.4 * confidence)
    r = score >= 0.9 ? 5 : score >= 0.75 ? 4 : score >= 0.55 ? 3 : score >= 0.35 ? 2 : 1
    if (heard && snr < 8) r = Math.min(r, 3)
    else if (heard && snr < 10) r = Math.min(r, 4)
  }
  const sReport = heard ? Math.max(1, Math.round(sUnits)) : 0
  const rst = heard ? `${r}${sReport}9` : '—'
  return { sUnits, plusDb, r, s: sReport, t: 9, rst, copyQuality, confidence }
}
