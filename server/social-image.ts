/// <reference path="./wawoff2.d.ts" />
import { createHash } from 'node:crypto'
import { getMedia, svgToPng, type ServiceContext } from '@shadestack/module-sdk/server'
import type { ThemeTokens } from '../shared/theme.ts'
import { filesPortOf } from './ports.ts'

/*
 * The generated social image: a page without an image of its own (nor the site's default) is shared with its title
 * drawn on the theme, 1200 by 630 pixels, as PNG. The theme's colours (background, text, accent, muted for the site
 * name) and one of its web fonts (the heading font's, else the body font's, else any): satori lays it out as SVG with
 * the text as outlines, so no font of the machine is ever used, and SHADE's `svgToPng` draws the PNG. A theme without a web font
 * gets no generated image. Server only: nothing here reaches a browser.
 *
 * Each image is drawn once per change: its key is a hash of what it shows (`socialImageKey`), and the images and fonts
 * drawn are kept in this process's memory, a few at a time.
 */

export const SOCIAL_IMAGE_WIDTH = 1200
export const SOCIAL_IMAGE_HEIGHT = 630

/** Changes when the drawing does, so every image is drawn again. */
const DRAWING = 1
/** The longest title and site name drawn; past it, the rest is left out. */
const MAX_TITLE = 200
const MAX_SITE_NAME = 80
/** The largest font file read; a larger one is not used. */
const MAX_FONT_BYTES = 4 * 1024 * 1024
/** How many images and fonts each process keeps. */
const KEPT_IMAGES = 50
const KEPT_FONTS = 4

type WebFont = ThemeTokens['webFonts'][number]

/** What an image shows: its key is a hash of it. */
export interface SocialImageInput {
  title: string
  siteName: string
  colors: { background: string, text: string, accent: string, muted: string }
  font: { mediaId: string, weight: WebFont['weight'] }
}

/** Family names of a font stack, without quotes, in lower case: `"Inter", system-ui` → `['inter', 'system-ui']`. */
const familiesOf = (stack: string) => stack.split(',').map(name => name.trim().replace(/^["']|["']$/g, '').toLowerCase()).filter(Boolean)

/** Upright before italic; bold, then a variable font, then a regular one. */
const preference = (font: WebFont) => (font.style === 'normal' ? 0 : 3) + (font.weight === 'bold' ? 0 : font.weight === 'variable' ? 1 : 2)

/** The web font the image is drawn in: the heading font stack's first web font, else the body's, else any; null when the theme has none. */
export function socialImageFont(theme: ThemeTokens): WebFont | null {
  const fonts = [...theme.webFonts].sort((a, b) => preference(a) - preference(b))
  for (const family of [...familiesOf(theme.fonts.heading), ...familiesOf(theme.fonts.body)]) {
    const font = fonts.find(candidate => candidate.family.toLowerCase() === family)
    if (font) return font
  }
  return fonts[0] ?? null
}

/** Text as drawn: whitespace collapsed, at most `max` characters. */
const plain = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max)

/** What the image of a page with `title` shows on the theme; null when the theme has no web font to draw it in. */
export function socialImageInput(theme: ThemeTokens, title: string, siteName: string): SocialImageInput | null {
  const font = socialImageFont(theme)
  if (!font) return null
  // A site that starts dark is shared dark.
  const colors = theme.defaultMode === 'dark' && theme.darkColors ? theme.darkColors : theme.colors
  return {
    title: plain(title, MAX_TITLE),
    siteName: plain(siteName, MAX_SITE_NAME),
    colors: { background: colors.background, text: colors.text, accent: colors.accent, muted: colors.muted },
    font: { mediaId: font.mediaId, weight: font.weight }
  }
}

/** The image's key: a hash of what it shows and of the drawing, so it changes with the title, the theme or the site name. */
export function socialImageKey(input: SocialImageInput): string {
  return createHash('sha256').update(JSON.stringify([DRAWING, input])).digest('hex').slice(0, 32)
}

/** The title's size: smaller as it grows, so a long title still fits in four lines. */
const titleSize = (title: string) => (title.length <= 30 ? 80 : title.length <= 60 ? 68 : title.length <= 100 ? 56 : 46)

/** satori's element: what JSX would make. */
interface Box { type: 'div', props: { style: Record<string, string | number>, children?: (Box | string)[] | string } }
const box = (style: Box['props']['style'], children?: Box['props']['children']): Box => ({ type: 'div', props: { style, ...(children === undefined ? {} : { children }) } })

/** The image as SVG, its text as outlines in `font` (TrueType or OpenType). */
export async function socialImageSvg(input: SocialImageInput, font: Uint8Array): Promise<string> {
  const { default: satori } = await import('satori')
  const weight = input.font.weight === 'normal' ? 400 : 700
  const layout = box({
    width: SOCIAL_IMAGE_WIDTH,
    height: SOCIAL_IMAGE_HEIGHT,
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    padding: 80,
    backgroundColor: input.colors.background,
    color: input.colors.text,
    fontFamily: 'Heading',
    fontWeight: weight
  }, [
    box({ width: 96, height: 12, borderRadius: 6, backgroundColor: input.colors.accent }),
    box({ display: 'block', fontSize: titleSize(input.title), lineHeight: 1.15, lineClamp: 4 }, input.title),
    box({ display: 'flex', fontSize: 32, color: input.colors.muted }, input.siteName)
  ])
  const data = font.buffer.slice(font.byteOffset, font.byteOffset + font.byteLength) as ArrayBuffer
  const svg = await satori(layout as unknown as Parameters<typeof satori>[0], {
    width: SOCIAL_IMAGE_WIDTH,
    height: SOCIAL_IMAGE_HEIGHT,
    fonts: [{ name: 'Heading', data, weight, style: 'normal' }]
  })
  // satori gives a rounded box's `path` the box's x, y, width and height too: SVG ignores them on a path, and the check
  // `svgToPng` makes refuses them.
  return svg.replace(/<path\b[^>]*>/g, path => path.replace(/ (?:x|y|width|height)="[^"]*"/g, ''))
}

/** The image as PNG, from its SVG. */
export async function drawSocialImage(input: SocialImageInput, font: Uint8Array): Promise<Uint8Array> {
  return svgToPng(await socialImageSvg(input, font), { width: SOCIAL_IMAGE_WIDTH, height: SOCIAL_IMAGE_HEIGHT })
}

/** At most `size` values, the least recently used going first; a value being made is shared by everyone asking for it. */
function keptValues<T>(size: number) {
  const kept = new Map<string, Promise<T>>()
  return async (key: string, make: () => Promise<T>): Promise<T> => {
    const found = kept.get(key)
    if (found) {
      kept.delete(key)
      kept.set(key, found)
      return found
    }
    const made = make()
    kept.set(key, made)
    while (kept.size > size) kept.delete(kept.keys().next().value!)
    // A failure is not kept: the next request tries again.
    made.catch(() => kept.delete(key))
    return made
  }
}

const images = keptValues<Uint8Array>(KEPT_IMAGES)
const fonts = keptValues<Uint8Array>(KEPT_FONTS)

/** The bytes of a web font in the media library as TrueType or OpenType (a WOFF2 file is decompressed). */
async function fontFile(ctx: ServiceContext, mediaId: string): Promise<Uint8Array> {
  const media = await getMedia(ctx, mediaId)
  // RS10f: the kernel's context names no module; the driver is the port registered with the kernel, read on the
  // module's context (the files module's front door reads the same port).
  const file = await filesPortOf(ctx).get(media.storageKey)
  if (!file) throw new Error(`The font file of media ${mediaId} is missing from the file storage`)
  if (file.byteLength > MAX_FONT_BYTES) throw new Error(`The font file of media ${mediaId} is larger than ${MAX_FONT_BYTES} bytes`)
  const woff2 = file.byteLength > 4 && new TextDecoder('latin1').decode(file.subarray(0, 4)) === 'wOF2'
  if (!woff2) return file
  const { decompress } = await import('wawoff2')
  return decompress(file)
}

/** The PNG of `input`, drawn once and kept (by its key), its font read once and kept (by its media id). */
export async function socialImagePng(ctx: ServiceContext, input: SocialImageInput): Promise<Uint8Array> {
  return images(socialImageKey(input), async () => drawSocialImage(input, await fonts(input.font.mediaId, () => fontFile(ctx, input.font.mediaId))))
}
