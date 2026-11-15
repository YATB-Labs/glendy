// Single place for product name and marketing copy, so branding can change without touching pages.
export const siteConfig = {
  name: 'Glendy',
  url: 'https://glendy.ai',
  company: 'YK Labs Inc.',
  contactEmail: 'support@glendy.ai',
  tagline: 'A short, clear promise goes here.',
  description:
    'One or two sentences about what this product does and who it helps. Replace once the product direction is set.',
  highlights: [
    { title: 'First benefit', body: 'A sentence describing the first thing people get.' },
    { title: 'Second benefit', body: 'A sentence describing the second thing people get.' },
    { title: 'Third benefit', body: 'A sentence describing the third thing people get.' },
  ],
} as const
