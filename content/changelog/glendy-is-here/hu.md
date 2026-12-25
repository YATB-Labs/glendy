---
title: glendy 1.0: itt a glendy
summary: megjelent a glendy: hozd a saját ai-ügynöködet, és kapsz egy szabad formátumú karusszelszerkesztőt, ütemezést az instagramra és a facebookra, meg kódot, amelyet te magad is futtathatsz.
sourceHash: 17a0cde6d4e6
---
a glendy hivatalosan is megjelent. karusszelstúdió olyan tartalomkészítőknek, akik ötletekből, videókból és nyers fotókból szeretnének görgetést megállító bejegyzéseket készíteni anélkül, hogy két órán át szövegdobozokat tologatnának. így működik az egész:

![A karusszelszerkesztő, a Végleges karusszel sávban mind az öt diával, alatta a keretekkel teli vászonnal](/site/changelog/v1-0/editor.webp =1600x1283)

- **hozd a saját ai-ügynöködet (mcp):** csatlakoztasd a claude-ot, a chatgpt-t, a cursort vagy bármelyik ügynököt, amelyet már használsz. az ügynököd nulláról építhet karusszeleket, élőben igazíthat a diákon a tábládon, miközben nézed, kezelheti az egyéni stílusaidat, és bejegyzéseket ütemezhet. ha pedig átalakítasz egy videót, a glendy egyenesen az ügynöködnek adja, hogy karusszelt készítsen belőle.

![Az MCP oldal a Claude, a ChatGPT, a Claude Code, a Codex CLI és a kézzel beállított kliensek beállítási lépéseivel](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **igazi szabad formátumú karusszelszerkesztő:** annyi diát készíthetsz, amennyit csak szeretnél (nincs 20 diás korlát), okos segédvonalakkal, többszörös kijelöléssel, diák közötti másolással és beillesztéssel, „hozzáadás minden diához” gombbal, diaelrendezésekkel (nyitómondat, lista, idézet, cselekvésre hívás), egyéni betűtípusokkal, alakzatokkal és fotóigazítással. bármelyik karusszelt megkettőzheted `4:5`, `1:1` vagy `9:16` arányban, vagy áthozhatsz kereteket közvetlenül ugyanannak a márkának egy másik karusszeléből.
- **márkakészlet, stílusok és feltöltések:** mentsd el egyszer a márkád színeit és betűtípusait, hogy mindig elöl legyenek a szerkesztőben, csinálj bármelyik kedvenc karusszeledből újrahasználható stílust, és tartsd az összes fotódat kereshetően a feltöltések között, hogy két kattintással új karusszelt kezdhess.
- **hírfolyam-előnézet biztonságos zónákkal:** nézd meg, hogyan mutat valójában a végleges karusszeled a hírfolyamban, biztonságos zónákkal együtt, még mielőtt a közzétételre kattintanál, hogy semmi fontos ne bújjon el egy képaláírás vagy egy gomb mögé.

![A hírfolyam-előnézet, amely egy telefonon Instagram-bejegyzésként mutat egy diát, bekapcsolt biztonságos zónákkal](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **közzététel és ütemezés robotpilótával:** tegyél közzé az instagramon és a facebookon közvetlenül a glendyből, ütemezz előre a bejegyzésszerkesztőből vagy a tartalomnaptárból (vagy hagyd, hogy az ügynököd helyezze át és ütemezze helyetted a bejegyzéseket), és tartsd frissen a `/posts` oldaladat napi 3 automatikus szinkronizálással és egy bármikor megnyomható frissítés gombbal.

![A decemberi tartalomnaptár közzétett és ütemezett Instagram- és Facebook-bejegyzésekkel](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **egyszerű árazás ügynökökhöz:** kezdj heti 100 ingyenes mcp-hívással, amelyen az előfizetés nélküli márkáid osztoznak, vagy válts át egy márkát havi 20 USD-ért 1 000 000 hívásra, amikor az ügynököd megállás nélkül dolgozik.
- **olvasd el a kódot, futtasd te magad:** a glendy kódja nyilvános a githubon, és MITNC-1.0 licenccel elérhető a forrása, így pontosan láthatod, hogyan működik, és a saját cloudflare-fiókodban is futtathatod. a `SELF_HOSTING.md` a klónozástól az élő telepítésig végigvezet, és van benne egy rész, amelyet egyenesen a kódoló ügynöködnek adhatsz.
