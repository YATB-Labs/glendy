---
title: glendy 1.0: nandito na ang glendy
summary: labas na ang glendy: gamitin ang sarili mong ai agent, isang freeform na carousel editor, pag-schedule sa instagram at facebook, at code na puwede mong patakbuhin mismo.
sourceHash: 17a0cde6d4e6
---
opisyal nang labas ang glendy. isa itong carousel studio para sa mga creator na gustong gawing mga post na nakakapagpahinto ng scroll ang mga ideya, video, at raw na larawan nila, nang hindi gumugugol ng dalawang oras sa kakausog ng mga text box. ganito gumagana ang lahat:

![Ang carousel editor, kung saan nasa strip ng Final na carousel ang lahat ng limang slide sa itaas ng canvas ng mga frame](/site/changelog/v1-0/editor.webp =1600x1283)

- **gamitin ang sarili mong ai agent (mcp):** ikonekta ang claude, chatgpt, cursor, o kung anumang agent ang ginagamit mo na. kayang gumawa ng agent mo ng mga carousel mula sa simula, mag-ayos ng mga slide nang live sa board mo habang nanonood ka, mamahala ng mga custom style mo, at mag-schedule ng mga post. at kapag nag-convert ka ng video, diretso itong ibinibigay ng glendy sa agent mo para gawing carousel.

![Ang MCP page, na may mga hakbang sa pag-set up para sa Claude, ChatGPT, Claude Code, Codex CLI at mga manual na client](/site/changelog/v1-0/connect-agent.webp =1432x1094)

- **isang tunay na freeform na carousel editor:** gumawa ng kahit ilang slide na gusto mo (walang 20-slide na limitasyon) gamit ang mga smart guide, multi-select, copy/paste sa iba't ibang slide, "idagdag sa lahat ng slide," mga layout ng slide (hook, listahan, quote, call to action), mga custom font, mga hugis, at mga adjustment sa larawan. i-duplicate ang kahit anong carousel sa `4:5`, `1:1`, o `9:16`, o kumuha ng mga frame mula mismo sa ibang carousel ng parehong brand.
- **brand kit, mga style at mga upload:** i-save nang isang beses ang mga kulay at font ng brand mo para laging nauuna ang mga ito sa editor, gawing magagamit ulit na style ang kahit anong carousel na gustong-gusto mo, at panatilihing madaling hanapin ang lahat ng larawan mo sa mga upload para makapagsimula ka ng bagong carousel sa dalawang click.
- **preview ng feed na may mga safe zone:** tingnan kung ano talaga ang itsura ng final na carousel mo sa feed, kasama ang mga safe zone, bago mo pa pindutin ang publish, para walang mahalagang matakpan ng caption o button.

![Ang preview ng feed, na nagpapakita ng slide sa telepono bilang Instagram post na naka-on ang mga safe zone](/site/changelog/v1-0/feed-preview.webp =1576x1532)

- **mag-publish at mag-schedule nang naka-autopilot:** mag-post sa instagram at facebook mula mismo sa glendy, mag-schedule nang maaga mula sa composer o content calendar (o hayaang ang agent mo ang maglipat at mag-schedule ng mga post para sa iyo), at panatilihing sariwa ang `/posts` feed mo sa 3x/araw na auto-sync at refresh button na magagamit mo kahit kailan.

![Ang content calendar para sa Disyembre, na may mga na-post na at naka-schedule na post sa Instagram at Facebook](/site/changelog/v1-0/content-calendar.webp =1600x1079)

- **simpleng presyo para sa agent:** magsimula sa 100 libreng mcp call bawat linggo para sa lahat ng brand mong walang subscription, o ilipat ang isang brand sa $20/buwan para sa 1,000,000 call kapag walang tigil ang trabaho ng agent mo.
- **basahin ang code, patakbuhin mo mismo:** public sa github ang code ng glendy at source-available sa ilalim ng MITNC-1.0, kaya makikita mo kung paano talaga ito gumagana at mapapatakbo mo ito sa sarili mong cloudflare account. ginagabayan ka ng `SELF_HOSTING.md` mula sa clone hanggang sa live na deployment, at may seksyong puwede mong ibigay nang diretso sa coding agent mo.
