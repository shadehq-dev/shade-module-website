import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listAudit, stubModuleNetwork, tables } from '@shadestack/module-sdk/testing'
import { findGoogleFontFiles, googleFontFilename, googleFontsCssUrls, importGoogleFont, parseGoogleFontsCss, type FontFetch } from '../../server/google-fonts.ts'
import { saveThemeDraft } from '../testing/theme.ts'
import { websiteTest, type WebsiteTest } from '../testing/test-support.ts'
import { DEFAULT_THEME } from '../../shared/theme.ts'

/*
 * Importing a Google font: the family's CSS is read, its latin WOFF2 files are stored in the media library once, and
 * become web fonts for the theme. The network is a stand-in: nothing leaves the machine.
 */

const face = (subset: string | null, style: string, weight: string, file: string) => `${subset ? `/* ${subset} */\n` : ''}@font-face {
  font-family: 'Lora';
  font-style: ${style};
  font-weight: ${weight};
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/lora/v37/${file}.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}
`
const WOFF2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, ...new Array<number>(60).fill(0)])

/** A stand-in for Google: CSS for the addresses in `css`, a 400 for any other CSS address, WOFF2 bytes for files. */
function google(css: Record<string, string>, calls: string[] = []): FontFetch {
  return async (url) => {
    calls.push(url)
    if (url.startsWith('https://fonts.gstatic.com/')) return new Response(WOFF2)
    const answer = css[url]
    return answer === undefined ? new Response('Missing font family', { status: 400 }) : new Response(answer, { headers: { 'content-type': 'text/css' } })
  }
}

describe('the Google Fonts CSS', () => {
  it('is asked for every weight as one file first, then regular and bold, then the default; italics first when asked', () => {
    expect(googleFontsCssUrls('Open  Sans', false)).toEqual([
      'https://fonts.googleapis.com/css2?family=Open+Sans:wght@100..900',
      'https://fonts.googleapis.com/css2?family=Open+Sans:wght@400..700',
      'https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;700',
      'https://fonts.googleapis.com/css2?family=Open+Sans'
    ])
    const italic = googleFontsCssUrls('Lora', true)
    expect(italic[0]).toBe('https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,100..900;1,100..900')
    expect(italic.at(-1)).toBe('https://fonts.googleapis.com/css2?family=Lora')
    expect(italic).toHaveLength(8)
  })

  it('gives the latin files: a range or a file named for several weights is variable, 400 regular, 700 bold', () => {
    const css = face('cyrillic', 'normal', '400 700', 'cyr') + face('latin-ext', 'normal', '400 700', 'ext')
      + face('latin', 'normal', '400 700', 'upright') + face('latin', 'italic', '400', 'italic') + face('latin', 'italic', '700', 'italic')
    expect(parseGoogleFontsCss(css)).toEqual([
      { family: 'Lora', url: 'https://fonts.gstatic.com/s/lora/v37/upright.woff2', weight: 'variable', style: 'normal' },
      { family: 'Lora', url: 'https://fonts.gstatic.com/s/lora/v37/italic.woff2', weight: 'variable', style: 'italic' }
    ])
    expect(parseGoogleFontsCss(face('latin', 'normal', '400', 'regular') + face('latin', 'normal', '700', 'bold') + face('latin', 'normal', '300', 'light'))
      .map(file => file.weight)).toEqual(['normal', 'bold'])
    // A family with one subset has no subset comments: every file is its.
    expect(parseGoogleFontsCss(face(null, 'normal', '400', 'only'))).toHaveLength(1)
  })

  it('takes only WOFF2 files on fonts.gstatic.com, and family names the theme accepts', () => {
    expect(parseGoogleFontsCss(face('latin', 'normal', '400', 'x').replace('fonts.gstatic.com', 'evil.example'))).toEqual([])
    expect(parseGoogleFontsCss(face('latin', 'normal', '400', 'x').replace('.woff2', '.ttf'))).toEqual([])
    expect(parseGoogleFontsCss(face('latin', 'normal', '400', 'x').replace('\'Lora\'', '\'Lo"ra\''))).toEqual([])
    expect(parseGoogleFontsCss('<html>Missing font family</html>')).toEqual([])
  })

  it('is read from the first address that answers; a family Google does not have is refused', async () => {
    const calls: string[] = []
    const lora = google({ 'https://fonts.googleapis.com/css2?family=Lora:wght@400..700': face('latin', 'normal', '400 700', 'upright') }, calls)
    expect(await findGoogleFontFiles('Lora', false, lora)).toHaveLength(1)
    expect(calls).toEqual(['https://fonts.googleapis.com/css2?family=Lora:wght@100..900', 'https://fonts.googleapis.com/css2?family=Lora:wght@400..700'])
    await expect(findGoogleFontFiles('Nope', false, google({}))).rejects.toMatchObject({ code: 'VALIDATION', message: 'Google Fonts has no font by that name' })
  })

  it('asks as a current browser, so Google answers with WOFF2', async () => {
    const headers: Record<string, string>[] = []
    const css = face('latin', 'normal', '400 700', 'upright')
    await findGoogleFontFiles('Lora', false, async (_url, init) => {
      headers.push(init.headers as Record<string, string>)
      return new Response(css)
    })
    expect(headers[0]?.['user-agent']).toMatch(/^Mozilla\/5\.0 .*Chrome/)
    expect(headers[0]).not.toHaveProperty('account-agent')
  })

  it('names the media library\'s files by family, weight and style', () => {
    const file = { family: 'Lora', url: '', weight: 'bold', style: 'italic' } as const
    expect(googleFontFilename(file)).toBe('Lora Bold Italic (Google Fonts).woff2')
    expect(googleFontFilename({ ...file, weight: 'variable', style: 'normal' })).toBe('Lora (Google Fonts).woff2')
  })
})

describe('importing a Google font', () => {
  let site: WebsiteTest
  let calls: string[]
  let restore = () => {}
  const CSS = 'https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,100..900;1,100..900'

  beforeEach(async () => {
    site = await websiteTest()
    calls = []
    const answer = google({ [CSS]: face('latin', 'normal', '100 900', 'upright') + face('latin', 'italic', '100 900', 'italic') }, calls)
    restore = stubModuleNetwork({ resolve: async () => ['8.8.8.8'], send: async url => answer(url.href, {}) })
  })
  afterEach(async () => {
    restore()
    await site.drop()
  })

  it('stores the files once in the media library, through the plugin\'s network capability, for admins only', async () => {
    await expect(importGoogleFont(site.ctx('editor'), { family: 'Lora', italic: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(importGoogleFont(site.ctx('admin'), { family: 'Lora;<x>' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(calls).toEqual([])

    const { fonts } = await importGoogleFont(site.ctx('admin'), { family: 'Lora', italic: true })
    expect(fonts).toMatchObject([{ family: 'Lora', weight: 'variable', style: 'normal' }, { family: 'Lora', weight: 'variable', style: 'italic' }])
    const media = await site.test.owner.select().from(tables.media)
    expect(media.map(item => [item.filename, item.mime]).sort()).toEqual([['Lora (Google Fonts).woff2', 'font/woff2'], ['Lora Italic (Google Fonts).woff2', 'font/woff2']])
    expect((await listAudit(site.ctx('admin'), { search: 'Google Fonts' })).items.filter(entry => entry.action === 'media.upload')).toHaveLength(2)
    // The theme takes them as they are.
    await saveThemeDraft(site.ctx('admin'), { ...DEFAULT_THEME, webFonts: fonts })

    // Again: the same media items, no files downloaded twice.
    calls.length = 0
    expect((await importGoogleFont(site.ctx('admin'), { family: 'Lora', italic: true })).fonts).toEqual(fonts)
    expect(calls).toEqual([CSS])
    expect(await site.test.owner.$count(tables.media)).toBe(2)
  })
})
