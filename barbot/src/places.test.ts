import { expect, it } from 'vitest'
import type { SourceLocation } from './api/types'
import { shortenPlaces } from './places'

const places = (kind: SourceLocation['kind'], ...values: string[]) => shortenPlaces(values.map((value) => ({ kind, value })))

it('joins pages that follow each other', () => {
  expect(places('page', '1', '2', '3', '4', '5', '8', '10', '11')).toEqual({ text: '1–5, 8, 10, 11', more: 0 })
  expect(places('slide', '14')).toEqual({ text: '14', more: 0 })
})

it('shows only the first names of headings', () => {
  expect(places('section', 'מבוא', 'שיטה', 'תוצאות', 'סיכום', '5')).toEqual({ text: 'מבוא, שיטה, תוצאות', more: 2 })
})
