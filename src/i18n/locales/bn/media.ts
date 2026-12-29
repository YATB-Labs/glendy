import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'চালান',
  pause: 'থামান',
  mute: 'মিউট করুন',
  unmute: 'আনমিউট করুন',
  volume: 'ভলিউম',
  seek: 'টাইমলাইনে সামনে-পেছনে যান',
  position: '{total}-এর মধ্যে {time}',
  speed: 'গতি {rate}×',
  wideView: 'চওড়া ভিউ',
  compactView: 'কমপ্যাক্ট ভিউ',
  fullScreen: 'ফুল স্ক্রিন',
  exitFullScreen: 'ফুল স্ক্রিন থেকে বেরিয়ে আসুন',
  cantPlay: 'এই ব্রাউজারে এই ফরম্যাটের ভিডিও চলে না। দেখতে হলে ডাউনলোড করুন।',

  open: '{name} খুলুন',
  previousFile: 'আগের ফাইল',
  nextFile: 'পরের ফাইল',
  filePosition: '{total}টির মধ্যে ফাইল {number}',
  noPreview: 'এই ফাইলটি এখানে দেখানো যায় না। খুলতে হলে ডাউনলোড করুন।',
  download: 'ডাউনলোড করুন',
} as const satisfies Translation<typeof en>
