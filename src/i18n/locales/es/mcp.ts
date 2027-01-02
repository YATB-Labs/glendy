import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/mcp'

export default {
  // The sheet that hands a video to the creator’s own agent.
  handoffEyebrow: 'Convertir en carrusel',
  handoffUntitled: 'Video sin título',
  handoffStyleNone: 'Ninguno',
  handoffStyleNoneDetail: 'Tu agente elige un diseño que encaje con el video',
  handoffStyleNoneTopic: 'Tu agente elige un diseño que encaje con el tema',
  handoffCopyPrompt: 'Copiar prompt',
  handoffShowLess: 'Ver menos',
  handoffConnectFirst: `Conecta ${siteConfig.name} a tu app de IA para ver el prompt`,
  handoffCheckFailed: 'No se pudieron comprobar tus agentes conectados. Intentándolo de nuevo…',

  // How to connect an agent, in onboarding, on the MCP page and in the sheet.
  connectPaste: 'Pega este prompt en tu agente de IA',
  connectWaiting: 'Esperando a que tu agente se conecte…',
  connectChecking: 'Sesión iniciada. Esperando a que tu agente compruebe la conexión…',
  connectDone: `${siteConfig.name} está conectado`,
  startTitle: `¿Es tu primera vez en ${siteConfig.name}?`,
  startPaste: 'Pega este prompt en tu chat para aprender a dar los primeros pasos',

  // The MCP page.
  pageConnectTitle: 'Conectar un agente',
  pageQuotaUsed: 'Ya usaste las {limit} llamadas MCP gratuitas de esta semana.',
  pageQuotaPlanBrands: 'Las marcas con plan mensual siguen funcionando.',
  pageSubscribe: 'Suscribirse',
  pageAgentsTitle: 'Agentes conectados',
  pageNoAgents: 'Todavía no hay agentes conectados',
  pageDisconnectFailed: 'No se pudo desconectar el agente. Inténtalo de nuevo en un momento.',
  pagePastePrompt: 'Pega este prompt en un chat nuevo',
  pageShowAll: 'Ver todo',
  pageTutorialTitle: 'Video tutorial',
  pageTutorialVideo: `Cómo usar ${siteConfig.name}`,
  pageTutorialSoon: 'Próximamente',
  pageUnlimitedPlan: 'Plan mensual · Llamadas MCP ilimitadas',
  pageUsage: '{used} / {limit} llamadas MCP gratuitas · Se reinicia el {date} UTC',
  pageAgentConnected: 'Conectado el {date}',
  pageAgentLastUsed: 'Último uso el {date}',
  pageDisconnect: 'Desconectar',
  pageDisconnecting: 'Desconectando…',

  // The OAuth consent page, where the creator lets an agent in.
  consentHead: `Conectar con ${siteConfig.name}`,
  consentInvalid: 'No se puede conectar esta aplicación',
  consentTitle: 'Conectar {client}',
  consentWants: `{client} quiere acceder a tu cuenta de ${siteConfig.name}.`,
  consentSignedInAs: 'Sesión iniciada como {email}',
  consentReturnsTo: 'Vuelve a {host}',
  consentRead: 'Leer tus marcas, estilos, archivos y publicaciones',
  consentEdit: 'Crear, editar, exportar y eliminar carruseles y estilos',
  consentUploads: 'Añadir y eliminar archivos',
  consentPublish: 'Publicar y programar publicaciones en tus cuentas conectadas',
  consentTeam: 'Invitar a personas, cambiar roles y ver la facturación en los equipos que gestionas',
  consentReplies: 'Crear, cambiar y eliminar tus respuestas automáticas',
  consentAllow: 'Permitir',
  consentConnecting: 'Conectando…',
  consentAllowFailed: 'No se pudo completar la autorización. Inténtalo de nuevo.',
  consentUnknownClient: 'Cliente MCP desconocido. Pide a tu agente que vuelva a conectarse.',
  consentBadRedirect: 'La URL de redirección no está registrada para este cliente.',
  consentBadRequest: 'La solicitud de la aplicación no es válida. Pide a tu agente que vuelva a conectarse.',
  consentBadScope: 'El permiso solicitado no es compatible.',
  consentBadTarget: 'El recurso no corresponde a este servidor MCP.',
  consentUnverified: 'Verifica tu correo antes de conectar un agente.',
  consentCancelFailed: 'No se pudo cancelar la autorización. Cierra esta pestaña para abortar.',
} as const satisfies Translation<typeof en>
