---
title: glendy 1.0: glendy shu yerda
summary: glendy ishga tushdi: oʻz ai agentingiz, erkin shakldagi karusel muharriri, instagram va facebookka rejalashtirish hamda oʻzingiz ishga tushira oladigan kod.
sourceHash: 17a0cde6d4e6
---
glendy rasman ishga tushdi. bu gʻoyalar, videolar va xom fotolarni lentada toʻxtab qaraladigan postlarga aylantirmoqchi, lekin matn bloklarini ikki soat surib oʻtirishni istamaydigan mualliflar uchun yaratilgan karusel studiyasi. hammasi mana bunday ishlaydi:

![Karusel muharriri: beshta slaydning hammasi freymli kanvas ustidagi Yakuniy karusel qatorida](/site/changelog/v1-0/editor.webp =1600x1283)

- **oʻz ai agentingizni ulang (mcp):** claude, chatgpt, cursor yoki hozir ishlatayotgan istalgan agentingizni ulang. agentingiz karusellarni noldan yaratishi, siz qarab turganingizda doskangizdagi slaydlarni jonli tuzatishi, shaxsiy uslublaringizni boshqarishi va postlarni rejalashtirishi mumkin. videoni aylantirsangiz, glendy uni karuselga aylantirish uchun toʻgʻridan-toʻgʻri agentingizga topshiradi.

![MCP sahifasi: Claude, ChatGPT, Claude Code, Codex CLI va qoʻlda ulanadigan klientlar uchun sozlash bosqichlari](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **chinakam erkin shakldagi karusel muharriri:** aqlli yoʻnaltiruvchi chiziqlar, bir nechta elementni tanlash, slaydlar orasida nusxalash/joylashtirish, "barcha slaydlarga qoʻshish", slayd maketlari (intriga, roʻyxat, iqtibos, harakatga chaqiruv), shaxsiy shriftlar, shakllar va foto sozlamalari bilan istagancha slayd yarating (20 ta slayd cheklovi yoʻq). istalgan karuselning `4:5`, `1:1` yoki `9:16` nusxasini yarating yoki shu brenddagi boshqa karuseldan freymlarni toʻgʻridan-toʻgʻri oling.
- **brend toʻplami, uslublar va yuklanganlar:** brendingiz rang va shriftlarini bir marta saqlang, ular muharrirda doim birinchi turadi. yoqqan istalgan karuselni qayta ishlatiladigan uslubga aylantiring va barcha fotolaringizni yuklanganlarda qidiriladigan qilib saqlang, shunda yangi karuselni ikki marta bosib boshlaysiz.
- **xavfsiz zonalar bilan lentada oldindan koʻrish:** joylash tugmasini bosishdan oldin yakuniy karuselingiz lentada aslida qanday turishini, xavfsiz zonalari bilan birga, tekshiring. shunda muhim narsa tavsif yoki tugma ortida qolib ketmaydi.

![Lentada oldindan koʻrish: telefonda slayd Instagram posti koʻrinishida, xavfsiz zonalar yoqilgan](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **avtopilotda joylash va rejalashtirish:** instagram va facebookka toʻgʻridan-toʻgʻri glendydan joylang, post tuzish oynasi yoki kontent taqvimidan oldindan rejalashtiring (yoki postlarni koʻchirish va rejalashtirishni agentingizga qoʻyib bering) va kuniga 3 marta avtomatik sinxronlash hamda istalgan payt bosiladigan yangilash tugmasi bilan `/posts` lentangizni yangi holatda saqlang.

![Dekabr uchun kontent taqvimi: joylangan va rejalashtirilgan Instagram va Facebook postlari](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **agentlar uchun oddiy narx:** obunasiz brendlaringiz uchun umumiy boʻlgan haftasiga 100 ta bepul mcp chaqiruvidan boshlang yoki agentingiz tinmay ishlayotganda bitta brendni 1 000 000 ta chaqiruv uchun $20/oy tarifiga oʻtkazing.
- **kodni oʻqing, oʻzingiz ishga tushiring:** glendy kodi githubda ochiq va MITNC-1.0 litsenziyasi ostida mavjud, shuning uchun u qanday ishlashini aniq koʻrishingiz va uni oʻz cloudflare hisobingizda ishga tushirishingiz mumkin. `SELF_HOSTING.md` sizni klonlashdan ishlab turgan joylashtirishgacha olib boradi, unda dasturlash agentingizga toʻgʻridan-toʻgʻri topshirsa boʻladigan boʻlim ham bor.
