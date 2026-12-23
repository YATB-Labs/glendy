import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Välkommen',
  notYou: 'Är det inte du? Logga ut',
  stepOf: 'Steg {step} av {total}',
  saveFailed: 'Det gick inte att spara. Försök igen.',
  youTitle: `Välkommen till ${siteConfig.name}`,
  yourName: 'Ditt namn',
  useCaseQuestion: 'Vem skapar du innehåll åt?',
  useCaseCreator: 'Mig själv',
  useCaseCreatorHint: 'Det är jag som är kreatören',
  useCaseManager: 'Kreatörer eller varumärken jag företräder',
  useCaseManagerHint: 'Byrå eller manager',
  referralQuestion: `Hur hörde du talas om ${siteConfig.name}?`,
  referralPlaceholder: 'Välj ett alternativ',
  referralSearch: 'Google eller en annan sökmotor',
  referralFriend: 'En vän eller kollega',
  referralPodcast: 'En podd eller ett nyhetsbrev',
  referralOther: 'Någon annanstans',
  referralDetail: 'Var? (valfritt)',
  brandTitle: 'Namnge ditt varumärke',
  brandManagerSubtitle: 'Ange namnet på den första kreatören eller det första varumärket du företräder.',
  brandSubtitle: `Det är det här som ${siteConfig.name} skapar innehåll för.`,
  brandName: 'Varumärkets namn',
  brandMoreLater: 'Du kan lägga till fler varumärken senare.',
  brandTaken: 'Du har redan ett varumärke som heter {name}.',
  connectTitle: 'Anslut konton för {brand}',
  connectSoon: 'Snart går det att ansluta konton.',
  connectSkip: 'Hoppa över så länge',
} as const satisfies Translation<typeof en>
