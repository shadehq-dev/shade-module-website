import { fileURLToPath } from 'node:url'
import { checkModuleTexts, validateModule } from '@shadestack/module-sdk/testing'
import { describe, expect, it } from 'vitest'
import website from '../module.ts'

describe('website manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validateModule(website)).not.toThrow()
  })

  it('has its texts in English and Dutch: admin texts, labels of its collections, error messages', () => {
    expect(checkModuleTexts(website, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
