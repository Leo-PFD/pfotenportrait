import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHmac} from 'node:crypto';
import sharp from 'sharp';
import {createApp} from '../server.mjs';
import {Catalogue,normalizeVariant} from '../lib/catalogue.mjs';
import {ProdigiClient} from '../lib/prodigi.mjs';
import {retailPrice,checkoutQuote} from '../lib/pricing.mjs';
import {printCheck,preparePrint} from '../lib/print.mjs';
import {Store} from '../lib/store.mjs';
import {FulfilmentService} from '../lib/service.mjs';
import {verifyWebhook,signAsset,verifyAsset} from '../lib/security.mjs';
const snapshot=JSON.parse(await readFile(new URL('../catalogue.snapshot.json',import.meta.url)));
const variants=new Map(snapshot.products.flatMap(p=>p.variants.map(v=>[v.sku,v])));
const fakeClient=()=>({mode:'live',variant:async s=>structuredClone(variants.get(s)),quote:async()=>({total:{amount:'39.00',currency:'EUR'},shippingOptions:[{method:'standard',cost:{amount:'9.00',currency:'EUR'}}]}),createDraft:async()=>({id:'ord-test',status:'draft'}),order:async()=>({id:'ord-test',status:'draft'}),shipments:async()=>[]});

test('supplier dimensions distinguish physical frame, motif and canvas wrap',()=>{
 const p=snapshot.products.find(p=>p.id==='framed'),v=normalizeVariant(p,p.variants[0]);
 assert.equal(v.widthMm,300);assert.equal(v.printArea.widthMm,200);assert.equal(v.widthPx,2363);assert.equal(v.attributes.color,'black');
 const c=snapshot.products[0],cv=normalizeVariant(c,c.variants[0]);assert.equal(cv.widthMm,304.8);assert.equal(cv.printArea.widthMm,368.3);assert.equal(cv.physicalLabel,'30,48 × 40,64 cm');
});
test('low resolution blocked and edge-to-edge cropping computes effective dpi correctly',()=>{
 const p=snapshot.products[0],v=normalizeVariant(p,p.variants[0]);
 assert.equal(printCheck({width:1024,height:1536},v,p.id).readyForPrint,false);
 const q=printCheck({width:4000,height:6000},v,p.id);assert.equal(q.quality,'excellent');assert.equal(q.bordersPossible,false);assert.equal(q.cropPercent,11);assert.equal(q.effectiveDpi,333);
 assert.throws(()=>printCheck({width:-1,height:100},v,p.id));
});
test('print generation uses exact print area and leaves canvas wrap white',async()=>{
 const buffer=await sharp({create:{width:300,height:450,channels:3,background:'#d00000'}}).png().toBuffer();
 const v={widthMm:25.4,heightMm:38.1,widthPx:420,heightPx:570,printArea:{widthMm:35.56,heightMm:48.26,recommendedDpi:300}};
 const result=await preparePrint(buffer,v,'canvas');const {data,info}=await sharp(result.buffer).raw().toBuffer({resolveWithObject:true});
 assert.equal(info.width,420);assert.equal(info.height,570);assert.ok(data[0]>245&&data[1]>245&&data[2]>245);
 const center=((285*420)+210)*3;assert.ok(data[center]>150&&data[center+1]<30);
});
test('signed artwork links expire and cannot be changed',()=>{
 const id='123',now=1000000,expires=1100,sig=signAsset(id,expires,'secret');
 assert.equal(verifyAsset(id,expires,sig,'secret',now),true);assert.equal(verifyAsset('456',expires,sig,'secret',now),false);assert.equal(verifyAsset(id,expires,sig,'secret',1200000),false);
});
test('webhooks reject tampering and replayed timestamps',()=>{
 const raw=Buffer.from('{"id":"evt-test"}'),t=Math.floor(Date.now()/1000),secret='test-signing-secret';
 const sig=createHmac('sha256',secret).update(t+'.').update(raw).digest('hex');
 assert.equal(verifyWebhook(raw,`t=${t}, v1=${sig}`,secret),true);assert.equal(verifyWebhook(Buffer.from('{}'),`t=${t}, v1=${sig}`,secret),false);assert.equal(verifyWebhook(raw,`t=${t}, v1=${sig}`,secret,(t+301)*1000),false);
});
test('mode mismatch rejected and draft creation never submits automatically',async()=>{
 assert.throws(()=>new ProdigiClient({key:'sandbox_x',mode:'live'}));
 let sent;const c=new ProdigiClient({key:'live_x',fetchImpl:async(url,options)=>{sent=JSON.parse(options.body);return new Response(JSON.stringify({data:{id:'draft1'}}),{status:202});}});
 await c.createDraft({submit:true,items:[]},'order-test');assert.equal(sent.submit,false);
});
test('order recovery reuses idempotency key and production remains blocked',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pfoten-test-')),store=new Store(dir),client=fakeClient();let calls=0;
 client.createDraft=async(payload,key)=>{calls++;assert.equal(key,'pfotenportrait-order123');assert.equal(payload.submit,false);return {id:'remote1',status:'draft'};};
 store.reserve('order123','placeholder',{request:{submit:false},preparedId:'x'});
 const service=new FulfilmentService({client,catalogue:new Catalogue(client),store,dataDir:dir,publicUrl:'https://example.test',secret:'secret',liveEnabled:false});
 const input={clientOrderId:'order123'};
 // A reserved order with a different payload is rejected, never silently replaced.
 await assert.rejects(service.draft(input),e=>e.code==='idempotency_conflict');
 await assert.rejects(service.submit('order123',{paymentReference:'test'}),e=>e.code==='fulfilment_disabled');
 assert.equal(calls,0);store.close();await rm(dir,{recursive:true,force:true});
});
test('HTTP endpoints protect supplier writes, private files and supplier callbacks',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pfoten-http-')),env={DATA_DIR:dir,ADMIN_TOKEN:'test-only-admin-token',PUBLIC_BASE_URL:'https://example.test',PRODIGI_WEBHOOK_SECRET:'webhook-test-secret'};
 const app=createApp({env,client:fakeClient()});await new Promise((ok,no)=>{app.server.once('error',no);app.server.listen(0,'127.0.0.1',ok);});
 const base='http://127.0.0.1:'+app.server.address().port;
 try{
  assert.equal((await fetch(base+'/.env')).status,404);assert.equal((await fetch(base+'/data/fulfilment.sqlite')).status,404);
  assert.equal((await fetch(base+'/api/admin/orders',{method:'POST',body:'{}'})).status,401);
  assert.equal((await fetch(base+'/api/webhooks/prodigi',{method:'POST',body:'{}'})).status,401);
  const shipping=await fetch(base+'/api/checkout/quote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({variantId:'GLOBAL-CAN-12X16',unitGrossCents:1,shippingAddress:{line1:'Test',townOrCity:'Wien',postalOrZipCode:'1010',countryCode:'AT'}})});const total=await shipping.json();assert.equal(shipping.status,200);assert.equal(total.unitGrossCents,4790);assert.equal(total.shippingGrossCents,1080);assert.equal('items' in total,false);
  const catalog=await (await fetch(base+'/api/catalogue')).json();assert.equal(catalog.products.length,3);assert.equal(catalog.products[0].variants.length,3);
  const invalid=await fetch(base+'/api/print-check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({variantId:'BAD',width:1000,height:1000})});assert.equal(invalid.status,400);
  const q=await fetch(base+'/api/admin/quotes',{method:'POST',headers:{Authorization:'Bearer '+env.ADMIN_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({variantId:'GLOBAL-FAP-12X16',shippingAddress:{line1:'Test',townOrCity:'Wien',postalOrZipCode:'1010',countryCode:'AT'}})});assert.equal(q.status,200);
  const raw=JSON.stringify({id:'event-one',type:'order.updated',data:{orderId:'x'},occurredAt:new Date().toISOString()}),t=Math.floor(Date.now()/1000);const sig=createHmac('sha256',env.PRODIGI_WEBHOOK_SECRET).update(t+'.'+raw).digest('hex');
  for(const duplicate of [false,true]){const r=await fetch(base+'/api/webhooks/prodigi',{method:'POST',headers:{'X-Prodigi-Signature':`t=${t}, v1=${sig}`},body:raw});assert.equal((await r.json()).duplicate,duplicate);}
 }finally{await new Promise(ok=>app.server.close(ok));app.store.close();await rm(dir,{recursive:true,force:true});}
});
test('concurrent draft requests create one supplier order and persist it for retries',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'pfoten-draft-')),store=new Store(dir),client=fakeClient();let calls=0;
 client.createDraft=async(payload,key)=>{calls++;assert.equal(payload.submit,false);assert.equal(payload.items[0].sizing,'fitPrintArea');assert.match(payload.items[0].assets[0].url,/^https:\/\/example.test\/print-assets\//);await new Promise(r=>setTimeout(r,5));return {id:'remote-123',status:'draft'};};
 const v={id:'small-canvas',widthMm:25.4,heightMm:38.1,widthPx:420,heightPx:570,printArea:{name:'default',widthMm:35.56,heightMm:48.26,recommendedDpi:300},attributes:{wrap:'white'}};
 const catalogue={selection:async()=>({variant:v,product:{id:'canvas'}})};
 const service=new FulfilmentService({client,catalogue,store,dataDir:dir,publicUrl:'https://example.test',secret:'test-secret'});
 const art=await service.upload(await sharp({create:{width:300,height:450,channels:3,background:'#ff0000'}}).png().toBuffer());
 const input={clientOrderId:'order-concurrent',variantId:v.id,artworkId:art.id,recipient:{name:'Test Recipient',address:{line1:'Test',townOrCity:'Wien',postalOrZipCode:'1010',countryCode:'AT'}},quantity:1};
 const [a,b]=await Promise.all([service.draft(input),service.draft(input)]);assert.equal(a.prodigiOrderId,b.prodigiOrderId);assert.equal(calls,1);
 assert.equal((await service.draft(input)).reused,true);assert.equal(calls,1);
 await assert.rejects(service.draft({...input,quantity:2}),e=>e.code==='idempotency_conflict');
 store.close();await rm(dir,{recursive:true,force:true});
});
test('supplier shipping method casing is normalized for submission',async()=>{
 const c=new ProdigiClient({key:'live_x',fetchImpl:async()=>new Response(JSON.stringify({data:{shippingOptions:[{method:'Standard'},{method:'Express'}]}}))});
 assert.deepEqual((await c.quote({})).shippingOptions.map(x=>x.method),['standard','express']);
});

test('mismatched aspect ratios fill the complete face without white bands',async()=>{
 const buffer=await sharp({create:{width:600,height:900,channels:3,background:'#d00000'}}).png().toBuffer();
 const v={widthMm:25.4,heightMm:25.4,widthPx:420,heightPx:420,printArea:{widthMm:35.56,heightMm:35.56,recommendedDpi:300}};
 for(const product of ['canvas','poster','framed']){
  const {buffer:out,check}=await preparePrint(buffer,v,product);
  assert.equal(check.bordersPossible,false);
  const {data,info}=await sharp(out).raw().toBuffer({resolveWithObject:true});
  const inset=product==='canvas'?65:2;
  for(const [x,y] of [[inset,inset],[info.width-inset-1,inset],[inset,info.height-inset-1],[info.width-inset-1,info.height-inset-1]]){
   const i=(y*info.width+x)*info.channels;assert.ok(data[i]>150&&data[i+1]<35&&data[i+2]<35,product+' face must remain red at every corner');
  }
 }
 const q=printCheck({width:1000,height:5000},v,'canvas');assert.equal(q.effectiveDpi,1000);
 const low=printCheck({width:100,height:5000},v,'canvas');assert.equal(low.readyForPrint,false);
});

test('all nine retail variants use VAT-inclusive prices with shipping excluded',async()=>{
 const catalogue=await new Catalogue(fakeClient()).publicCatalogue();
 const prices=catalogue.products.flatMap(p=>p.variants.map(v=>v.retailPrice));
 assert.equal(prices.length,9);
 for(const p of prices){assert.ok(Number.isSafeInteger(p.grossCents)&&p.grossCents>0);assert.equal(p.vatRate,0.2);assert.equal(p.shipping.included,false);}
 assert.throws(()=>retailPrice('not-a-real-variant'));
});
test('checkout adds supplier standard postage only, with VAT and authoritative item price',()=>{
 const q={shippingOptions:[{method:'express',cost:{amount:'20',currency:'EUR'}},{method:'standard',cost:{amount:'10',currency:'EUR'}}],items:{amount:'9999',currency:'EUR'}};
 const result=checkoutQuote('GLOBAL-CAN-12X16',2,q,'AT');
 assert.equal(result.unitGrossCents,4790);assert.equal(result.merchandiseGrossCents,9580);assert.equal(result.shippingGrossCents,1200);assert.equal(result.totalGrossCents,10780);assert.equal(result.taxCents,1797);
 assert.equal(JSON.stringify(result).includes('9999'),false);
 assert.throws(()=>checkoutQuote('GLOBAL-CAN-12X16',1,q,'CH'));
 assert.throws(()=>checkoutQuote('GLOBAL-CAN-12X16',1,{shippingOptions:[]},'AT'));
});

test('Gelato frame quotes normalize postage without leaking key and preserve product price',async()=>{
 const {Suppliers}=await import('../lib/suppliers.mjs');const before=process.env.GELATO_API_KEY;process.env.GELATO_API_KEY='test';
 try{const c=new Suppliers({key:'live_test'});c.gelato.quote=async()=>({quotes:[{products:[{price:31.61}],carrierSurcharge:{price:.3},shipmentMethods:[{type:'express',price:1},{type:'normal',price:7.62,shipmentMethodUid:'normal-id'}]}]});
 const q=await c.quote({items:[{catalogueVariantId:'GLOBAL-BOXM-12X16',quantity:1}],shippingAddress:{countryCode:'AT',line1:'Test',townOrCity:'Wien',postalOrZipCode:'1010'}});
 assert.equal(Number(q.shippingOptions[0].cost.amount),7.92);assert.equal(Number(q.shippingOptions[0].items.amount),31.61);assert.equal(q.supplier,'gelato');
 c.gelato.request=async()=>({orderType:'draft',id:'remote1',items:[]});assert.equal((await c.order('gelato_remote1')).status,'draft');
 }finally{if(before===undefined)delete process.env.GELATO_API_KEY;else process.env.GELATO_API_KEY=before;}
});
