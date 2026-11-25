import { describe, expect, it } from 'vitest'
import { emptyStyleSheet } from '@shadestack/styles'
import { kw, px } from '../../../sdk/index.ts'
import { beyondPhone, phoneRules } from '../../../server/starters/scene.ts'

/* The phone rule of scroll scenes: the narrowest band is a phone's, whichever way the site's breakpoints run. */
describe('a scene on a phone', () => {
  const wide = { position: kw('sticky') }
  const phone = { display: kw('none') }
  const always = { top: px(0) }

  it('takes the base on a mobile-first site, and plays from its first breakpoint up', () => {
    const sheet = emptyStyleSheet('mobile-first')
    expect(phoneRules(wide, phone, sheet, always)).toEqual([{ declarations: { ...always, ...phone } }, { breakpoint: 'tablet', declarations: wide }])
    expect(beyondPhone(sheet)).toEqual({ base: false, breakpoints: ['tablet', 'desktop'] })
  })

  it('takes the narrowest breakpoint on a desktop-first site, and plays everywhere else', () => {
    const sheet = emptyStyleSheet('desktop-first')
    expect(phoneRules(wide, phone, sheet, always)).toEqual([{ declarations: { ...always, ...wide } }, { breakpoint: 'mobile', declarations: phone }])
    expect(beyondPhone(sheet)).toEqual({ base: true, breakpoints: ['tablet'] })
  })

  it('has no phone band of its own on a site without breakpoints: wide everywhere, played everywhere', () => {
    const sheet = { ...emptyStyleSheet(), breakpoints: [] }
    expect(phoneRules(wide, phone, sheet, always)).toEqual([{ declarations: { ...always, ...wide } }])
    expect(beyondPhone(sheet)).toBeUndefined()
  })
})
