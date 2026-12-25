---
title: glendy 1.0: glendy er her
summary: glendy er ute: bruk din egen ki-agent, et redigeringsvindu for karuseller i fritt format, planlegging til instagram og facebook, og kode du kan kjøre selv.
sourceHash: 17a0cde6d4e6
---
glendy er nå offisielt ute i det fri. det er et karusellstudio for innholdsskapere som vil gjøre ideer, videoer og rå bilder om til innlegg som får folk til å slutte å scrolle, uten å bruke to timer på å dytte rundt på tekstbokser. slik fungerer det hele:

![Redigeringsvinduet for karuseller, med alle fem slidene i stripen Ferdig karusell over et lerret med rammer](/site/changelog/v1-0/editor.webp =1600x1283)

- **bruk din egen ki-agent (mcp):** koble til claude, chatgpt, cursor eller den agenten du allerede bruker. agenten din kan lage karuseller fra bunnen av, justere slides direkte på tavlen mens du ser på, styre dine egne stiler og planlegge innlegg. og når du gjør om en video, gir glendy den rett videre til agenten din, som gjør den til en karusell.

![MCP-siden, med oppsettstrinn for Claude, ChatGPT, Claude Code, Codex CLI og manuelle klienter](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **karusellredigering i ekte fritt format:** lag så mange slides du vil (ingen grense på 20 slides) med smarte hjelpelinjer, markering av flere ting samtidig, kopiering og innliming på tvers av slides, «legg til på alle slides», slideoppsett (hook, liste, sitat, cta), egne skrifter, former og bildejusteringer. dupliser hvilken som helst karusell til `4:5`, `1:1` eller `9:16`, eller hent rammer rett fra en annen karusell i samme merkevare.
- **merkevaresett, stiler og opplastinger:** lagre fargene og skriftene til merkevaren én gang, så de alltid ligger først i redigeringsvinduet, gjør en hvilken som helst karusell du elsker, om til en stil du kan bruke igjen, og ha alle bildene dine søkbare i opplastinger, så du kan starte en ny karusell med to klikk.
- **forhåndsvisning av feeden med trygge soner:** sjekk hvordan den ferdige karusellen faktisk ser ut i feeden, trygge soner inkludert, før du i det hele tatt trykker på publiser, så ikke noe viktig gjemmer seg bak en bildetekst eller en knapp.

![Forhåndsvisningen av feeden, som viser en slide på en telefon som et Instagram-innlegg med trygge soner slått på](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **publiser og planlegg på autopilot:** legg ut på instagram og facebook rett fra glendy, planlegg fremover fra innleggsvinduet eller innholdskalenderen (eller la agenten flytte og planlegge innlegg for deg), og hold `/posts`-feeden oppdatert med automatisk synkronisering 3 ganger om dagen, pluss en knapp for å oppdatere når du vil.

![Innholdskalenderen for desember, med publiserte og planlagte innlegg på Instagram og Facebook](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **enkle priser for agenter:** start med 100 gratis mcp-kall hver uke på tvers av merkevarene dine uten abonnement, eller sett en merkevare over på 20 USD i måneden for 1 000 000 kall når agenten din jobber uten stans.
- **les koden, kjør den selv:** koden til glendy ligger offentlig på github, og kildekoden er tilgjengelig under MITNC-1.0, så du kan se nøyaktig hvordan det fungerer og kjøre det på din egen cloudflare-konto. `SELF_HOSTING.md` tar deg fra en klone til en utrulling som er i drift, med en del du kan gi rett til kodeagenten din.
