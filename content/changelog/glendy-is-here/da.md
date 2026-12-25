---
title: glendy 1.0: glendy er her
summary: glendy er ude: brug din egen ai-agent, en karruseleditor i frit format, planlægning til instagram og facebook og kode, du selv kan køre.
sourceHash: 17a0cde6d4e6
---
glendy er nu officielt sluppet løs. det er et karruselstudie til creators, der vil lave idéer, videoer og rå fotos om til opslag, der får folk til at stoppe med at scrolle, uden at bruge to timer på at skubbe rundt på tekstbokse. sådan virker det hele:

![Karruseleditoren med alle fem slides i striben Endelig karrusel over et lærred med rammer](/site/changelog/v1-0/editor.webp =1600x1283)

- **brug din egen ai-agent (mcp):** tilslut claude, chatgpt, cursor eller den agent, du allerede bruger. din agent kan bygge karruseller helt fra bunden, justere slides live på din tavle, mens du ser på, styre dine egne stile og planlægge opslag. og når du laver en video om, giver glendy den direkte videre til din agent, som laver den til en karrusel.

![MCP-siden med opsætningstrin til Claude, ChatGPT, Claude Code, Codex CLI og manuelle klienter](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **en karruseleditor i ægte frit format:** lav lige så mange slides, du vil (ingen grænse på 20 slides), med smarte hjælpelinjer, markering af flere ting ad gangen, kopiér og indsæt på tværs af slides, ”føj til alle slides”, slidelayouts (hook, liste, citat, cta), egne skrifttyper, former og fotojusteringer. duplikér en hvilken som helst karrusel til `4:5`, `1:1` eller `9:16`, eller hent rammer direkte fra en anden karrusel i samme brand.
- **brandkit, stile og uploads:** gem dit brands farver og skrifttyper én gang, så de altid ligger først i editoren, lav enhver karrusel, du er vild med, om til en stil, du kan genbruge, og hold alle dine fotos søgbare i uploads, så du kan starte en ny karrusel med to klik.
- **forhåndsvisning af feedet med sikre zoner:** se, hvordan din endelige karrusel faktisk ser ud i feedet, med sikre zoner og det hele, før du overhovedet trykker på udgiv, så intet vigtigt gemmer sig bag en billedtekst eller en knap.

![Forhåndsvisningen af feedet, der viser et slide på en telefon som et Instagram-opslag med sikre zoner slået til](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **udgiv og planlæg på autopilot:** slå op på instagram og facebook direkte fra glendy, planlæg forud fra opslagsvinduet eller indholdskalenderen (eller lad din agent flytte og planlægge opslag for dig), og hold dit `/posts`-feed opdateret med automatisk synkronisering 3 gange om dagen plus en knap, så du kan opdatere, når du vil.

![Indholdskalenderen for december med udgivne og planlagte opslag på Instagram og Facebook](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **enkle priser til agenter:** start med 100 gratis mcp-kald hver uge på tværs af dine brands uden abonnement, eller sæt et brand op til 20 USD om måneden for 1.000.000 kald, når din agent arbejder i døgndrift.
- **læs koden, kør den selv:** glendys kode ligger offentligt på github, og kildekoden er tilgængelig under MITNC-1.0, så du kan se præcis, hvordan det virker, og køre det på din egen cloudflare-konto. `SELF_HOSTING.md` fører dig fra en klon til en kørende udrulning, med et afsnit, du kan give direkte til din kodeagent.
