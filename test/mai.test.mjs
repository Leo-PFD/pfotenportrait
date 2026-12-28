import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {createApp} from '../server.mjs';

test('MAI preview: disabled, validation, multipart edit, errors and persistent limit', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'portrait-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const env={ADMIN_TOKEN:"test-only",PUBLIC_BASE_URL:"https://shop.example",DATA_DIR:dir,MAI_ENDPOINT:'https://demo.services.ai.azure.com/',MAI_DEPLOYMENT:'portrait',MAI_API_KEY:'fake',MAI_DAILY_LIMIT:'2'};
  const image=sharp({create:{width:80,height:120,channels:3,background:'red'}});
  const webp=await image.clone().webp().toBuffer();
  const png=await image.png({compressionLevel:0}).toBuffer();
  let calls=0;
  async function maiFetch(url, options){
    calls++;
    assert.equal(url,'https://demo.services.ai.azure.com/mai/v1/images/edits');
    assert.equal(options.headers['api-key'],'fake');
    assert.equal(options.body.get('model'),'portrait');
    assert.equal(options.body.get('image').type,'image/jpeg');
    assert.match(options.body.get('prompt'),/dog/);
    if(calls===2) return new Response('private provider details',{status:429});
    return Response.json({data:[{b64_json:png.toString('base64')}]});
  }
  let sent;
  const catalogue={selection:async()=>({product:{id:'canvas'},variant:{
    id:'sample',widthMm:400,heightMm:600,printArea:{name:'default',recommendedDpi:300}
  }})};
  const client={quote:async()=>({shippingOptions:[{method:'standard'}]}),
    createDraft:async payload=>{sent=payload;return {id:'mock',status:'draft'};}};
  async function run(check){
    const {server,store}=createApp({env,maiFetch,catalogue,client});
    try{
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      const url='http://127.0.0.1:'+server.address().port+'/api/portrait';
      const post=(body=webp)=>fetch(url,{method:'POST',headers:{'Content-Type':'image/webp','X-Portrait-Preview':'1'},body});
      await check(post,await (await fetch(url)).json());
    } finally {server.close();store.close();}
  }
  await run(async(post,config)=>{
    assert.deepEqual(config,{enabled:false});
    assert.equal((await post()).status,503);
  });
  env.MAI_ENABLED='true';
  await run(async(post,config)=>{
    assert.deepEqual(config,{enabled:true});
    assert.equal((await post('bad')).status,422);
    assert.equal((await post(png)).status,422);
    const result=await post();
    assert.equal(result.status,200);
    assert.equal(result.headers.get('content-type'),'image/png');
    const preview=Buffer.from(await result.arrayBuffer());
    assert.deepEqual(preview,png);
    const save=body=>fetch(result.url+'/print',{method:'POST',headers:{'X-Portrait-Token':result.headers.get('x-portrait-token')},body});
    assert.equal((await save(webp)).status,403);
    const {artworkId}=await (await save(preview)).json();
    assert.ok(artworkId);
    assert.equal((await (await save(preview)).json()).artworkId,artworkId);
    const admin=async(path,data)=>fetch(new URL('/api/admin/'+path,result.url),{
      method:'POST',headers:{Authorization:'Bearer test-only'},body:JSON.stringify(data)
    });
    const draft=await admin('orders',{artworkId,variantId:'sample',clientOrderId:'test-order',recipient:{
      name:'Test',address:{line1:'Test',townOrCity:'Wien',postalOrZipCode:'1010',countryCode:'AT'}
    }});
    assert.equal(draft.status,201);
    assert.equal(sent.submit,false);
    const asset=new URL(sent.items[0].assets[0].url);
    const file=await fetch(new URL(asset.pathname+asset.search,result.url));
    assert.equal(file.headers.get('content-type'),'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),preview);
    assert.equal((await admin('orders/test-order/submit',{})).status,409);
    const failed=await post();
    assert.equal(failed.status,502);
    assert.doesNotMatch(await failed.text(),/private provider details/);
  });
  await run(async post=>assert.equal((await post()).status,429));
  assert.equal(calls,2);
});
