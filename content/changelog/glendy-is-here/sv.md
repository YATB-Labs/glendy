---
title: glendy 1.0: glendy är här
summary: glendy är ute: ta med din egen ai-agent, en karusellredigerare i fritt format, schemaläggning till instagram och facebook och kod som du kan köra själv.
sourceHash: 17a0cde6d4e6
---
glendy är nu officiellt ute i det fria. det är en karusellstudio för kreatörer som vill göra om idéer, videor och råa foton till inlägg som får folk att sluta scrolla, utan att lägga två timmar på att knuffa runt textrutor. så här fungerar allt:

![Karusellredigeraren, med alla fem bilder i remsan Färdig karusell ovanför en arbetsyta med ramar](/site/changelog/v1-0/editor.webp =1600x1283)

- **ta med din egen ai-agent (mcp):** anslut claude, chatgpt, cursor eller den agent du redan använder. din agent kan bygga karuseller från grunden, justera bilder live på din tavla medan du tittar på, hantera dina egna stilar och schemalägga inlägg. och när du gör om en video skickar glendy den direkt till din agent, som gör den till en karusell.

![MCP-sidan, med installationssteg för Claude, ChatGPT, Claude Code, Codex CLI och manuella klienter](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **en karusellredigerare i äkta fritt format:** bygg så många bilder du vill (ingen gräns på 20 bilder) med smarta stödlinjer, markering av flera saker samtidigt, kopiera och klistra in mellan bilder, ”lägg till på alla bilder”, bildlayouter (hook, lista, citat, cta), egna typsnitt, former och fotojusteringar. duplicera vilken karusell som helst till `4:5`, `1:1` eller `9:16`, eller hämta ramar direkt från en annan karusell i samma varumärke.
- **varumärkeskit, stilar och uppladdningar:** spara ditt varumärkes färger och typsnitt en gång så att de alltid ligger först i redigeraren, gör om vilken karusell du än älskar till en stil som går att återanvända och ha alla dina foton sökbara bland uppladdningarna, så att du kan börja på en ny karusell med två klick.
- **förhandsvisning av flödet med säkra zoner:** se hur din färdiga karusell faktiskt ser ut i flödet, säkra zoner inräknade, innan du ens trycker på publicera, så att inget viktigt göms bakom en bildtext eller en knapp.

![Förhandsvisningen av flödet, som visar en bild i en telefon som ett Instagram-inlägg med säkra zoner på](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **publicera och schemalägg på autopilot:** publicera på instagram och facebook direkt från glendy, schemalägg i förväg från inläggsfönstret eller innehållskalendern (eller låt din agent flytta och schemalägga inlägg åt dig) och håll ditt `/posts`-flöde uppdaterat med automatisk synkronisering 3 gånger om dagen, plus en knapp för att uppdatera när du vill.

![Innehållskalendern för december, med publicerade och schemalagda inlägg på Instagram och Facebook](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **enkla priser för agenter:** börja med 100 kostnadsfria mcp-anrop varje vecka för alla dina varumärken utan prenumeration tillsammans, eller växla upp ett varumärke till 20 USD i månaden för 1 000 000 anrop när din agent jobbar oavbrutet.
- **läs koden, kör den själv:** glendys kod ligger öppet på github och källkoden är tillgänglig under MITNC-1.0, så du kan se exakt hur det fungerar och köra det på ditt eget cloudflare-konto. `SELF_HOSTING.md` tar dig från en klon till en driftsatt version, med ett avsnitt som du kan ge direkt till din kodagent.
