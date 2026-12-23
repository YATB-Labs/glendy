import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Warna',
  noColors: 'Belum ada warna merek.',
  colorList: 'Warna merek',
  removeColor: 'Hapus warna {color}',
  pickColorTitle: 'Pilih warna',
  pickColor: 'Pilih warna merek',
  colorHex: 'Hex warna merek',
  addColor: 'Tambah warna',
  errorHex: 'Masukkan warna hex 6 digit seperti #548cff.',
  errorTooMany: 'Anda bisa menyimpan hingga {max} warna merek.',
  errorSave: 'Kit merek Anda gagal disimpan. Coba lagi.',
  fonts: 'Font',
  noFonts: 'Belum ada font merek.',
  fontList: 'Font merek',
  removeFont: 'Hapus font {font}',
  chooseFonts: 'Pilih font merek',
  pickFonts: 'Pilih font merek',
} as const satisfies Translation<typeof en>
