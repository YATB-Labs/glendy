import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `A ${siteConfig.name} útmutatói tartalomkészítőknek: hogyan lesz a videókból karusszel, és hogyan növekedhetsz az Instagramon és a TikTokon.`,
  siteName: `A ${siteConfig.name} blogja`,
  category: 'Kategória',
  search: 'Keresés a cikkek között',
  searchPlaceholder: 'Keresés',
  empty: 'Még nincsenek cikkek',
  noMatches: 'Nincs a keresésnek megfelelő cikk. Töröld a szűrőket, hogy mindet lásd.',
  minRead: '{minutes} perc olvasás',
  ctaHeadline: 'Több bejegyzés. Gyorsabb növekedés. Kevesebb munka.',
  breadcrumb: 'Navigációs útvonal',
  breadcrumbBlog: 'blog',
  contents: 'Tartalomjegyzék',
  onThisPage: 'Ezen az oldalon',
  published: 'Megjelent: {date}',
  updated: 'Frissítve: {date}',
  tldr: 'Röviden',
  faq: 'GYIK',
  related: 'Kapcsolódó cikkek',
  ratio: 'Képarány',
  ratioLandscape: 'Fekvő',
  ratioSquare: 'Négyzet',
  ratioPortrait: 'Álló',
  ratioTallest: 'Legmagasabb',
} as const satisfies Translation<typeof en>
