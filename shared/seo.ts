/** One search engine warning on a page (`server/seo.ts`): its rule, its words, and what the admin's text for it fills in. */
export interface SeoWarning {
  rule: 'seo-description' | 'seo-duplicate-title' | 'seo-noindex' | 'seo-canonical-elsewhere' | 'seo-canonical-other-site'
  message: string
  params?: Record<string, string>
}
