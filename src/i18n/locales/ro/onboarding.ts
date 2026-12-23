import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Bun venit',
  notYou: 'Nu ești tu? Deconectează-te',
  stepOf: 'Pasul {step} din {total}',
  saveFailed: 'Nu s-a putut salva. Încearcă din nou.',
  youTitle: `Bun venit la ${siteConfig.name}`,
  yourName: 'Numele tău',
  useCaseQuestion: 'Pentru cine creezi conținut?',
  useCaseCreator: 'Pentru mine',
  useCaseCreatorHint: 'Eu creez conținutul',
  useCaseManager: 'Pentru creatori sau branduri pe care le gestionez',
  useCaseManagerHint: 'Agenție sau manager',
  referralQuestion: `Cum ai aflat de ${siteConfig.name}?`,
  referralPlaceholder: 'Alege o opțiune',
  referralSearch: 'Google sau alt motor de căutare',
  referralFriend: 'De la prieteni sau colegi',
  referralPodcast: 'Un podcast sau un newsletter',
  referralOther: 'Din altă parte',
  referralDetail: 'De unde? (opțional)',
  brandTitle: 'Dă un nume brandului tău',
  brandManagerSubtitle: 'Numește primul creator sau brand pe care îl gestionezi.',
  brandSubtitle: `Pentru acest brand creează ${siteConfig.name} conținut.`,
  brandName: 'Numele brandului',
  brandMoreLater: 'Poți adăuga mai multe branduri mai târziu.',
  brandTaken: 'Ai deja un brand numit {name}.',
  connectTitle: 'Conectează conturile pentru {brand}',
  connectSoon: 'Conectarea conturilor vine în curând.',
  connectSkip: 'Omite deocamdată',
} as const satisfies Translation<typeof en>
