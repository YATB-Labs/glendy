import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blogg',
  pageTitle: `Blogg | ${siteConfig.name}`,
  description: `Guider fra ${siteConfig.name} for deg som lager innhold: slik gjør du videoer om til karuseller og vokser på Instagram og TikTok.`,
  siteName: `${siteConfig.name}-bloggen`,
  category: 'Kategori',
  search: 'Søk i innleggene',
  searchPlaceholder: 'Søk',
  empty: 'Ingen innlegg ennå',
  noMatches: 'Ingen innlegg passer til søket. Fjern filtrene for å se alle innleggene.',
  minRead: '{minutes} min lesetid',
  ctaHeadline: 'Publiser mer. Voks raskere. Jobb mindre.',
  breadcrumb: 'Brødsmulesti',
  breadcrumbBlog: 'blogg',
  contents: 'Innholdsfortegnelse',
  onThisPage: 'På denne siden',
  published: 'Publisert {date}',
  updated: 'Oppdatert {date}',
  tldr: 'Kort fortalt',
  faq: 'Vanlige spørsmål',
  related: 'Relaterte innlegg',
  ratio: 'Sideforhold',
  ratioLandscape: 'Liggende',
  ratioSquare: 'Kvadratisk',
  ratioPortrait: 'Stående',
  ratioTallest: 'Høyeste format',
} as const satisfies Translation<typeof en>
