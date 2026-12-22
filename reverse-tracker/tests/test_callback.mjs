import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{verify} from '../callback-worker.mjs';

const query={id:'request',data:'rt1:4321:FLAGS:KxWLRk0MwXxG1GuHiqad_g',
  message:{chat:{id:-10001},message_thread_id:12,message_id:456}};
test('uses the same signature as Python and rejects other topics',async()=>{
  assert.equal((await verify(query,'test-bot')).category,'FLAGS');
  assert.equal(await verify({...query,message:{...query.message,message_thread_id:34}},'test-bot'),undefined);
});
test('posts the prepared document as a reply in the original thread',async t=>{
  const env={REPORT_BOTS:JSON.stringify({example:{token:'test-bot',secret:'shared'}}),GH_REPORT_TOKEN:'read'};
  const request=secret=>new Request('https://test.invalid/example',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:JSON.stringify({callback_query:query})});
  assert.equal((await worker.fetch(request('bad'),env)).status,403);
  let sent;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(String(url).endsWith('/zip')) return new Response(null,{status:302,headers:{location:'https://store.invalid/test'}});
    if(String(url).startsWith('https://store.invalid')) {
      assert.equal(options.headers,undefined);
      return Response.json({FLAGS:{filename:'Product_1_FLAGS.txt',text:'Example text'}});
    }
    if(String(url).endsWith('sendDocument')) sent=options.body;
    return Response.json({ok:true});
  });
  assert.equal((await worker.fetch(request('shared'),env)).status,200);
  assert.equal(sent.get('chat_id'),'-10001');
  assert.equal(sent.get('message_thread_id'),'12');
  assert.equal(await sent.get('document').text(),'Example text');
});
