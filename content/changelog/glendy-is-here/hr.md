---
title: glendy 1.0: glendy je stigao
summary: glendy je vani: vlastiti ai agent, slobodni uređivač karusela, zakazivanje na instagramu i facebooku te kod koji možeš pokrenuti samostalno.
sourceHash: 17a0cde6d4e6
---
glendy je službeno vani. to je studio za karusele namijenjen kreatorima koji ideje, videozapise i neobrađene fotografije žele pretvoriti u objave koje zaustavljaju skrolanje, bez dva sata pomicanja tekstnih okvira. evo kako sve to radi:

![Uređivač karusela sa svih pet slajdova u traci Završni karusel iznad platna s okvirima](/site/changelog/v1-0/editor.webp =1600x1283)

- **vlastiti ai agent (mcp):** poveži claude, chatgpt, cursor ili bilo kojeg agenta kojeg već koristiš. tvoj agent može graditi karusele od nule, dotjerivati slajdove uživo na tvojoj ploči dok gledaš, upravljati tvojim vlastitim stilovima i zakazivati objave. a kad pretvaraš video, glendy ga predaje ravno tvojem agentu da ga pretvori u karusel.

![Stranica MCP s koracima postavljanja za Claude, ChatGPT, Claude Code, Codex CLI i ručne klijente](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **pravi slobodni uređivač karusela:** izradi koliko god slajdova želiš (bez ograničenja od 20 slajdova), uz pametne vodilice, odabir više elemenata, kopiranje i lijepljenje među slajdovima, opciju „dodaj na sve slajdove”, rasporede slajdova (udica, popis, citat, poziv na akciju), vlastite fontove, oblike i prilagodbe fotografija. dupliciraj bilo koji karusel u `4:5`, `1:1` ili `9:16` ili povuci okvire ravno iz drugog karusela istog brenda.
- **komplet brenda, stilovi i prijenosi:** boje i fontove svojeg brenda spremi jednom i u uređivaču će uvijek biti prvi. karusel koji ti se sviđa pretvori u stil za ponovnu upotrebu, a sve svoje fotografije možeš pretraživati u prijenosima, pa novi karusel započinješ u dva klika.
- **pregled feeda sa sigurnim zonama:** još prije nego što klikneš objavi, provjeri kako tvoj završni karusel stvarno stoji u feedu, zajedno sa sigurnim zonama, da se ništa važno ne sakrije iza opisa ili gumba.

![Pregled feeda sa slajdom na mobitelu kao objavom na Instagramu i uključenim sigurnim zonama](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **objavljivanje i zakazivanje na autopilotu:** objavljuj na instagramu i facebooku ravno iz aplikacije glendy, zakazuj unaprijed dok pišeš objavu ili u kalendaru sadržaja (ili pusti agenta da umjesto tebe premješta i zakazuje objave) i drži stranicu `/posts` uvijek svježom uz automatsku sinkronizaciju 3 puta na dan i gumb za osvježavanje na zahtjev.

![Kalendar sadržaja za prosinac s objavljenim i zakazanim objavama na Instagramu i Facebooku](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **jednostavne cijene za agente:** počni sa 100 besplatnih mcp poziva tjedno, ukupno za sve brendove bez pretplate, ili prebaci brend na 20 USD mjesečno za 1.000.000 poziva kad tvoj agent radi bez prestanka.
- **pročitaj kod, pokreni ga samostalno:** kod aplikacije glendy javan je na githubu, a izvorni je kod dostupan pod licencom MITNC-1.0, pa možeš točno vidjeti kako radi i pokrenuti ga na vlastitom računu za cloudflare. `SELF_HOSTING.md` vodi te od kloniranja do aktivne implementacije, a ima i odjeljak koji možeš ravno predati svojem agentu za programiranje.
