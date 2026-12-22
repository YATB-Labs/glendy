import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { chromium, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'
const OUT='.pr-artifacts/web-analytics', BASE='http://localhost:3171', SITE='https://glendy.ai', PH='https://posthog.verify.invalid'
const UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
installFakeDevVarsForVerify(BASE)
const env={...process.env,GLENDY_LOCAL_BINDINGS:'1',VERIFY_STATE:freshState(Date.now()),VITE_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN:'verify-beacon-token',VITE_PUBLIC_POSTHOG_PROJECT_TOKEN:'phc_local_receiver_only',VITE_PUBLIC_POSTHOG_HOST:PH}
execFileSync('npx',['vite','build'],{env,stdio:'ignore'})
const server=spawn('npx',['vite','preview','--port','3171','--strictPort'],{env,stdio:'ignore',detached:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-blink-features=AutomationControlled',`--user-agent=${UA}`]})
const log:string[]=[]; const raw:unknown[]=[]
let page:Page
const draw=()=>page.evaluate((lines)=>{let p=document.getElementById('verify-panel');if(!p){p=document.createElement('pre');p.id='verify-panel';p.style.cssText='position:fixed;right:12px;top:12px;width:600px;max-height:690px;overflow:hidden;z-index:99999;background:#111827;color:#e5e7eb;font:12px/1.5 ui-monospace,monospace;padding:14px;border-radius:12px;white-space:pre-wrap;margin:0';document.documentElement.append(p)}p.textContent='VERIFY OVERLAY: requests captured from this page (nothing leaves the machine)\n\n'+lines.join('\n')},log).catch(()=>{})
const short=(e:any)=>{const p=e.properties;const x:string[]=[`PostHog ${e.event}  ${p.$current_url}`];if(e.event==='$pageview')x.push(`   referring_domain=${p.$referring_domain} utm_source=${p.utm_source} utm_medium=${p.utm_medium} utm_campaign=${p.utm_campaign}`);if(e.event==='$web_vitals')x.push('   '+['FCP','LCP','CLS','INP'].filter(m=>`$web_vitals_${m}_value` in p).map(m=>`${m}=${Math.round(p[`$web_vitals_${m}_value`]*1000)/1000}`).join(' '));return x}
try{
 await until('up',()=>fetch(BASE).then(r=>r.ok||null,()=>null),60000)
 const ctx=await browser.newContext({viewport:{width:1280,height:720},recordVideo:{dir:OUT,size:{width:1280,height:720}}})
 page=await ctx.newPage()
 await page.route(`${SITE}/**`,async r=>{const u=new URL(r.request().url());return r.fulfill({response:await r.fetch({url:BASE+u.pathname+u.search})})})
 const cors={'access-control-allow-origin':SITE,'access-control-allow-headers':'content-type','access-control-allow-credentials':'true'}
 await page.route('**/cdn-cgi/rum**',r=>{if(r.request().method()==='POST'){const j=r.request().postDataJSON();raw.push({cloudflare:j});log.push(j.eventType===1?`Cloudflare page view  ${j.location}`:`Cloudflare Web Vitals  ${j.location}\n   LCP=${j.lcp?.value} FCP=${j.fcp?.value} CLS=${j.cls?.value} TTFB=${j.ttfb?.value}`);void draw()}return r.fulfill({status:204,headers:cors})})
 await page.route(`${PH}/**`,r=>{const u=new URL(r.request().url());const a='node_modules/posthog-js/dist/'+u.pathname.replace(/^\/static\/([\d.]+\/)?/,'')
  if(u.pathname.startsWith('/static/')&&existsSync(a))return r.fulfill({contentType:'text/javascript',body:readFileSync(a),headers:cors})
  if(u.pathname.startsWith('/array/'))return r.fulfill({json:{supportedCompression:['gzip','gzip-js']},headers:cors})
  if(u.pathname==='/e/'){const b=r.request().postDataBuffer();if(b){const j=JSON.parse((b[0]===0x1f?gunzipSync(b):b).toString());for(const e of [j.batch??j].flat()){raw.push({posthog:e});if(e.event!=='$set'){log.push(...short(e));void draw()}}}}
  return r.fulfill({json:{status:1,flags:{},featureFlags:{}},headers:cors})})
 const wait=(ms:number)=>new Promise(x=>setTimeout(x,ms))
 await page.goto(`${SITE}/privacy?utm_source=yatb-yt&utm_medium=video&utm_campaign=launch&secret=abc#technical`,{referer:'https://www.youtube.com/watch?v=x'})
 await draw(); await wait(6500); await page.screenshot({path:`${OUT}/1-first-page.png`})
 await page.getByRole('link',{name:'Terms of Service',exact:true}).click(); await wait(4500); await page.screenshot({path:`${OUT}/2-client-navigation.png`})
 await page.goto(`${SITE}/login`); await draw(); await wait(5000); await draw(); await page.screenshot({path:`${OUT}/3-page-leave.png`})
 const tag=await page.evaluate(()=>[...document.querySelectorAll('script[data-cf-beacon]')].map(t=>t.outerHTML))
 writeFileSync(`${OUT}/payloads.json`,JSON.stringify({beaconTags:tag,requests:raw},null,2)); console.log(tag,log.join('\n'),'secret leaked:',JSON.stringify(raw).includes('secret='))
 const v=page.video(); await ctx.close(); renameSync(await v!.path(),`${OUT}/flow.webm`)
}finally{await browser.close();process.kill(-server.pid!,'SIGTERM');rmSync('dist',{recursive:true,force:true});restoreDevVarsAfterVerify()}
