import {
  assertCan,
  listMedia,
  parseInput,
  pluginFetch,
  uploadMedia,
  validation,
  type ServiceContext
} from '@shadestack/plugin-sdk/server'
import { THEME } from '../shared/collections.ts'
import { GoogleFontInput } from '../shared/google-fonts.ts'
import type { ThemeTokens } from '../shared/theme.ts'

type WebFont = ThemeTokens['webFonts'][number]

/*
 * Importing a Google font (7 November 2026): an admin names a Google Fonts family on the Theme screen; its WOFF2 files
 * (the latin subset) are downloaded once, through `pluginFetch` under the plugin's `network` capability
 * (fonts.googleapis.com, fonts.gstatic.com), into the media library, and given back as web fonts for the theme's draft.
 * The site serves the files itself: visitors never contact Google. Google Fonts are under the OFL or Apache licence.
 */

/** A request as `pluginFetch` makes it: the tests pass their own. Never named `fetch`: a package the release job signs may not call the global one. */
export type FontFetch = (url: string, init: RequestInit) => Promise<Response>

/** Google answers WOFF2 only to browsers that read it: a current browser's User-Agent. */
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

/** One WOFF2 file of a family, as its CSS names it. */
export interface GoogleFontFile {
  family: string
  url: string
  weight: WebFont['weight']
  style: WebFont['style']
}

/**
 * The CSS addresses to ask, in order, until one answers: every weight as one variable file (100–900, then 400–700, as
 * far as the family has them), then regular and bold, then the family's default. Google refuses a range or style the
 * family does not have. With `italic`, the same with the italics first, and without them for a family that has none.
 */
export function googleFontsCssUrls(family: string, italic: boolean): string[] {
  const name = family.trim().replace(/ +/g, '+')
  const upright = ['wght@100..900', 'wght@400..700', 'wght@400;700', '']
  const both = ['ital,wght@0,100..900;1,100..900', 'ital,wght@0,400..700;1,400..700', 'ital,wght@0,400;0,700;1,400;1,700', 'ital@0;1']
  return [...(italic ? both : []), ...upright].map(axes => `https://fonts.googleapis.com/css2?family=${name}${axes ? `:${axes}` : ''}`)
}

/**
 * The latin files of a Google Fonts CSS answer (or every file, for a family with one subset and no subset comments).
 * A file with a weight range, or named for several weights, is variable; 400 is regular, 700 bold, other weights are
 * left out. Only https files on fonts.gstatic.com ending in `.woff2` are taken.
 */
export function parseGoogleFontsCss(css: string): GoogleFontFile[] {
  const blocks = [...css.matchAll(/(?:\/\*\s*([\w-]+)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g)]
  const labelled = blocks.some(block => block[1])
  const found = new Map<string, { family: string, url: string, style: WebFont['style'], weights: string[] }>()
  for (const [, subset, body = ''] of blocks) {
    if (labelled && subset !== 'latin') continue
    // The family as Google names it, when the theme takes the name (letters, digits, spaces and dashes).
    const family = /font-family:\s*'([\w -]+)'/.exec(body)?.[1]
    const style = /font-style:\s*(normal|italic)\s*;/.exec(body)?.[1] as WebFont['style'] | undefined
    const weight = /font-weight:\s*(\d+(?:\s+\d+)?)\s*;/.exec(body)?.[1]
    const url = /src:\s*url\((https:\/\/fonts\.gstatic\.com\/[\w./-]+\.woff2)\)\s*format\('woff2'\)/.exec(body)?.[1]
    if (!family || !style || !weight || !url) continue
    const key = `${url} ${style}`
    const file = found.get(key) ?? { family, url, style, weights: [] }
    file.weights.push(weight)
    found.set(key, file)
  }
  return [...found.values()].flatMap(({ weights, ...file }): GoogleFontFile[] => {
    if (weights.length > 1 || weights[0]!.includes(' ')) return [{ ...file, weight: 'variable' }]
    if (weights[0] === '400') return [{ ...file, weight: 'normal' }]
    if (weights[0] === '700') return [{ ...file, weight: 'bold' }]
    return []
  })
}

/** The family's files: from the first CSS address that answers with some. */
export async function findGoogleFontFiles(family: string, italic: boolean, send: FontFetch): Promise<GoogleFontFile[]> {
  for (const url of googleFontsCssUrls(family, italic)) {
    const answer = await send(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/css' } })
    if (!answer.ok) continue
    const files = parseGoogleFontsCss(await answer.text())
    if (files.length) return files
  }
  throw validation('Google Fonts has no font by that name')
}

/** One file's bytes. */
async function downloadFile(file: GoogleFontFile, send: FontFetch): Promise<Uint8Array> {
  const answer = await send(file.url, { headers: { 'user-agent': USER_AGENT } })
  if (!answer.ok) throw validation('Google Fonts did not send the font\'s files: try again later')
  return new Uint8Array(await answer.arrayBuffer())
}

/** The media library's name for a file: "Lora Bold Italic (Google Fonts).woff2". */
export function googleFontFilename(file: GoogleFontFile): string {
  const parts = [file.family, file.weight === 'bold' ? 'Bold' : '', file.style === 'italic' ? 'Italic' : ''].filter(Boolean)
  return `${parts.join(' ')} (Google Fonts).woff2`
}

/**
 * Imports a Google Fonts family into the media library and gives its web fonts, for the theme's draft (saving the
 * theme stays the admin's Save).
 * - Permission: the theme's update action (`collections.website-theme.update`); storing the files needs `media.upload`
 *   too, finding earlier imports `media.read`.
 * - A file imported before (the same name, a WOFF2 file) is used again, not downloaded twice.
 * - The files are checked as WOFF2 by the media library; nothing is stored when Google has no such family.
 */
export async function importGoogleFont(ctx: ServiceContext, input: unknown, send: FontFetch = (url, init) => pluginFetch(ctx, url, init)): Promise<{ fonts: WebFont[] }> {
  assertCan(ctx.actor, `collections.${THEME}.update`)
  const { family, italic } = parseInput(GoogleFontInput, input)
  const fonts: WebFont[] = []
  for (const file of await findGoogleFontFiles(family, italic, send)) {
    const filename = googleFontFilename(file)
    const earlier = await listMedia(ctx, { search: filename, mime: 'font/woff2', perPage: 10 })
    const media = earlier.items.find(item => item.filename === filename) ?? await uploadMedia(ctx, { filename, data: await downloadFile(file, send) })
    fonts.push({ family: file.family, mediaId: media.id, weight: file.weight, style: file.style })
  }
  return { fonts }
}
