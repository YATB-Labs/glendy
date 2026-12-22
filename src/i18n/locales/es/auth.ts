import type { Translation } from '#/i18n/catalogs'
import type en from '../en/auth'

export default {
  email: 'Correo electrónico',
  password: 'Contraseña',
  continueGoogle: 'Continuar con Google',
  or: 'o',
  codeSent: 'Enviamos un código de 6 dígitos a {email}.',
  code: 'Código',
  otherEmail: 'Usar otro correo',

  loginTitle: 'Iniciar sesión',
  checkEmailTitle: 'Revisa tu correo',
  newHere: '¿Primera vez aquí? <link>Crea una cuenta</link>',
  signupsClosed: 'El registro está cerrado.',
  emailCode: 'Enviarme un código',
  usePassword: 'Usar una contraseña',
  useCode: 'Prefiero un código por correo',

  signupPageTitle: 'Crear cuenta',
  signupTitle: 'Crea tu cuenta',
  haveAccount: '¿Ya tienes una? <link>Inicia sesión</link>',
  createAccount: 'Crear cuenta',
  passwordNotSaved: 'Tu cuenta está lista, pero no se guardó tu contraseña. Pulsa el botón otra vez para reintentar.',

  errorRateLimited: 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.',
  errorCredentials: 'Correo o contraseña incorrectos',
  errorInvalidEmail: 'Correo no válido',
  errorEmailNotVerified: 'Correo sin verificar',
  errorInvalidOtp: 'Código incorrecto',
  errorOtpExpired: 'El código caducó',
  errorTooManyAttempts: 'Demasiados intentos',
  errorCaptchaFailed: 'Falló la verificación del captcha',
  errorCaptchaMissing: 'Falta la respuesta del captcha',
  errorCaptchaUnknown: 'Algo salió mal',
  errorCreateUser: 'No se pudo crear el usuario',
  errorCreateSession: 'No se pudo iniciar la sesión',
  errorProviderNotFound: 'Proveedor no encontrado',
} as const satisfies Translation<typeof en>
