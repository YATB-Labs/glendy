---
title: glendy 1.0: glendy on täällä
summary: glendy on julkaistu: tuo oma ai-agenttisi ja saat vapaan karusellieditorin, ajastuksen instagramiin ja facebookiin sekä koodin, jota voit ajaa itse.
sourceHash: 17a0cde6d4e6
---
glendy on nyt virallisesti ulkona. se on karusellistudio sisällöntuottajille, jotka haluavat tehdä ideoista, videoista ja raakakuvista skrollauksen pysäyttäviä julkaisuja ilman, että tekstilaatikoiden siirtelyyn menee kaksi tuntia. näin kaikki toimii:

![Karusellieditori, jossa kaikki viisi diaa ovat Lopullinen karuselli -nauhassa kehyksiä täynnä olevan piirtoalueen yläpuolella](/site/changelog/v1-0/editor.webp =1600x1283)

- **tuo oma ai-agenttisi (mcp):** yhdistä claude, chatgpt, cursor tai mikä tahansa agentti, jota jo käytät. agenttisi voi rakentaa karuselleja alusta asti, viilata dioja suorana taulullasi samalla kun katsot, hallita omia tyylejäsi ja ajastaa julkaisuja. ja kun muunnat videon, glendy antaa sen suoraan agentillesi karusellin tekemistä varten.

![MCP-sivu, jossa on käyttöönoton vaiheet Claudelle, ChatGPT:lle, Claude Codelle, Codex CLI:lle ja käsin määritettäville asiakasohjelmille](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **oikeasti vapaa karusellieditori:** tee niin monta diaa kuin haluat (ei 20 dian rajaa) ja käytä älykkäitä apuviivoja, monivalintaa, kopiointia ja liittämistä diojen välillä, ”lisää kaikkiin dioihin” -toimintoa, dia-asetteluja (koukku, lista, lainaus, toimintakehote), omia fontteja, muotoja ja kuvien säätöjä. monista mikä tahansa karuselli muotoon `4:5`, `1:1` tai `9:16`, tai hae kehyksiä suoraan saman brändin toisesta karusellista.
- **brändipaketti, tyylit ja mediakirjasto:** tallenna brändisi värit ja fontit kerran, niin ne ovat aina ensimmäisinä editorissa, tee mistä tahansa lempikarusellistasi uudelleen käytettävä tyyli ja pidä kaikki kuvasi haettavissa mediakirjastossa, niin aloitat uuden karusellin kahdella klikkauksella.
- **syötteen esikatselu ja turva-alueet:** katso, miltä lopullinen karusellisi oikeasti näyttää syötteessä, turva-alueet mukaan lukien, ennen kuin painat julkaise, ettei mikään tärkeä jää kuvatekstin tai painikkeen taakse.

![Syötteen esikatselu, jossa dia näkyy puhelimessa Instagram-julkaisuna turva-alueet päällä](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **julkaise ja ajasta autopilotilla:** julkaise instagramiin ja facebookiin suoraan glendystä, ajasta etukäteen julkaisuikkunasta tai sisältökalenterista (tai anna agenttisi siirtää ja ajastaa julkaisut puolestasi) ja pidä `/posts`-syötteesi tuoreena kolme kertaa päivässä tapahtuvalla automaattisella synkronoinnilla ja päivityspainikkeella, jota voit painaa milloin vain.

![Joulukuun sisältökalenteri, jossa on julkaistuja ja ajastettuja Instagram- ja Facebook-julkaisuja](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **yksinkertainen agenttihinnoittelu:** aloita 100 ilmaisella mcp-kutsulla viikossa, yhteensä kaikille brändeillesi, joilla ei ole tilausta, tai siirrä brändi tilaukseen, joka maksaa 20 $/kk, niin saat 1 000 000 kutsua aina, kun agenttisi paahtaa taukoamatta.
- **lue koodi, aja se itse:** glendyn koodi on julkisesti githubissa, ja lähdekoodi on saatavilla MITNC-1.0-lisenssillä, joten näet tarkalleen, miten se toimii, ja voit ajaa sitä omalla cloudflare-tililläsi. `SELF_HOSTING.md` opastaa kloonauksesta toimivaan asennukseen, ja siinä on osio, jonka voit antaa suoraan koodausagentillesi.
