---
title: glendy 1.0: glendy już jest
summary: glendy już działa: własny agent ai, swobodny edytor karuzel, planowanie postów na instagram i facebook oraz kod, który możesz uruchomić samodzielnie.
sourceHash: 17a0cde6d4e6
---
glendy oficjalnie ujrzało światło dzienne. to studio karuzel dla twórców, którzy chcą zamieniać pomysły, filmy i surowe zdjęcia w posty, przy których kciuk się zatrzymuje, bez dwóch godzin przesuwania pól tekstowych. oto jak to wszystko działa:

![Edytor karuzel z pięcioma slajdami na pasku Gotowa karuzela nad obszarem roboczym z ramkami](/site/changelog/v1-0/editor.webp =1600x1283)

- **własny agent ai (mcp):** podłącz claude, chatgpt, cursor albo dowolnego agenta, którego już używasz. agent może budować karuzele od zera, poprawiać slajdy na żywo na twojej tablicy, gdy na to patrzysz, zarządzać twoimi własnymi stylami i planować posty. a gdy przerabiasz film, glendy przekazuje go od razu twojemu agentowi, żeby zrobił z niego karuzelę.

![Strona MCP z krokami konfiguracji dla Claude, ChatGPT, Claude Code, Codex CLI i klientów ręcznych](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **naprawdę swobodny edytor karuzel:** twórz tyle slajdów, ile chcesz (bez limitu 20 slajdów), z inteligentnymi prowadnicami, zaznaczaniem wielu elementów, kopiowaniem i wklejaniem między slajdami, opcją „dodaj do wszystkich slajdów”, układami slajdów (hook, lista, cytat, wezwanie do działania), własnymi czcionkami, kształtami i korektą zdjęć. zduplikuj dowolną karuzelę w formacie `4:5`, `1:1` lub `9:16` albo weź ramki prosto z innej karuzeli tej samej marki.
- **zestaw marki, style i przesłane pliki:** zapisz kolory i czcionki swojej marki raz, a w edytorze zawsze będą na pierwszym miejscu. zamień ulubioną karuzelę w styl do wielokrotnego użytku i przeszukuj wszystkie swoje zdjęcia w sekcji przesłane, żeby zacząć nową karuzelę w dwa kliknięcia.
- **podgląd feedu z bezpiecznymi strefami:** jeszcze zanim klikniesz publikuj, sprawdź, jak gotowa karuzela naprawdę wygląda w feedzie, razem z bezpiecznymi strefami, żeby nic ważnego nie schowało się za opisem albo przyciskiem.

![Podgląd feedu ze slajdem w telefonie jako postem na Instagramie i włączonymi bezpiecznymi strefami](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **publikowanie i planowanie na autopilocie:** publikuj na instagramie i facebooku prosto z glendy, planuj z wyprzedzeniem podczas tworzenia posta albo w kalendarzu treści (lub pozwól agentowi przenosić i planować posty za ciebie) i miej zawsze aktualną stronę `/posts` dzięki automatycznej synchronizacji 3 razy dziennie oraz przyciskowi odświeżania na żądanie.

![Kalendarz treści na grudzień z opublikowanymi i zaplanowanymi postami na Instagramie i Facebooku](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **proste ceny dla agentów:** zacznij od 100 bezpłatnych wywołań mcp tygodniowo, łącznie dla wszystkich marek bez subskrypcji, albo przełącz markę na 20 USD miesięcznie za 1 000 000 wywołań, gdy twój agent haruje bez przerwy.
- **przeczytaj kod, uruchom go u siebie:** kod glendy jest publiczny na githubie, a kod źródłowy jest dostępny na licencji MITNC-1.0, więc możesz zobaczyć dokładnie, jak działa, i uruchomić go na własnym koncie cloudflare. `SELF_HOSTING.md` prowadzi od sklonowania repozytorium do działającego wdrożenia i ma sekcję, którą możesz od razu przekazać swojemu agentowi do kodowania.
