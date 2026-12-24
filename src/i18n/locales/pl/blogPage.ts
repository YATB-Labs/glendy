import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Poradniki ${siteConfig.name} dla twórców: jak zamieniać filmy w karuzele i rozwijać się na Instagramie i TikToku.`,
  siteName: `Blog ${siteConfig.name}`,
  category: 'Kategoria',
  search: 'Szukaj wpisów',
  searchPlaceholder: 'Szukaj',
  empty: 'Nie ma jeszcze wpisów',
  noMatches: 'Żaden wpis nie pasuje do wyszukiwania. Wyczyść filtry, aby zobaczyć wszystkie wpisy.',
  minRead: '{minutes} min czytania',
  ctaHeadline: 'Publikuj więcej. Rośnij szybciej. Pracuj mniej.',
  breadcrumb: 'Ścieżka nawigacji',
  breadcrumbBlog: 'blog',
  contents: 'Spis treści',
  onThisPage: 'Na tej stronie',
  published: 'Opublikowano {date}',
  updated: 'Zaktualizowano {date}',
  tldr: 'W skrócie',
  faq: 'Najczęstsze pytania',
  related: 'Podobne wpisy',
  ratio: 'Proporcje obrazu',
  ratioLandscape: 'Poziom',
  ratioSquare: 'Kwadrat',
  ratioPortrait: 'Pion',
  ratioTallest: 'Najwyższy',
} as const satisfies Translation<typeof en>
