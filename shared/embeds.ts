/*
 * The outside players and maps a page may hold (SHADE decision 0018 point 6): each provider is a consent category of
 * this plugin, so the site asks the visitor before it loads, and the editor's "Video or map" starter places one as
 * SHADE's `shade:embed` widget. YouTube through its no-cookie address, Vimeo's player and OpenStreetMap's embed; no
 * Google Maps (Dimitri, 16 November 2026). The cookies are what each provider sets once its frame loads, as their own
 * statements describe them; the legal texts stay the site owner's.
 */

/** The plugin's consent categories, one per provider (`website.youtube`, `website.vimeo`, `website.maps`). */
export const EMBED_CONSENT_CATEGORIES = [
  {
    key: 'youtube',
    label: { nl: 'YouTube-video\'s', en: 'YouTube videos' },
    description: { nl: 'Video\'s van YouTube die op de pagina\'s staan.', en: 'Videos from YouTube placed on the pages.' },
    purpose: { nl: 'De video afspelen waar je op klikt. YouTube krijgt dan je IP-adres en zet cookies om het afspelen te meten.', en: 'Play the video you click. YouTube then gets your IP address and sets cookies to measure playback.' },
    hosts: ['https://www.youtube-nocookie.com'],
    cookies: [
      { name: 'YSC', firstParty: false, duration: 'session' as const },
      { name: 'VISITOR_INFO1_LIVE', firstParty: false, duration: { days: 180 } }
    ],
    privacyUrl: 'https://policies.google.com/privacy'
  },
  {
    key: 'vimeo',
    label: { nl: 'Vimeo-video\'s', en: 'Vimeo videos' },
    description: { nl: 'Video\'s van Vimeo die op de pagina\'s staan.', en: 'Videos from Vimeo placed on the pages.' },
    purpose: { nl: 'De video afspelen waar je op klikt. Vimeo krijgt dan je IP-adres en zet een cookie om je te herkennen.', en: 'Play the video you click. Vimeo then gets your IP address and sets a cookie to recognise you.' },
    hosts: ['https://player.vimeo.com'],
    cookies: [{ name: 'vuid', firstParty: false, duration: { days: 730 } }],
    privacyUrl: 'https://vimeo.com/privacy'
  },
  {
    key: 'maps',
    label: { nl: 'Kaarten van OpenStreetMap', en: 'OpenStreetMap maps' },
    description: { nl: 'Kaarten van OpenStreetMap die op de pagina\'s staan.', en: 'Maps from OpenStreetMap placed on the pages.' },
    purpose: { nl: 'De kaart tonen. OpenStreetMap krijgt dan je IP-adres om de kaart te sturen.', en: 'Show the map. OpenStreetMap then gets your IP address to send the map.' },
    hosts: ['https://www.openstreetmap.org'],
    cookies: [],
    privacyUrl: 'https://osmfoundation.org/wiki/Privacy_Policy'
  }
]
