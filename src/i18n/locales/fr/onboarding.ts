import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Bienvenue',
  notYou: 'Ce n’est pas vous ? Se déconnecter',
  stepOf: 'Étape {step} sur {total}',
  saveFailed: 'Impossible d’enregistrer. Réessayez.',
  youTitle: `Bienvenue sur ${siteConfig.name}`,
  yourName: 'Votre nom',
  useCaseQuestion: 'Pour qui créez-vous du contenu ?',
  useCaseCreator: 'Pour moi',
  useCaseCreatorHint: 'Je crée mon propre contenu',
  useCaseManager: 'Pour des créateurs ou des marques que je gère',
  useCaseManagerHint: 'Agence ou manager',
  referralQuestion: `Comment avez-vous connu ${siteConfig.name} ?`,
  referralPlaceholder: 'Choisissez une réponse',
  referralSearch: 'Google ou un autre moteur de recherche',
  referralFriend: 'Un proche ou un collègue',
  referralPodcast: 'Un podcast ou une newsletter',
  referralOther: 'Autrement',
  referralDetail: 'Où ? (facultatif)',
  brandTitle: 'Donnez un nom à votre marque',
  brandManagerSubtitle: 'Indiquez le nom du premier créateur ou de la première marque que vous gérez.',
  brandSubtitle: `C’est pour elle que ${siteConfig.name} crée du contenu.`,
  brandName: 'Nom de la marque',
  brandMoreLater: 'Vous pourrez ajouter d’autres marques plus tard.',
  brandTaken: 'Vous avez déjà une marque nommée {name}.',
  connectTitle: 'Connectez les comptes de la marque {brand}',
  connectSoon: 'La connexion de comptes arrive bientôt.',
  connectSkip: 'Passer pour l’instant',
} as const satisfies Translation<typeof en>
