---
title: glendy 1.0: glendy sudah hadir
summary: glendy sudah rilis: pakai agen ai anda sendiri, editor carousel bebas bentuk, penjadwalan ke instagram dan facebook, dan kode yang bisa anda jalankan sendiri.
sourceHash: 17a0cde6d4e6
---
glendy resmi dirilis. ini studio carousel untuk kreator yang ingin mengubah ide, video, dan foto mentah jadi postingan yang bikin orang berhenti scroll, tanpa menghabiskan dua jam menggeser-geser kotak teks. begini cara kerjanya:

![Editor carousel, dengan kelima slide di strip Carousel final di atas kanvas berisi frame](/site/changelog/v1-0/editor.webp =1600x1283)

- **pakai agen ai anda sendiri (mcp):** hubungkan claude, chatgpt, cursor, atau agen apa pun yang sudah anda pakai. agen anda bisa membuat carousel dari nol, mengutak-atik slide langsung di papan sambil anda menonton, mengelola gaya kustom anda, dan menjadwalkan postingan. dan saat anda mengonversi video, glendy langsung menyerahkannya ke agen anda untuk dijadikan carousel.

![Halaman MCP, dengan langkah penyiapan untuk Claude, ChatGPT, Claude Code, Codex CLI, dan klien manual](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **editor carousel yang benar-benar bebas bentuk:** buat slide sebanyak yang anda mau (tanpa batas 20 slide) dengan panduan pintar, pilih banyak sekaligus, salin/tempel antarslide, "tambahkan ke semua slide", tata letak slide (hook, daftar, kutipan, ajakan bertindak), font kustom, bentuk, dan penyesuaian foto. duplikat carousel apa pun ke `4:5`, `1:1`, atau `9:16`, atau ambil frame langsung dari carousel lain di merek yang sama.
- **kit merek, gaya & unggahan:** simpan warna dan font merek anda sekali saja supaya selalu muncul paling depan di editor, ubah carousel favorit anda jadi gaya yang bisa dipakai lagi, dan simpan semua foto di unggahan supaya mudah dicari dan anda bisa memulai carousel baru dalam dua klik.
- **pratinjau feed dengan zona aman:** cek bagaimana carousel final anda benar-benar tampil di feed, lengkap dengan zona aman, sebelum anda menekan tombol terbitkan, supaya tidak ada hal penting yang tertutup caption atau tombol.

![Pratinjau feed, menampilkan slide di ponsel sebagai postingan Instagram dengan zona aman aktif](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **terbitkan & jadwalkan secara otomatis:** posting ke instagram dan facebook langsung dari glendy, jadwalkan jauh hari dari halaman penyusun postingan atau kalender konten (atau biarkan agen anda memindahkan dan menjadwalkan postingan untuk anda), dan jaga feed `/posts` anda tetap segar dengan sinkronisasi otomatis 3x sehari plus tombol muat ulang kapan pun anda perlu.

![Kalender konten untuk bulan Desember, dengan postingan Instagram dan Facebook yang sudah terbit dan yang dijadwalkan](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **harga agen yang simpel:** mulai dengan 100 panggilan mcp gratis setiap minggu untuk semua merek anda yang belum berlangganan, atau pindahkan satu merek ke $20/bln untuk 1.000.000 panggilan saat agen anda sedang bekerja nonstop.
- **baca kodenya, jalankan sendiri:** kode glendy terbuka untuk umum di github dan kode sumbernya tersedia di bawah lisensi MITNC-1.0, jadi anda bisa melihat persis cara kerjanya dan menjalankannya di akun cloudflare anda sendiri. `SELF_HOSTING.md` memandu anda dari clone sampai deployment yang aktif, dengan satu bagian yang bisa langsung anda serahkan ke agen coding anda.
