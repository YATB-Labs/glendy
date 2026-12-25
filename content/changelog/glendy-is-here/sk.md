---
title: glendy 1.0: glendy je tu
summary: glendy je vonku: vlastný ai agent, voľný editor karuselov, plánovanie na instagram a facebook a kód, ktorý si môžete prevádzkovať sami.
sourceHash: 17a0cde6d4e6
---
glendy je oficiálne vonku. je to štúdio na karusely pre tvorcov, ktorí chcú z nápadov, videí a neupravených fotiek robiť príspevky, pri ktorých ľudia prestanú scrollovať, a nestráviť pritom dve hodiny posúvaním textových polí. takto to celé funguje:

![Editor karuselov so všetkými piatimi snímkami v páse Finálny karusel nad plátnom s rámami](/site/changelog/v1-0/editor.webp =1600x1283)

- **vlastný ai agent (mcp):** pripojte claude, chatgpt, cursor alebo ktoréhokoľvek agenta, ktorého už používate. agent vie stavať karusely od nuly, dolaďovať snímky naživo na vašej ploche, kým sa pozeráte, spravovať vaše vlastné štýly a plánovať príspevky. a keď prerábate video, glendy ho odovzdá rovno vášmu agentovi, aby z neho spravil karusel.

![Stránka MCP s krokmi nastavenia pre Claude, ChatGPT, Claude Code, Codex CLI a ručných klientov](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **naozaj voľný editor karuselov:** vytvorte toľko snímok, koľko chcete (žiadny strop 20 snímok), s inteligentnými vodidlami, výberom viacerých prvkov, kopírovaním a vkladaním medzi snímkami, funkciou „pridať na všetky snímky“, rozloženiami snímok (háčik, zoznam, citát, výzva na akciu), vlastnými písmami, tvarmi a úpravami fotiek. ktorýkoľvek karusel zduplikujete do `4:5`, `1:1` alebo `9:16`, prípadne si vezmete rámy rovno z iného karuselu tej istej značky.
- **sada značky, štýly a nahrané súbory:** farby a písma svojej značky uložíte raz a v editore ich potom máte vždy na prvom mieste. z karuselu, ktorý sa vám páči, spravíte štýl na opakované použitie a vo všetkých svojich fotkách môžete v nahraných súboroch hľadať, takže nový karusel začnete na dve kliknutia.
- **ukážka feedu s bezpečnými zónami:** ešte než kliknete na zverejniť, pozrite sa, ako finálny karusel vo feede naozaj sedí, vrátane bezpečných zón, aby sa nič dôležité neschovalo za popis alebo tlačidlo.

![Ukážka feedu so snímkou v telefóne ako príspevkom na Instagrame a so zapnutými bezpečnými zónami](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **zverejňovanie a plánovanie na autopilota:** zverejňujte na instagrame a facebooku priamo z glendy, plánujte dopredu pri písaní príspevku alebo v kalendári obsahu (alebo nechajte agenta, nech príspevky presúva a plánuje za vás) a majte stránku `/posts` stále aktuálnu vďaka automatickej synchronizácii 3× denne a tlačidlu na obnovenie na požiadanie.

![Kalendár obsahu na december so zverejnenými a naplánovanými príspevkami na Instagram a Facebook](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **jednoduché ceny pre agentov:** začnite so 100 bezplatnými mcp volaniami týždenne spolu pre všetky značky bez predplatného alebo značku prepnite na 20 USD mesačne za 1 000 000 volaní, keď váš agent maká bez prestávky.
- **prečítajte si kód, prevádzkujte ho sami:** kód glendy je verejný na githube a zdrojový kód je dostupný pod licenciou MITNC-1.0, takže presne vidíte, ako funguje, a môžete ho prevádzkovať na vlastnom účte cloudflare. `SELF_HOSTING.md` vás prevedie od naklonovania až po bežiace nasadenie a má aj časť, ktorú môžete rovno odovzdať svojmu programovaciemu agentovi.
