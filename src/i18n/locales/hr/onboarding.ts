import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Dobrodošlica',
  notYou: 'Nisi ti? Odjavi se',
  stepOf: 'Korak {step} od {total}',
  saveFailed: 'Spremanje nije uspjelo. Pokušaj ponovno.',
  youTitle: `${siteConfig.name} ti želi dobrodošlicu`,
  yourName: 'Tvoje ime',
  useCaseQuestion: 'Za koga izrađuješ sadržaj?',
  useCaseCreator: 'Za sebe',
  useCaseCreatorHint: 'Sadržaj izrađujem ja',
  useCaseManager: 'Za kreatore ili brendove koje vodim',
  useCaseManagerHint: 'Agencija ili menadžer',
  referralQuestion: `Kako znaš za ${siteConfig.name}?`,
  referralPlaceholder: 'Odaberi',
  referralSearch: 'Google ili druga tražilica',
  referralFriend: 'Preporuka prijatelja ili kolege',
  referralPodcast: 'Podcast ili newsletter',
  referralOther: 'Negdje drugdje',
  referralDetail: 'Gdje? (nije obavezno)',
  brandTitle: 'Imenuj svoj brend',
  brandManagerSubtitle: 'Upiši ime prvog kreatora ili brenda koji vodiš.',
  brandSubtitle: `Za njega ${siteConfig.name} izrađuje sadržaj.`,
  brandName: 'Naziv brenda',
  brandMoreLater: 'Kasnije možeš dodati još brendova.',
  brandTaken: 'Već imaš brend s nazivom {name}.',
  connectTitle: 'Poveži račune za {brand}',
  connectSoon: 'Povezivanje računa stiže uskoro.',
  connectSkip: 'Preskoči zasad',
} as const satisfies Translation<typeof en>
