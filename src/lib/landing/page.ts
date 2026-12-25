import type { DripMessage } from '@/lib/drip/message'

/** The words on a landing page (landing_pages.content, migration 105). */
export interface LandingContent {
  headline: string
  text: string
  /** Short reasons, one per line on the page. */
  points: string[]
  nameLabel: string
  phoneLabel: string
  button: string
  /** Next to the button: who will write on WhatsApp. Saved with each lead. */
  consent: string
  thanks: string
  /** Pictures as paths in the landing-media bucket. */
  logo?: string
  photo?: string
  /** What the page asks besides name and number. */
  questions?: LandingQuestion[]
  /** Address of the privacy policy. */
  privacy?: string
  /** What comes after sending, below or instead of `thanks`. */
  after?: { to: 'whatsapp'; number: string; text: string; button: string } | { to: 'link'; url: string }
  /** Version B: what differs from the page. Shown while test_id is set. */
  b?: LandingVersion
}

/** What two versions of a page can differ in. The form stays the same, so that they can be compared. */
export type LandingVersion = Pick<LandingContent, 'headline' | 'text' | 'points' | 'button' | 'photo'>

export interface LandingQuestion {
  id: string
  label: string
  type: 'text' | 'choice'
  options: string[]
  required: boolean
  /** Where the answer goes besides the form: a custom field's id, or a field every contact has. */
  field: 'email' | 'company' | (string & {}) | null
}

export interface LandingPage {
  id: string
  account_id: string
  slug: string
  name: string
  is_on: boolean
  content: LandingContent
  calling_code: string
  first_message: DripMessage | null
  lead_stage_id: string | null
  tag_ids: string[]
  owner_id: string | null
  starts_at: string | null
  ends_at: string | null
  test_id: string | null
}

/** Between its start and its end. */
export const isInTime = (page: Pick<LandingPage, 'starts_at' | 'ends_at'>, now = Date.now()) =>
  !(page.starts_at && Date.parse(page.starts_at) > now) && !(page.ends_at && Date.parse(page.ends_at) <= now)

/** The version a visitor sees, as it is noted with views and leads. '' without a test. */
export function pickVariant(page: LandingPage, seen: string | undefined, random = Math.random()): string {
  if (!page.test_id || !page.content.b) return ''
  return isVariant(page, seen) ? seen : `${page.test_id}:${random < 0.5 ? 'a' : 'b'}`
}
export const isVariant = (page: LandingPage, value: unknown): value is string =>
  Boolean(page.test_id) && (value === `${page.test_id}:a` || value === `${page.test_id}:b`)

export const versionOf = (content: LandingContent, variant: string): LandingContent =>
  variant.endsWith(':b') ? { ...content, ...content.b } : content

export const pictureUrl = (path: string) =>
  `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/landing-media/${path.split('/').map(encodeURIComponent).join('/')}`

/** An address that may stand in a link. Nothing else, so no javascript:. */
export function webAddress(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? '')
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

export const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export const STYLE = `
*{box-sizing:border-box;margin:0}
body{font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#17211c;background:#f4f7f5;min-height:100vh;display:flex;justify-content:center;align-items:start;padding:32px 16px}
main{width:100%;max-width:960px;display:grid;gap:28px}
h1{font-size:clamp(1.75rem,6vw,2.75rem);line-height:1.15;letter-spacing:-.02em;text-wrap:balance}
.text{margin-top:14px;font-size:1.0625rem;color:#46544d;white-space:pre-line}
ul{margin-top:20px;padding:0;list-style:none;display:grid;gap:10px}
li{padding-left:30px;position:relative;font-weight:500}
li::before{content:"";position:absolute;left:4px;top:6px;width:7px;height:12px;border:solid #0b7a4b;border-width:0 2.5px 2.5px 0;transform:rotate(45deg)}
form,.done{background:#fff;border:1px solid #dbe4df;border-radius:16px;padding:22px;display:grid;gap:16px;align-content:start}
label{display:grid;gap:6px;font-weight:600;font-size:.9375rem}
input,select{font:inherit;font-weight:400;width:100%;height:50px;padding:0 14px;border:1px solid #a9b8b0;border-radius:10px;background:#fff;color:inherit}
input:focus-visible,select:focus-visible,a:focus-visible,button:focus-visible{outline:3px solid #0b7a4b55;outline-offset:1px;border-color:#0b7a4b}
button{font:inherit;font-weight:700;height:52px;border:0;border-radius:10px;background:#0b7a4b;color:#fff;cursor:pointer}
button:hover{background:#096640}button:disabled{opacity:.65;cursor:wait}
.logo{display:block;height:44px;max-width:200px;object-fit:contain;object-position:left;margin-bottom:22px}
.photo{display:block;width:100%;height:auto;max-height:420px;object-fit:cover;border-radius:14px;margin-top:20px}
.go{display:grid;place-items:center;min-height:52px;padding:0 18px;border-radius:10px;background:#0b7a4b;color:#fff;font-size:1rem;font-weight:700;text-decoration:none}
.go:hover{background:#096640}
.consent a{color:inherit}
.consent{font-size:.8125rem;color:#56645d}
.done p{font-size:1.125rem;font-weight:600;white-space:pre-line}
[role=alert]{font-size:.9375rem;color:#a32020}
[hidden]{display:none!important}
@media(min-width:760px){body{align-items:center}main{grid-template-columns:1.1fr .9fr;gap:56px;align-items:center}form,.done{padding:28px}}
`

// Plain JavaScript for the visitor's browser. The server decides everything
// about the lead; this only keeps the click, sends, and tries again.
const SCRIPT = `
var K='lead:'+location.pathname,form=document.forms[0],btn=form.querySelector('button'),
bad=document.querySelector('[role=alert]'),tries=0;
var click=new URLSearchParams(location.search).get('fbclid'),had=/(?:^|; )_fbc=([^;]*)/.exec(document.cookie);
if(click&&!(had&&had[1].endsWith('.'+click)))
  document.cookie='_fbc=fb.1.'+Date.now()+'.'+click+';path=/;max-age=7776000;samesite=lax';
// The last ad clicked counts: Google's click takes the place of Meta's, and the other way round.
var g=['gclid','gbraid','wbraid'].filter(function(k){return new URLSearchParams(location.search).get(k)})[0];
if(g)document.cookie='_gad='+g+':'+encodeURIComponent(new URLSearchParams(location.search).get(g))+';path=/;max-age=7776000;samesite=lax';
if(g||click)document.cookie=(g?'_fbc':'_gad')+'=;path=/;max-age=0';
function keep(v){try{v?localStorage.setItem(K,v):localStorage.removeItem(K)}catch(e){}}
function kept(){try{return localStorage.getItem(K)}catch(e){return null}}
function id(){return ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g,function(c){return (c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16)})}
function send(body){
  btn.disabled=true;
  fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:body}).then(function(r){
    if(r.status===400||r.status===404){keep();btn.disabled=false;bad.hidden=false;return}
    if(!r.ok)throw 0;
    return r.json().then(function(a){
      keep();bad.hidden=true;form.hidden=true;
      var done=document.querySelector('.done');done.hidden=false;done.focus();
      if(a.event&&window.fbq)fbq(a.name==='Lead'?'track':'trackCustom',a.name,{},{eventID:a.event});
      // A moment for the Pixel, then on to the link.
      var next=form.dataset.next;if(next)setTimeout(function(){location.assign(next)},900);
    });
  }).catch(function(){if(++tries>2)bad.hidden=false;setTimeout(function(){send(body)},Math.min(3e4,1500*tries))});
}
form.addEventListener('submit',function(e){
  e.preventDefault();
  var more={};form.querySelectorAll('[data-q]').forEach(function(i){more[i.dataset.q]=i.value});
  var body=JSON.stringify({id:id(),name:form.name.value,phone:form.phone.value,answers:more,variant:form.dataset.variant,url:location.href});
  keep(body);send(body);
});
if(kept())send(kept());
navigator.sendBeacon(location.pathname.replace(/\\/$/,'')+'/view',JSON.stringify({variant:form.dataset.variant,url:location.href}));
`

const pixel = (id: string) => `<script>
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init','${id.replace(/\D/g, '')}');fbq('track','PageView');
</script>`

const ask = (q: LandingQuestion) => {
  const attrs = `data-q="${esc(q.id)}"${q.required ? ' required' : ''}`
  return `<label>${esc(q.label)}${q.type === 'choice'
    ? `<select ${attrs}><option value=""></option>${q.options.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`
    : `<input ${attrs} maxlength="500"${q.field === 'email' ? ' type="email" autocomplete="email"' : q.field === 'company' ? ' autocomplete="organization"' : ''}>`}</label>`
}

/** What the visitor sees once the form is in. */
function done({ thanks, after }: LandingContent): string {
  const digits = after?.to === 'whatsapp' ? after.number.replace(/\D/g, '') : ''
  return `<p>${esc(thanks)}</p>${after?.to === 'whatsapp' && digits
    ? `<a class="go" href="https://wa.me/${digits}${after.text ? `?text=${esc(encodeURIComponent(after.text))}` : ''}">${esc(after.button)}</a>` : ''}`
}

/**
 * The whole page as one small file, so that it opens fast from an ad on a
 * phone. Without `live` it is the preview in the CRM: nothing runs.
 */
export function landingHtml(
  content: LandingContent,
  live?: { pixelId: string | null; variant?: string },
  /** The preview after sending. */
  sent = false,
): string {
  const photo = content.photo ? esc(pictureUrl(content.photo)) : ''
  const next = content.after?.to === 'link' ? webAddress(content.after.url) : null
  const privacy = webAddress(content.privacy)
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(content.headline)}</title><meta name="description" content="${esc(content.text.slice(0, 160))}">
<meta property="og:title" content="${esc(content.headline)}"><meta property="og:description" content="${esc(content.text.slice(0, 160))}">${photo ? `<meta property="og:image" content="${photo}">` : ''}
<style>${STYLE}</style>${live?.pixelId ? pixel(live.pixelId) : ''}</head>
<body><main>
<section>${content.logo ? `<img class="logo" src="${esc(pictureUrl(content.logo))}" alt="">` : ''}<h1>${esc(content.headline)}</h1>
${content.text ? `<p class="text">${esc(content.text)}</p>` : ''}
${photo ? `<img class="photo" src="${photo}" alt="">` : ''}
${content.points.length ? `<ul>${content.points.map((point) => `<li>${esc(point)}</li>`).join('')}</ul>` : ''}</section>
<div>
<form data-variant="${esc(live?.variant ?? '')}"${next ? ` data-next="${esc(next)}"` : ''}${sent ? ' hidden' : ''}>
<label>${esc(content.nameLabel)}<input name="name" autocomplete="name" maxlength="100" required></label>
<label>${esc(content.phoneLabel)}<input name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="30" required></label>
${(content.questions ?? []).map(ask).join('\n')}
<button>${esc(content.button)}</button>
<p class="consent">${esc(content.consent)}${privacy ? ` <a href="${esc(privacy)}" target="_blank" rel="noopener">Privacy policy</a>` : ''}</p>
<p role="alert" hidden>Not sent yet. Please keep this page open, or try again.</p>
</form>
<div class="done" role="status" tabindex="-1"${sent ? '' : ' hidden'}>${done(content)}</div>
</div>
</main>${live ? `<script>${SCRIPT}</script>` : ''}</body></html>`
}
