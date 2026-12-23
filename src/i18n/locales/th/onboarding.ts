import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'ยินดีต้อนรับ',
  notYou: 'ไม่ใช่คุณใช่ไหม ออกจากระบบ',
  stepOf: 'ขั้นตอนที่ {step} จาก {total}',
  saveFailed: 'บันทึกไม่สำเร็จ ลองอีกครั้ง',
  youTitle: `ยินดีต้อนรับสู่ ${siteConfig.name}`,
  yourName: 'ชื่อของคุณ',
  useCaseQuestion: 'คุณทำคอนเทนต์ให้ใคร',
  useCaseCreator: 'ตัวเอง',
  useCaseCreatorHint: 'ฉันเป็นครีเอเตอร์',
  useCaseManager: 'ครีเอเตอร์หรือแบรนด์ที่ฉันดูแล',
  useCaseManagerHint: 'เอเจนซีหรือผู้จัดการ',
  referralQuestion: `คุณรู้จัก ${siteConfig.name} จากที่ไหน`,
  referralPlaceholder: 'เลือกหนึ่งข้อ',
  referralSearch: 'Google หรือเครื่องมือค้นหาอื่น',
  referralFriend: 'เพื่อนหรือเพื่อนร่วมงาน',
  referralPodcast: 'พอดแคสต์หรือจดหมายข่าว',
  referralOther: 'ที่อื่น',
  referralDetail: 'ที่ไหน (ไม่บังคับ)',
  brandTitle: 'ตั้งชื่อแบรนด์ของคุณ',
  brandManagerSubtitle: 'ใส่ชื่อครีเอเตอร์หรือแบรนด์แรกที่คุณดูแล',
  brandSubtitle: `${siteConfig.name} จะทำคอนเทนต์ให้กับแบรนด์นี้`,
  brandName: 'ชื่อแบรนด์',
  brandMoreLater: 'คุณเพิ่มแบรนด์อื่นได้ภายหลัง',
  brandTaken: 'คุณมีแบรนด์ชื่อ {name} อยู่แล้ว',
  connectTitle: 'เชื่อมต่อบัญชีของ {brand}',
  connectSoon: 'การเชื่อมต่อบัญชีจะมาเร็วๆ นี้',
  connectSkip: 'ข้ามไปก่อน',
} as const satisfies Translation<typeof en>
