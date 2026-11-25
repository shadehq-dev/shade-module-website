import { describe, expect, it } from 'vitest'
import { groupOf, PageStructuredData, presetsOf } from '../../shared/structured-data.ts'

describe('a page\'s structured data presets', () => {
  it('round-trips through the stored group, with the price in cents', () => {
    const presets: PageStructuredData = {
      article: { author: 'Sanne de Vries' },
      breadcrumb: true,
      faq: [{ question: 'Wat kost het?', answer: 'Niets.' }],
      application: { category: 'WebApplication', operatingSystem: 'Linux', price: { amount: 12.5, currency: 'EUR' } }
    }
    const group = groupOf(presets)
    expect(group).toMatchObject({ article: true, articleAuthor: 'Sanne de Vries', breadcrumb: true, application: true, applicationPriceCents: 1250, applicationCurrency: 'EUR' })
    expect(presetsOf(group)).toEqual(presets)
  })

  it('switches a preset off when it is left out, and ignores what is empty or half filled', () => {
    expect(groupOf({})).toMatchObject({ article: false, breadcrumb: false, faq: [], application: false, applicationPriceCents: null })
    expect(presetsOf(null)).toEqual({})
    expect(presetsOf({ faq: [{ question: 'Alleen een vraag', answer: '' }], application: true, applicationCategory: null })).toEqual({})
  })

  it('treats a price of 0 as free, not as no price', () => {
    const free = presetsOf(groupOf({ application: { category: 'DeveloperApplication', price: { amount: 0, currency: 'USD' } } }))
    expect(free.application?.price).toEqual({ amount: 0, currency: 'USD' })
  })

  it('refuses what the presets don\'t allow', () => {
    expect(PageStructuredData.safeParse({ article: {}, extra: true }).success).toBe(false)
    expect(PageStructuredData.safeParse({ application: { category: 'Game' } }).success).toBe(false)
    expect(PageStructuredData.safeParse({ application: { category: 'WebApplication', price: { amount: -1, currency: 'EUR' } } }).success).toBe(false)
    expect(PageStructuredData.safeParse({ faq: [{ question: 'Vraag', answer: '' }] }).success).toBe(false)
    expect(PageStructuredData.safeParse({ faq: Array.from({ length: 21 }, () => ({ question: 'v', answer: 'a' })) }).success).toBe(false)
  })
})
