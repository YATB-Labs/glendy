import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Benvinguda',
  notYou: 'No ets tu? Tanca la sessió',
  stepOf: 'Pas {step} de {total}',
  saveFailed: 'No s’ha pogut desar. Torna-ho a provar.',
  youTitle: `Et donem la benvinguda a ${siteConfig.name}`,
  yourName: 'El teu nom',
  useCaseQuestion: 'Per a qui crees contingut?',
  useCaseCreator: 'Per a mi',
  useCaseCreatorHint: 'El contingut és meu',
  useCaseManager: 'Per a creadors o marques que gestiono',
  useCaseManagerHint: 'Agència o gestió de comptes',
  referralQuestion: `Com has conegut ${siteConfig.name}?`,
  referralPlaceholder: 'Tria una opció',
  referralSearch: 'Google o un altre cercador',
  referralFriend: 'Una amistat o algú de la feina',
  referralPodcast: 'Un pòdcast o un butlletí',
  referralOther: 'En un altre lloc',
  referralDetail: 'On? (opcional)',
  brandTitle: 'Posa nom a la teva marca',
  brandManagerSubtitle: 'Posa el nom del primer creador o marca que gestiones.',
  brandSubtitle: `${siteConfig.name} crearà contingut per a aquesta marca.`,
  brandName: 'Nom de la marca',
  brandMoreLater: 'Més endavant pots afegir més marques.',
  brandTaken: 'Ja tens una marca que es diu {name}.',
  connectTitle: 'Connecta els comptes de la marca {brand}',
  connectSoon: 'Aviat podràs connectar comptes.',
  connectSkip: 'Omet-ho de moment',
} as const satisfies Translation<typeof en>
