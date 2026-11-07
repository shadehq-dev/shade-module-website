import * as z from 'zod'

/*
 * Importing a Google font (7 November 2026): the family's WOFF2 files are downloaded once into the media library and
 * become the theme's web fonts; the site serves them itself, so visitors never contact Google.
 */

/** A Google Fonts family to import: its name as Google lists it ("Open Sans"), and whether to take its italics too. */
export const GoogleFontInput = z.object({
  family: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9 ]+$/, { message: 'Letters, digits and spaces only' }),
  italic: z.boolean().default(false)
})
export type GoogleFontInput = z.infer<typeof GoogleFontInput>
