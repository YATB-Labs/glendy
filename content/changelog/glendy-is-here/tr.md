---
title: glendy 1.0: glendy burada
summary: glendy yayında: kendi yapay zeka ajanını getir, serbest biçimli carousel düzenleyiciyi kullan, instagram ve facebook’a gönderi planla, kodu da kendin çalıştır.
sourceHash: 17a0cde6d4e6
---
glendy artık resmen yayında. fikirleri, videoları ve ham fotoğrafları, iki saat boyunca metin kutusu itelemeden kaydırmayı durduran gönderilere dönüştürmek isteyen içerik üreticileri için yapılmış bir carousel stüdyosu. her şey şöyle işliyor:

![Carousel düzenleyici; beş slaytın tümü, çerçevelerle dolu tuvalin üstündeki Final carousel şeridinde](/site/changelog/v1-0/editor.webp =1600x1283)

- **kendi yapay zeka ajanını getir (mcp):** claude, chatgpt, cursor veya zaten kullandığın herhangi bir ajanı bağla. ajanın sıfırdan carousel yapabilir, sen izlerken panonda slaytları canlı olarak düzeltebilir, özel stillerini yönetebilir ve gönderi planlayabilir. bir videoyu dönüştürdüğünde ise glendy onu carousele çevirmesi için doğrudan ajanına verir.

![Claude, ChatGPT, Claude Code, Codex CLI ve elle ayarlanan istemciler için kurulum adımlarının olduğu MCP sayfası](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **gerçekten serbest biçimli bir carousel düzenleyici:** akıllı kılavuzlar, çoklu seçim, slaytlar arasında kopyala yapıştır, “tüm slaytlara ekle”, slayt düzenleri (giriş, liste, alıntı, harekete çağrı), özel yazı tipleri, şekiller ve fotoğraf ayarlarıyla istediğin kadar slayt hazırla (20 slayt sınırı yok). istediğin carouseli `4:5`, `1:1` veya `9:16` olarak çoğalt ya da aynı markanın başka bir carouselinden doğrudan çerçeve getir.
- **marka kiti, stiller ve yüklemeler:** marka renklerini ve yazı tiplerini bir kez kaydet, düzenleyicide hep ilk sırada olsunlar; sevdiğin herhangi bir carouseli yeniden kullanılabilir bir stile dönüştür ve tüm fotoğraflarını yüklemelerde aranabilir tut, böylece iki tıklamayla yeni bir carousele başla.
- **güvenli alanlarla akış önizlemesi:** yayınla’ya basmadan önce final carouselinin akışta gerçekten nasıl durduğuna, güvenli alanlar dahil, bak; önemli hiçbir şey açıklamanın veya bir düğmenin arkasında kalmasın.

![Güvenli alanlar açıkken bir slaytı telefonda Instagram gönderisi olarak gösteren akış önizlemesi](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **otomatik pilotta yayınla ve planla:** doğrudan glendy’den instagram ve facebook’ta paylaş, gönderi penceresinden veya içerik takviminden ileriye dönük planla (ya da gönderileri ajanın senin yerine taşıyıp planlasın) ve `/posts` akışını günde 3 kez otomatik eşitleme ve istediğin an basabileceğin yenileme düğmesiyle güncel tut.

![Yayınlanmış ve planlanmış Instagram ve Facebook gönderileriyle aralık ayı içerik takvimi](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **ajanlar için basit fiyatlandırma:** aboneliği olmayan markalarının tümü için haftada toplam 100 ücretsiz mcp çağrısıyla başla ya da ajanın durmadan çalıştığında bir markayı ayda 20 USD’ye 1.000.000 çağrıya geçir.
- **kodu oku, kendin çalıştır:** glendy’nin kodu github’da herkese açık ve kaynağı MITNC-1.0 lisansıyla erişilebilir; yani tam olarak nasıl çalıştığını görebilir ve kendi cloudflare hesabında çalıştırabilirsin. `SELF_HOSTING.md` seni klonlamadan canlı kuruluma kadar götürür, içinde doğrudan kodlama ajanına verebileceğin bir bölüm de var.
