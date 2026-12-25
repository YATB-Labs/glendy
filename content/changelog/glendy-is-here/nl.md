---
title: glendy 1.0: glendy is er
summary: glendy is uit: neem je eigen ai-agent mee, met een vrije carrouseleditor, inplannen op instagram en facebook, en code die je zelf kunt draaien.
sourceHash: 17a0cde6d4e6
---
glendy is nu officieel de wijde wereld in. het is een carrouselstudio voor creators die ideeën, video’s en ruwe foto’s willen omzetten in posts waarvoor je stopt met scrollen, zonder twee uur lang tekstvakken heen en weer te schuiven. zo werkt het allemaal:

![De carrouseleditor, met alle vijf slides in de strook Definitieve carrousel boven een canvas met frames](/site/changelog/v1-0/editor.webp =1600x1283)

- **neem je eigen ai-agent mee (mcp):** koppel claude, chatgpt, cursor of de agent die je al gebruikt. je agent kan carrousels van nul opbouwen, slides live op je bord bijschaven terwijl jij meekijkt, je eigen stijlen beheren en posts inplannen. en als je een video omzet, geeft glendy hem rechtstreeks door aan je agent om er een carrousel van te maken.

![De MCP-pagina, met installatiestappen voor Claude, ChatGPT, Claude Code, Codex CLI en handmatige clients](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **een écht vrije carrouseleditor:** maak zoveel slides als je wilt (geen limiet van 20 slides) met slimme hulplijnen, meervoudige selectie, kopiëren en plakken tussen slides, “aan alle slides toevoegen”, slide-indelingen (hook, lijst, quote, cta), eigen lettertypen, vormen en fotoaanpassingen. dupliceer elke carrousel naar `4:5`, `1:1` of `9:16`, of haal frames rechtstreeks uit een andere carrousel van hetzelfde merk.
- **merkkit, stijlen en uploads:** sla de kleuren en lettertypen van je merk één keer op, zodat ze altijd vooraan staan in de editor, maak van elke carrousel waar je blij mee bent een herbruikbare stijl en houd al je foto’s doorzoekbaar in uploads, zodat je in twee klikken een nieuwe carrousel begint.
- **feedvoorbeeld met veilige zones:** bekijk hoe je definitieve carrousel er echt uitziet in de feed, inclusief veilige zones, nog voordat je op publiceren klikt, zodat er niets belangrijks achter een bijschrift of knop verdwijnt.

![Het feedvoorbeeld, met een slide op een telefoon als Instagram-post en de veilige zones aan](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **publiceren en inplannen op de automatische piloot:** post rechtstreeks vanuit glendy op instagram en facebook, plan vooruit in het postvenster of de contentkalender (of laat je agent posts voor je verplaatsen en inplannen) en houd je `/posts`-feed actueel met 3 keer per dag automatische synchronisatie, plus een knop om te vernieuwen wanneer jij wilt.

![De contentkalender voor december, met geplaatste en ingeplande posts voor Instagram en Facebook](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **simpele prijzen voor agents:** begin elke week met 100 gratis mcp-aanroepen voor al je merken zonder abonnement samen, of zet een merk op $ 20 per maand voor 1.000.000 aanroepen wanneer je agent non-stop aan het werk is.
- **lees de code, draai hem zelf:** de code van glendy staat openbaar op github en is source-available onder MITNC-1.0, dus je kunt precies zien hoe het werkt en het op je eigen cloudflare-account draaien. `SELF_HOSTING.md` loodst je van een clone naar een live deployment, met een deel dat je rechtstreeks aan je codeeragent kunt geven.
