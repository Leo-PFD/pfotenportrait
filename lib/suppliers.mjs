import {ProdigiClient,ApiError} from './prodigi.mjs';
import {GelatoClient} from './gelato.mjs';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const mapping=JSON.parse(await readFile(new URL('../gelato.config.json',import.meta.url)));
export class Suppliers extends ProdigiClient {
 constructor(options){super(options);this.gelato=new GelatoClient();}
 async variant(sku){const m=mapping[sku];if(!process.env.GELATO_API_KEY||!m)return super.variant(sku);const p=await this.gelato.product(m.uid);if(p.attributes.ProductStatus!=='activated')throw new ApiError('Rahmen derzeit nicht verfügbar.',503);return {sku,name:m.name,dimensions:{width:{mm:m.widthMm},height:{mm:m.heightMm}},printAreas:[{name:'default',widthMm:m.widthMm,heightMm:m.heightMm,recommendedDpi:300}],attributes:{},shipsTo:p.supportedCountries};}
 async quote(body){const item=body.items[0],m=mapping[item.catalogueVariantId];if(!process.env.GELATO_API_KEY||!m)return super.quote(body);const a=body.shippingAddress;const q=await this.gelato.quote({orderReferenceId:'quote-'+Date.now(),customerReferenceId:'pfotenportrait',currency:'EUR',recipient:{country:a.countryCode,firstName:'Preis',lastName:'Abfrage',addressLine1:a.line1,city:a.townOrCity,postCode:a.postalOrZipCode,email:'quote@example.com'},products:[{itemReferenceId:'one',productUid:m.uid,quantity:item.quantity}],allowMultipleQuotes:false});if(q.quotes?.length!==1)throw new ApiError('Kein eindeutiges Versandangebot.',503);const v=q.quotes[0];return {supplier:'gelato',shippingOptions:v.shipmentMethods.filter(s=>['normal','standard'].includes(s.type)).sort((a,b)=>a.price-b.price).slice(0,1).map(s=>({method:'standard',cost:{amount:String(s.price+(v.carrierSurcharge?.price||0)+(v.territorySurcharge?.price||0)),currency:'EUR'},items:{amount:String(v.products.reduce((n,p)=>n+p.price,0)),currency:'EUR'},shipmentMethodUid:s.shipmentMethodUid})),quotedAt:new Date().toISOString()};}
 async createDraft(body,key){const m=mapping[body.items[0].sku];if(!process.env.GELATO_API_KEY||!m)return super.createDraft(body,key);const ref=body.merchantReference;
 const existing=await this.gelato.request('/v4/orders:search',{body:{orderReferenceId:ref,limit:100}});
 if(existing.orders?.length>1)throw new ApiError('Mehrere Lieferantenaufträge: manuell prüfen.',409);
 if(existing.orders?.length===1)return {id:'gelato_'+existing.orders[0].id,status:existing.orders[0].orderType==='draft'?'draft':existing.orders[0].fulfillmentStatus};
 const dir=resolve(process.env.DATA_DIR||'data','gelato-attempts');await mkdir(dir,{recursive:true,mode:0o700});
 const marker=join(dir,createHash('sha256').update(key).digest('hex')+'.json');
 try{await writeFile(marker,JSON.stringify({ref,at:new Date().toISOString()}),{flag:'wx',mode:0o600});}catch(e){if(e.code==='EEXIST')throw new ApiError('Vorherige Anfrage möglicherweise erstellt. Bitte später Status prüfen; keine automatische Doppelbestellung.',409,'ambiguous_order');throw e;}
 const r=body.recipient,a=r.address,names=r.name.trim().split(/\s+/);if(!r.email)throw new ApiError('Für Gelato ist eine Empfänger-E-Mail erforderlich.',422);
 const q=await this.quote({items:[{catalogueVariantId:body.items[0].sku,quantity:body.items[0].quantity}],shippingAddress:a});
 const created=await this.gelato.request('/v4/orders',{body:{orderType:'draft',orderReferenceId:ref,customerReferenceId:'pfotenportrait',currency:'EUR',shipmentMethodUid:q.shippingOptions[0].shipmentMethodUid,shippingAddress:{country:a.countryCode,firstName:names.shift(),lastName:names.join(' ')||'-',addressLine1:a.line1,addressLine2:a.line2,city:a.townOrCity,postCode:a.postalOrZipCode,email:r.email,phone:r.phoneNumber},items:[{itemReferenceId:'one',productUid:m.uid,quantity:body.items[0].quantity,files:[{type:'default',url:body.items[0].assets[0].url}]}]}});
 return {id:'gelato_'+created.id,status:'draft'};}
 async order(id){if(!id.startsWith('gelato_'))return super.order(id);const o=await this.gelato.request('/v4/orders/'+encodeURIComponent(id.slice(7)));return {...o,id,status:o.orderType==='draft'?'draft':o.fulfillmentStatus};}
 async shipments(id){if(!id.startsWith('gelato_'))return super.shipments(id);const o=await this.order(id);return o.shipments||o.items?.flatMap(i=>i.shipments||[])||[];}
 async submit(id){if(!id.startsWith('gelato_'))return super.submit(id);return this.gelato.request('/v4/orders/'+encodeURIComponent(id.slice(7)),{method:'PATCH',body:{orderType:'order'}});}
 async cancel(id){if(!id.startsWith('gelato_'))return super.cancel(id);throw new ApiError('Gelato-Auftrag bitte im Gelato-Dashboard stornieren.',409,'manual_cancel');}
}
