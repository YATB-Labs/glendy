import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Αναπαραγωγή',
  pause: 'Παύση',
  mute: 'Σίγαση',
  unmute: 'Κατάργηση σίγασης',
  volume: 'Ένταση',
  seek: 'Μετακίνηση στον χρόνο',
  position: '{time} από {total}',
  speed: 'Ταχύτητα {rate}×',
  wideView: 'Ευρεία προβολή',
  compactView: 'Συμπαγής προβολή',
  fullScreen: 'Πλήρης οθόνη',
  exitFullScreen: 'Έξοδος από πλήρη οθόνη',
  cantPlay: 'Αυτό το πρόγραμμα περιήγησης δεν υποστηρίζει τη μορφή του βίντεο. Κατεβάστε το για να το δείτε.',

  open: 'Άνοιγμα: {name}',
  previousFile: 'Προηγούμενο αρχείο',
  nextFile: 'Επόμενο αρχείο',
  filePosition: 'Αρχείο {number} από {total}',
  noPreview: 'Αυτό το αρχείο δεν μπορεί να εμφανιστεί εδώ. Κατεβάστε το για να το ανοίξετε.',
  download: 'Λήψη',
} as const satisfies Translation<typeof en>
