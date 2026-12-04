/*
 * The outside players and maps a page may hold (SHADE decision 0017 point 6): each provider is a consent category of
 * this module, so the site asks the visitor before it loads, and the editor's "Video or map" starter places one as
 * SHADE's `shade:embed` widget. YouTube through its no-cookie address, Vimeo's player and OpenStreetMap's embed; no
 * Google Maps (Dimitri, 16 November 2026). The cookies are what each provider sets once its frame loads, as their own
 * statements describe them; the legal texts stay the site owner's.
 */

/** The module's consent categories, one per provider (`website.youtube`, `website.vimeo`, `website.maps`). */
export const EMBED_CONSENT_CATEGORIES = [
  {
    key: 'youtube',
    label: 'consent.youtube.label',
    description: 'consent.youtube.description',
    purpose: 'consent.youtube.purpose',
    hosts: ['https://www.youtube-nocookie.com'],
    cookies: [
      { name: 'YSC', firstParty: false, duration: 'session' as const },
      { name: 'VISITOR_INFO1_LIVE', firstParty: false, duration: { days: 180 } }
    ],
    privacyUrl: 'https://policies.google.com/privacy'
  },
  {
    key: 'vimeo',
    label: 'consent.vimeo.label',
    description: 'consent.vimeo.description',
    purpose: 'consent.vimeo.purpose',
    hosts: ['https://player.vimeo.com'],
    cookies: [{ name: 'vuid', firstParty: false, duration: { days: 730 } }],
    privacyUrl: 'https://vimeo.com/privacy'
  },
  {
    key: 'maps',
    label: 'consent.maps.label',
    description: 'consent.maps.description',
    purpose: 'consent.maps.purpose',
    hosts: ['https://www.openstreetmap.org'],
    cookies: [],
    privacyUrl: 'https://osmfoundation.org/wiki/Privacy_Policy'
  }
]
