import { expect, it } from 'vitest'
import { changeText } from './open-metrics'

const dollars = { style: 'currency', currency: 'USD', maximumFractionDigits: 0 } as const

it.each([
  [125, 100, '+25%'],
  [104.2, 100, '+4.2%'],
  [50, 100, '-50%'],
  [0, 8, '-100%'],
  [4000, 3, '+133,233%'],
  [12, 0, '+12'],
  [5, 5, null],
  [0, 0, null],
])('%d from %d is %s', (value, previous, text) => expect(changeText(value, previous, 'en')).toBe(text))

it('keeps the unit when there is no percentage', () => expect(changeText(60, 0, 'en', dollars)).toBe('+$60'))
