// The fonts an html layer may use (docs/design/carousel-editor.md, "One renderer"). TikTok Sans is bundled
// (src/styles.css); the rest come from one Google Fonts stylesheet that every page drawing slides links.
export const FONTS = [
  'TikTok Sans',
  'Inter',
  'Archivo',
  'Archivo Black',
  'Anton',
  'Bebas Neue',
  'Oswald',
  'Montserrat',
  'Poppins',
  'Space Grotesk',
  'DM Sans',
  'Instrument Serif',
  'Newsreader',
  'Playfair Display',
  'DM Serif Display',
  'Caveat',
] as const

export type FontName = (typeof FONTS)[number]

// Each family's weights, as Google Fonts names them. Static families list theirs; variable ones a range.
const GOOGLE_AXES: Record<Exclude<FontName, 'TikTok Sans'>, string> = {
  Inter: 'wght@400..900',
  Archivo: 'wght@400..900',
  'Archivo Black': '',
  Anton: '',
  'Bebas Neue': '',
  Oswald: 'wght@400..700',
  Montserrat: 'wght@400..900',
  Poppins: 'wght@400;500;600;700;800;900',
  'Space Grotesk': 'wght@400..700',
  'DM Sans': 'wght@400..900',
  'Instrument Serif': 'ital@0;1',
  Newsreader: 'ital,wght@0,400..800;1,400..800',
  'Playfair Display': 'wght@400..900',
  'DM Serif Display': '',
  Caveat: 'wght@400..700',
}

const GOOGLE_FONTS_URL = `https://fonts.googleapis.com/css2?${Object.entries(GOOGLE_AXES)
  .map(([family, axes]) => `family=${family.replaceAll(' ', '+')}${axes && `:${axes}`}`)
  .join('&')}&display=swap`

/** The head links that load every slide font, for a route that draws slides. */
export const slideFontLinks = [
  { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
  { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' as const },
  { rel: 'stylesheet', href: GOOGLE_FONTS_URL },
]
