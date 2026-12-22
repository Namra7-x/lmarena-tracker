// Optional stand-alone Telegram webhook. The scheduler has no dependency on it.
const utf8 = new TextEncoder();
const recentlySent = new Map();
async function mac(token, data) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(token),
    {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(data)));
  return btoa(String.fromCharCode(...sig.slice(0,16))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}
function equal(a,b) {
  if (!a || a.length!==b.length) return false;
  let diff=0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return !diff;
}
export async function verify(query, token) {
  const msg = query?.message;
  if (!msg?.chat?.id || !msg.message_id || msg.forward_origin) return;
  const match = /^rt1:([1-9]\d{0,18}):([A-Z_]{2,18}):([\w-]{22})$/.exec(query.data);
  if (!match) return;
  const [,id,category,sig] = match;
  const context = ['rt1',id,category,msg.chat.id,msg.message_thread_id || ''].join(':');
  if (equal(sig,await mac(token,context))) return {id,category,msg};
  if (msg.chat.username) {
    const named=['rt1',id,category,'@'+msg.chat.username,msg.message_thread_id || ''].join(':');
    if (equal(sig,await mac(token,named))) return {id,category,msg};
  }
}
async function page(env,id,category) {
  const url = 'https://api.github.com/repos/Namra7-x/lmarena-tracker/actions/artifacts/'+id+'/zip';
  let res = await fetch(url,{redirect:'manual',headers:{
    Authorization:'Bearer '+env.GH_REPORT_TOKEN, 'User-Agent':'release-reports'
  }});
  if ([301,302,307,308].includes(res.status)) {
    const next = new URL(res.headers.get('location'));
    if (next.protocol!=='https:') throw Error('redirect');
    res = await fetch(next,{redirect:'error'}); // No token on signed storage URLs
  }
  if (!res.ok) throw Error('unavailable');
  const reader=res.body.getReader();
  let text='', size=0;
  const decoder=new TextDecoder();
  for (;;) {
    const {value,done}=await reader.read();
    if (done) break;
    size+=value.length;
    if (size>4000000) { await reader.cancel(); throw Error('size'); }
    text+=decoder.decode(value,{stream:true});
  }
  const entry=JSON.parse(text+decoder.decode())[category];
  if (!entry?.text?.trim() || !new RegExp('^[a-zA-Z0-9_.-]{1,210}_'+category+'\\.txt$').test(entry.filename)) throw Error('page');
  return entry;
}
export default {
  async fetch(request,env) {
    const name = new URL(request.url).pathname.slice(1);
    if (request.method!=='POST'||!/^\w{1,30}$/.test(name)) return new Response(null,{status:404});
    const config=JSON.parse(env.REPORT_BOTS)[name];
    if (!config?.secret || !equal(request.headers.get('x-telegram-bot-api-secret-token'),config.secret))
      return new Response(null,{status:403});
    const token=config.token;
    const query=(await request.json()).callback_query;
    const matched=await verify(query,token);
    if (!matched) return new Response(null);
    const {id,category,msg}=matched;
    const api='https://api.telegram.org/bot'+token+'/';
    const now=Date.now();
    for (const [key,until] of recentlySent) if (until<now) recentlySent.delete(key);
    const duplicate=recentlySent.has(query.data);
    recentlySent.set(query.data,now+30000);
    const answer=fetch(api+'answerCallbackQuery',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({callback_query_id:query.id,text:duplicate?'Already requested':'Fetching the TXT file'})}).catch(()=>null);
    if (!duplicate) {
      try {
        const entry=await page(env,id,category);
        const form=new FormData();
        form.set('chat_id',String(msg.chat.id));
        if (msg.message_thread_id) form.set('message_thread_id',String(msg.message_thread_id));
        form.set('reply_parameters',JSON.stringify({message_id:msg.message_id,allow_sending_without_reply:true}));
        form.set('document',new Blob([entry.text],{type:'text/plain;charset=utf-8'}),entry.filename);
        const result=await fetch(api+'sendDocument',{method:'POST',body:form});
        if (!result.ok || !(await result.json()).ok) throw Error('delivery');
      } catch {
        recentlySent.delete(query.data);
        return new Response(null,{status:503});
      }
    }
    await answer;
    return new Response(null);
  }
};
