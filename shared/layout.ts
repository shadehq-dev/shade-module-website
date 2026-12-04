import * as z from 'zod'
import { LinkValue } from '@shadestack/module-sdk/shared'

/**
 * The site layout around every page as the site data gives it (`read.site`: `navigation`, `footer`): header
 * navigation and footer, which this module stores and serves, and checks its collections still produce. In core until
 * 7 November 2026 (step 7 of moving the editor's engine out of core: core keeps no site structure, SHADE decision website:0001).
 */
const NavLink = z.object({
  label: z.string().trim().min(1).max(60),
  link: LinkValue
})

export const NavigationItem = NavLink.extend({
  /** One level of dropdown children. */
  children: z.array(NavLink).max(20).default([])
})

export const NavigationContent = z.object({
  items: z.array(NavigationItem).max(12).default([]),
  /** Optional call-to-action button at the end of the header. */
  cta: NavLink.nullable().default(null)
})
export type NavigationContent = z.infer<typeof NavigationContent>

export const FooterContent = z.object({
  columns: z.array(z.object({
    title: z.string().trim().max(60),
    links: z.array(NavLink).max(20).default([])
  })).max(6).default([]),
  social: z.array(z.object({
    platform: z.enum(['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok', 'github', 'mastodon']),
    url: z.url()
  })).max(10).default([]),
  /** The closing words, plain text: paragraphs between blank lines, `{year}` replaced with the current year when rendering (1,000 at most, as the collection's field). */
  copyright: z.string().max(1000).default('')
})
export type FooterContent = z.infer<typeof FooterContent>

/** This module's layout keys of the site data (`read.site`): the navigation, the footer, and the paths of the pages they link to by id. */
export interface SiteLayoutData {
  navigation: NavigationContent
  footer: FooterContent
  links: Record<string, string>
}
