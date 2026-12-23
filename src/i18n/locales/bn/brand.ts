import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'রং',
  noColors: 'এখনও কোনো ব্র্যান্ডের রং নেই।',
  colorList: 'ব্র্যান্ডের রং',
  removeColor: '{color} রংটি সরান',
  pickColorTitle: 'একটি রং বেছে নিন',
  pickColor: 'ব্র্যান্ডের রং বেছে নিন',
  colorHex: 'ব্র্যান্ডের রঙের হেক্স কোড',
  addColor: 'রং যোগ করুন',
  errorHex: '#548cff-এর মতো 6 অক্ষরের একটি হেক্স রং লিখুন।',
  errorTooMany: 'আপনি সর্বোচ্চ {max}টি ব্র্যান্ডের রং সেভ করতে পারবেন।',
  errorSave: 'আপনার ব্র্যান্ড কিট সেভ করা যায়নি। আবার চেষ্টা করুন।',
  fonts: 'ফন্ট',
  noFonts: 'এখনও কোনো ব্র্যান্ডের ফন্ট নেই।',
  fontList: 'ব্র্যান্ডের ফন্ট',
  removeFont: '{font} ফন্টটি সরান',
  chooseFonts: 'ব্র্যান্ডের ফন্ট বেছে নিন',
  pickFonts: 'ব্র্যান্ডের ফন্ট বেছে নিন',
} as const satisfies Translation<typeof en>
