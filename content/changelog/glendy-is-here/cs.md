---
title: glendy 1.0: glendy je tady
summary: glendy je venku: připojte si vlastního ai agenta, skládejte karusely ve volném editoru, plánujte na instagram a facebook a kód si klidně provozujte sami.
sourceHash: 17a0cde6d4e6
---
glendy je oficiálně venku. je to studio na karusely pro tvůrce, kteří chtějí z nápadů, videí a neupravených fotek dělat příspěvky, u kterých lidi přestanou scrollovat, a nestrávit přitom dvě hodiny posouváním textových polí. takhle to celé funguje:

![Editor karuselů se všemi pěti slajdy v pruhu Finální karusel nad plátnem s rámečky](/site/changelog/v1-0/editor.webp =1600x1283)

- **vlastní ai agent (mcp):** připojte claude, chatgpt, cursor nebo jakéhokoli agenta, kterého už používáte. agent umí stavět karusely od nuly, ladit slajdy živě na vaší tabuli, zatímco se díváte, spravovat vaše vlastní styly a plánovat příspěvky. a když převádíte video, glendy ho předá rovnou vašemu agentovi, aby z něj udělal karusel.

![Stránka MCP s kroky nastavení pro Claude, ChatGPT, Claude Code, Codex CLI a ruční klienty](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **opravdu volný editor karuselů:** vytvořte tolik slajdů, kolik chcete (žádný strop 20 slajdů), s chytrými vodítky, výběrem více prvků, kopírováním a vkládáním mezi slajdy, funkcí „přidat na všechny slajdy“, rozvrženími slajdů (hook, seznam, citát, výzva k akci), vlastními písmy, tvary a úpravami fotek. jakýkoli karusel zduplikujete do `4:5`, `1:1` nebo `9:16`, případně si vezmete rámečky rovnou z jiného karuselu stejné značky.
- **sada značky, styly a nahrané soubory:** barvy a písma své značky uložíte jednou a v editoru je pak máte vždycky na prvním místě. z karuselu, který se vám povedl, uděláte styl k opakovanému použití a ve všech svých fotkách můžete v nahraných souborech hledat, takže nový karusel začnete na dvě kliknutí.
- **náhled feedu s bezpečnými zónami:** ještě než kliknete na zveřejnit, podívejte se, jak finální karusel ve feedu opravdu sedí, včetně bezpečných zón, aby se nic důležitého neschovalo za popisek nebo tlačítko.

![Náhled feedu se slajdem v telefonu jako příspěvkem na Instagramu a zapnutými bezpečnými zónami](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **zveřejňování a plánování na autopilota:** zveřejňujte na instagram a facebook přímo z glendy, plánujte dopředu při psaní příspěvku nebo v kalendáři obsahu (nebo nechte agenta, ať příspěvky přesouvá a plánuje za vás) a mějte stránku `/posts` pořád aktuální díky automatické synchronizaci 3× denně a tlačítku pro obnovení na požádání.

![Kalendář obsahu na prosinec se zveřejněnými a naplánovanými příspěvky na Instagram a Facebook](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **jednoduché ceny pro agenty:** začněte se 100 bezplatnými voláními mcp týdně dohromady pro všechny značky bez předplatného, nebo značku přepněte na 20 USD měsíčně za 1 000 000 volání, když váš agent maká bez přestávky.
- **přečtěte si kód, provozujte ho sami:** kód glendy je veřejný na githubu a zdrojový kód je dostupný pod licencí MITNC-1.0, takže přesně vidíte, jak funguje, a můžete ho provozovat na vlastním účtu cloudflare. `SELF_HOSTING.md` vás provede od naklonování až po běžící nasazení a má i část, kterou můžete rovnou předat svému programovacímu agentovi.
