import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Bienvenida',
  notYou: '¿No eres tú? Cerrar sesión',
  stepOf: 'Paso {step} de {total}',
  saveFailed: 'No se pudo guardar. Inténtalo de nuevo.',

  youTitle: `Te damos la bienvenida a ${siteConfig.name}`,
  yourName: 'Tu nombre',
  useCaseQuestion: '¿Para quién creas contenido?',
  useCaseCreator: 'Para mí',
  useCaseCreatorHint: 'Soy quien crea el contenido',
  useCaseManager: 'Creadores o marcas que gestiono',
  useCaseManagerHint: 'Agencia o representante',
  referralQuestion: `¿Cómo conociste ${siteConfig.name}?`,
  referralPlaceholder: 'Elige una opción',
  referralSearch: 'Google u otro buscador',
  referralFriend: 'Un amigo o colega',
  referralPodcast: 'Un pódcast o boletín',
  referralOther: 'En otro sitio',
  referralDetail: '¿Dónde? (opcional)',

  brandTitle: 'Ponle nombre a tu marca',
  brandManagerSubtitle: 'Nombra el primer creador o marca que gestionas.',
  brandSubtitle: `Para esto crea contenido ${siteConfig.name}.`,
  brandName: 'Nombre de la marca',
  brandMoreLater: 'Puedes añadir más marcas después.',
  brandTaken: 'Ya tienes una marca llamada {name}.',

  connectTitle: 'Conecta las cuentas de {brand}',
  connectSoon: 'Las conexiones de cuentas llegarán próximamente.',
  connectSkip: 'Omitir por ahora',
  agentTitle: 'Conecta tu agente de IA',
  agentHelp: '¿Problemas con la conexión? Escribe a <link>{email}</link>',
} as const satisfies Translation<typeof en>
