import { expect, it } from 'vitest'
import { findSignedNumbers } from './signedNumbers'

const found = (text: string) => findSignedNumbers(text).map(([start, end]) => text.slice(start, end))

it('finds numbers with a sign before them or stars after them', () => {
  expect(found('השפעה | -0.67*** | -7.1 | +3.2% | (-2015) | 0.12**')).toEqual(['-0.67***', '-7.1', '+3.2%', '-2015', '0.12**'])
  expect(found('-1,234.5 ±0.5 −3 –4 +/-2 -.5')).toEqual(['-1,234.5', '±0.5', '−3', '–4', '+/-2', '-.5'])
  expect(found('שורה\n-5\n…-6')).toEqual(['-5', '-6'])
})

it('keeps the unit with the number', () => {
  expect(found('עלות -5₪, -$5, טמפרטורה -5°C, רוחב -20dB')).toEqual(['-5₪', '-$5', '-5°C', '-20dB'])
  expect(found('ערך -1.5E-05 או -5km/h, שטח -5m², יתרה ₪-1,200, 0.5mg/L*')).toEqual(['-1.5E-05', '-5km/h', '-5m²', '₪-1,200', '0.5mg/L*'])
})

it.each([
  ['a hyphen that joins a Hebrew letter', 'ב-2015 וכ-7.1%'],
  ['a star after a joined year', 'חוק הטיס, התשע"א-2011* ב\u00ad2002*'],
  ['ranges', '2023-2025, 5%-7%, 2023–2025'],
  ['dates and times', '30.12.2026 1/2/2026 12:30'],
  ['phone numbers', '03-1234567, 050-123-4567'],
  ['a list', '- 5 פריטים\n* 5 פריטים'],
  ['words and codes', 'ISO-9001 A4 covid-19 x5*'],
  ['multiplication', 'גודל 5*3 מטר, 24*7, 60*120*30, 5*(3+2)'],
  ['a sign after Latin letters, which is already right', 'הערך x = -5 הוא r=-0.54 וגם (t=-6.93) או S&P 500 -1.5% היום'],
  ['stars in the middle of Latin text', 'נמצא r=0.5* and more כאן'],
  ['bold text in Markdown', '**5** **עלה ב 5** *7*'],
])('leaves %s alone', (_, text) => {
  expect(found(text)).toEqual([])
})

it('takes only the number, and not the bold signs around it', () => {
  expect(found('**-7.1** ועוד')).toEqual(['-7.1'])
})

it('keeps Latin text together with the stars at its end', () => {
  expect(found('נמצא p<0.05* וגם')).toEqual(['p<0.05*'])
  expect(found('ענף GDP -0.67*** 0.08 -0.73***')).toEqual(['GDP -0.67*** 0.08 -0.73***'])
})

it('finds stars after a legend or at the end of a sentence', () => {
  expect(found('*p<0.05 וגם 0.12***.')).toEqual(['0.12***'])
  expect(found('הערך "-5" או ≥-3')).toEqual(['-5', '-3'])
})

it('is fast on one very long line', () => {
  const start = performance.now()
  for (const piece of ['12,', '1/', '0.12* ', '-5 ', '*', '**5** ', 'a-5 ', '-5kg ', '5km/', '5kg']) found(piece.repeat(150_000 / piece.length))
  expect(performance.now() - start).toBeLessThan(2000)
})
