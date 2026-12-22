import type { Translation } from '#/i18n/catalogs'
import type en from '../en/billing'

export default {
  noCharge: 'No se hizo ningún cargo. El plan mensual sigue disponible abajo.',
  brand: 'Marca',

  planMonthly: 'Mensual',
  planPastDue: 'Pago atrasado',
  planCancels: 'Se cancela el {date}',
  planActive: 'Activo',
  planBlocked: '{brand} usó las {limit} llamadas de este periodo. Añade llamadas para continuar.',
  planPaymentFailed: 'El último pago falló. Actualiza tu método de pago para reactivar el plan. Mientras tanto se aplican las llamadas gratuitas semanales.',
  // Follows the number of calls.
  planCallsLeft: 'llamadas restantes',
  planCallsOnHold: 'llamadas en pausa',
  planUsageLabel: 'Llamadas usadas en este periodo',
  planUsage: '{used} / {limit} llamadas',
  planUnits: '{quantity} × 1 M de llamadas',
  planPerMonth: '${amount}/mes',
  planEnds: 'Termina el {date}',
  planRenews: 'Se renueva el {date}',
  planUpdatePayment: 'Actualizar pago',
  planAddCalls: 'Añadir llamadas',
  planManage: 'Gestionar suscripción',

  cardPrice: '{price}/mes por 1 M de llamadas MCP',
  cardSubscribe: 'Suscribirse · {price}/mes por 1 M de llamadas',
  cardOpening: 'Abriendo el pago…',
  cardUnavailable: 'Los planes mensuales no están disponibles ahora. Inténtalo más tarde.',
  cardCheckoutFailed: 'No se abrió la página de pago. Inténtalo de nuevo en un momento.',
  cardPortalFailed: 'No se abrió el portal de facturación. Inténtalo de nuevo en un momento.',
  returnedOn: 'El plan mensual está activo para {brand}.',
  returnedTurningOn: 'Activando el plan mensual',
  returnedSlow: 'Está tardando más de lo normal. Actualiza la página en un minuto.',
  returnedConfirming: 'Confirmando con Stripe…',

  freeTitle: 'Gratis',
  freeAllowance: '{limit} llamadas MCP / semana',
  freeExhausted: 'Ya usaste las {limit} llamadas MCP gratuitas de esta semana. Suscríbete abajo para tener 1 M de llamadas al mes o espera al reinicio del lunes.',
  freeUsage: '{used} / {limit} llamadas MCP gratuitas esta semana',
  freeUsageLabel: 'Llamadas MCP gratuitas usadas esta semana',
  freeResets: 'Se reinicia el {date} · 00:00 UTC',
  freeShared: 'Compartidas entre tus marcas sin plan mensual.',
} as const satisfies Translation<typeof en>
