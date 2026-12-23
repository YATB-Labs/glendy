import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'Boas-vindas',
  notYou: 'Não é você? Sair',
  stepOf: 'Etapa {step} de {total}',
  saveFailed: 'Não foi possível salvar. Tente de novo.',
  youTitle: `Boas-vindas ao ${siteConfig.name}`,
  yourName: 'Seu nome',
  useCaseQuestion: 'Para quem você cria conteúdo?',
  useCaseCreator: 'Para mim',
  useCaseCreatorHint: 'Eu crio o conteúdo',
  useCaseManager: 'Para criadores ou marcas que gerencio',
  useCaseManagerHint: 'Agência ou gestão de perfis',
  referralQuestion: `Como você conheceu o ${siteConfig.name}?`,
  referralPlaceholder: 'Escolha uma opção',
  referralSearch: 'Google ou outro buscador',
  referralFriend: 'Amigos ou colegas',
  referralPodcast: 'Um podcast ou uma newsletter',
  referralOther: 'Em outro lugar',
  referralDetail: 'Onde? (opcional)',
  brandTitle: 'Dê um nome à sua marca',
  brandManagerSubtitle: 'Informe o nome do primeiro criador ou da primeira marca que você gerencia.',
  brandSubtitle: `É para ela que o ${siteConfig.name} cria conteúdo.`,
  brandName: 'Nome da marca',
  brandMoreLater: 'Você pode adicionar mais marcas depois.',
  brandTaken: 'Você já tem uma marca chamada {name}.',
  connectTitle: 'Conecte as contas de {brand}',
  connectSoon: 'A conexão de contas chega em breve.',
  connectSkip: 'Pular por enquanto',
} as const satisfies Translation<typeof en>
