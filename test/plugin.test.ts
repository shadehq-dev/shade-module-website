import { fileURLToPath } from 'node:url'
import { checkPluginTexts, validatePlugin } from '@shadestack/plugin-sdk/testing'
import { describe, expect, it } from 'vitest'
import website from '../plugin.ts'

describe('website manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validatePlugin(website)).not.toThrow()
  })

  it('has its texts in English and Dutch: admin texts, labels of its collections, error messages', () => {
    expect(checkPluginTexts(website, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
