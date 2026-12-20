#!/bin/sh
# Real HTTP requests against the local Worker (vite dev on :3210). Usage: proof.sh [base]
B=${1:-http://localhost:3210}
h() { echo; echo "=== $*"; }
head_of() { curl -s "$B$1" | python3 -c 'import sys,re; s=sys.stdin.read(); print(re.search(r"<head>(.*?)</head>",s,re.S).group(1))'; }
h "GET / : <title>, og:title, twitter:title, canonical, robots meta"
head_of / | grep -oE '<title>[^<]*</title>|<meta property="og:title"[^>]*>|<meta name="twitter:title"[^>]*>|<link rel="canonical"[^>]*>|<meta name="robots"[^>]*>' 
h "GET / : JSON-LD block, parsed with json.loads"
curl -s $B/ | python3 -c 'import sys,re,json; m=re.findall(r"<script type=\"application/ld\+json\">(.*?)</script>",sys.stdin.read(),re.S); print(len(m),"ld+json block(s)"); d=json.loads(m[0]); print(json.dumps(d,indent=2,ensure_ascii=False)); print("types:",[g["@type"] for g in d["@graph"]]); keys=set(k for g in d["@graph"] for k in g); bad=keys & {"offers","aggregateRating","review","price","priceRange"}; print("keys:",sorted(keys)); print("forbidden keys:",sorted(bad) or "none")'
for p in /privacy /terms; do h "GET $p : <title>, canonical, robots meta"; head_of $p | grep -oE '<title>[^<]*</title>|<link rel="canonical"[^>]*>|<meta name="robots"[^>]*>'; done
h "GET /login : status, <title>, robots meta, canonical (none expected)"
curl -s -o /dev/null -w 'HTTP %{http_code}\n' $B/login; head_of /login | grep -oE '<title>[^<]*</title>|<meta name="robots"[^>]*>|<link rel="canonical"[^>]*>'
h "GET /no-such-page : status, robots meta in <head>"
curl -s -o /dev/null -w 'HTTP %{http_code}\n' $B/no-such-page; head_of /no-such-page | grep -oE '<meta name="robots"[^>]*>|<title>[^<]*</title>'
for p in /robots.txt /sitemap.xml /llms.txt; do h "GET $p"; curl -si $B$p | grep -viE '^(date|connection|keep-alive|vary):'; done
h "sitemap.xml parses as XML"
curl -s $B/sitemap.xml | python3 -c 'import sys,xml.etree.ElementTree as E; r=E.fromstring(sys.stdin.read()); print([u[0].text for u in r])'
h "http->https: Host glendy.ai over http (path + query kept)"
curl -si -H 'Host: glendy.ai' "$B/privacy?utm_source=x&a=1" | grep -iE '^(HTTP|location|strict)'
h "https on glendy.ai (X-Forwarded-Proto: https): no redirect, HSTS set"
curl -s -o /dev/null -D - -H 'Host: glendy.ai' -H 'X-Forwarded-Proto: https' "$B/privacy" | grep -iE '^(HTTP|location|strict)'
h "dev tunnel host dev.glendy.ai over http: never redirected, no HSTS"
curl -s -o /dev/null -D - -H 'Host: dev.glendy.ai' "$B/privacy" | grep -iE '^(HTTP|location|strict)'
h "localhost is never redirected and gets no HSTS"
curl -si $B/ | grep -iE '^(HTTP|location|strict)'
