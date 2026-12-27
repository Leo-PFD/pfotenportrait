import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {ApiError} from './prodigi.mjs';
import {inspectImage,preparePrint,printCheck} from './print.mjs';
import {signAsset} from './security.mjs';
const clean=(v,max=100)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
export function address(input){
  const a={};for(const [k,max] of Object.entries({line1:100,line2:100,townOrCity:50,stateOrCounty:50,postalOrZipCode:20,countryCode:2}))if(input?.[k])a[k]=clean(input[k],max);
  if(!a.line1||!a.townOrCity||!a.postalOrZipCode||!['AT','DE','CH'].includes(a.countryCode))throw new ApiError('Bitte eine vollständige Lieferadresse in Österreich, Deutschland oder der Schweiz angeben.');return a;
}
function quantity(n=1){if(!Number.isInteger(n)||n<1||n>10)throw new ApiError('Die Stückzahl muss zwischen 1 und 10 liegen.');return n;}
export class FulfilmentService{
  constructor({client,catalogue,store,dataDir,publicUrl,secret,liveEnabled=false}){Object.assign(this,{client,catalogue,store,dataDir,publicUrl,secret,liveEnabled});this.pending=new Map();}
  async savePortrait(id,png){
    const meta=await inspectImage(png);
    if(meta.format!=='png')throw new ApiError('PNG erwartet.');
    const now=Date.now();
    this.store.db.prepare('DELETE FROM portraits WHERE expires<=?').run(now);
    this.store.db.prepare('INSERT OR IGNORE INTO portraits VALUES(?,?,?)').run(id,now+86400000,png);
    if(!this.store.artwork(id))this.store.saveArtwork(id,{...meta,source:'mai',createdAt:new Date(now).toISOString()});
    return {artworkId:id};
  }
  async upload(buffer){const meta=await inspectImage(buffer);const normalized=await sharp(buffer).rotate().toColourspace('srgb').flatten({background:'#ffffff'}).jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer();const id=randomUUID();await mkdir(join(this.dataDir,'originals'),{recursive:true,mode:0o700});await writeFile(join(this.dataDir,'originals',id+'.jpg'),normalized,{mode:0o600});const record={...meta,createdAt:new Date().toISOString(),byteLength:normalized.length};this.store.saveArtwork(id,record);return {id,...record};}
  async check({artworkId,variantId}){const art=this.store.artwork(artworkId);if(!art)throw new ApiError('Bild nicht gefunden.',404);const {variant,product}=await this.catalogue.selection(variantId);const check=printCheck(art,variant,product.id);if(art.source==='mai')check.printFilePixels=check.source;return check;}
  async quote(input){const {variant}=await this.catalogue.selection(input.variantId);const q=quantity(input.quantity);const a=address(input.shippingAddress);if(input.shippingMethod&&!['budget','standard','standardplus','express','overnight'].includes(input.shippingMethod))throw new ApiError('Ungültige Versandart.');return this.client.quote({items:[{catalogueVariantId:variant.id,quantity:q,attributes:variant.attributes,assets:[{printArea:variant.printArea.name}]}],shippingAddress:a,currencyCode:'EUR',...(input.shippingMethod?{shippingMethod:input.shippingMethod}:{})});}
  async draft(input){
    const id=clean(input.clientOrderId);if(!/^[a-zA-Z0-9_-]{8,100}$/.test(id))throw new ApiError('Eine eindeutige Bestellreferenz mit 8–100 Zeichen ist erforderlich.');
    const hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const existing=this.store.order(id);if(existing&&existing.hash!==hash)throw new ApiError('Diese Bestellreferenz wurde bereits für einen anderen Inhalt verwendet.',409,'idempotency_conflict');
    if(this.pending.has(id)){const pending=this.pending.get(id);if(pending.hash!==hash)throw new ApiError('Diese Bestellreferenz wird bereits mit anderem Inhalt verarbeitet.',409,'idempotency_conflict');return pending.promise;}
    const task=this.createOrRecover(id,hash,input);this.pending.set(id,{hash,promise:task});try{return await task;}finally{this.pending.delete(id);}
  }
  async createOrRecover(id,hash,input){
    let local=this.store.order(id);
    if(local?.remote_id)return {id,prodigiOrderId:local.remote_id,reused:true};
    if(!local){
      const {variant,product}=await this.catalogue.selection(input.variantId);quantity(input.quantity);
      if(!input.recipient||!clean(input.recipient.name))throw new ApiError('Empfängername fehlt.');
      const recipient={name:clean(input.recipient.name),address:address(input.recipient.address)};
      if(input.recipient.email){if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.recipient.email)||input.recipient.email.length>254)throw new ApiError('Ungültige E-Mail-Adresse.');recipient.email=input.recipient.email;}
      if(input.recipient.phoneNumber)recipient.phoneNumber=clean(input.recipient.phoneNumber,20);
      const meta=this.store.artwork(input.artworkId);if(!meta)throw new ApiError('Druckmotiv fehlt.',404);
      if(!/^https:\/\//.test(this.publicUrl))throw new ApiError('Eine öffentliche HTTPS-Adresse ist erforderlich.',503);
      const native=meta.source==='mai';
      const extension=native?'.png':'.jpg';
      let buffer,check;
      if(native){
        const row=this.store.db.prepare('SELECT png FROM portraits WHERE id=? AND expires>?').get(input.artworkId,Date.now());
        if(!row)throw new ApiError('Druckmotiv abgelaufen.',410);
        buffer=Buffer.from(row.png);
        check=printCheck(meta,variant,product.id);
        check.printFilePixels=check.source;
        check.sizing='fillPrintArea';
      }else{
        const source=await readFile(join(this.dataDir,'originals',input.artworkId+'.jpg'));
        ({buffer,check}=await preparePrint(source,variant,product.id));
      }
      const preparedId=randomUUID();await mkdir(join(this.dataDir,'prepared'),{recursive:true,mode:0o700});await writeFile(join(this.dataDir,'prepared',preparedId+extension),buffer,{mode:0o600});
      const expires=Math.floor(Date.now()/1000)+45*86400;const signature=signAsset(preparedId,expires,this.secret);
      const url=`${this.publicUrl}/print-assets/${preparedId}${extension}?expires=${expires}&signature=${signature}`;
      const shippingQuote=await this.quote({...input,shippingAddress:recipient.address});
      const method=input.shippingMethod||shippingQuote.shippingOptions?.[0]?.method;
      if(!method||!shippingQuote.shippingOptions?.some(x=>x.method===method))throw new ApiError('Diese Lieferart ist für das Produkt und die Adresse nicht verfügbar.',422);
      const payload={merchantReference:id,recipient,shippingMethod:method,items:[{sku:variant.id,quantity:input.quantity||1,sizing:native?'fillPrintArea':'fitPrintArea',attributes:variant.attributes,assets:[{printArea:variant.printArea.name,url,md5Hash:createHash('md5').update(buffer).digest('hex')}]}],metadata:{shop:'pfotenportrait',artworkId:input.artworkId},submit:false};
      local=this.store.reserve(id,hash,{request:payload,printCheck:check,quote:shippingQuote,preparedId});
    }
    // Prodigi claims the idempotency key before creation. Recovery after a crash reuses the saved request and key.
    const order=await this.client.createDraft(local.payload.request,'pfotenportrait-'+id);
    if(!order?.id)throw new ApiError('Prodigi hat keine Bestell-ID zurückgegeben.',502);
    this.store.remote(id,order.id);return {id,prodigiOrderId:order.id,status:order.status,submitted:false};
  }
  async status(id){const local=this.store.order(id);if(!local?.remote_id)throw new ApiError('Bestellung nicht gefunden.',404);return {id,order:await this.client.order(local.remote_id),shipments:await this.client.shipments(local.remote_id)};}
  async submit(id,{paymentReference}={}){
    if(!this.liveEnabled)throw new ApiError('Die Produktionsfreigabe ist noch deaktiviert.',409,'fulfilment_disabled');
    if(!clean(paymentReference,200))throw new ApiError('Eine serverseitig geprüfte Zahlungsreferenz ist erforderlich.',409,'payment_required');
    const local=this.store.order(id);if(!local?.remote_id)throw new ApiError('Bestellung nicht gefunden.',404);
    const current=await this.client.order(local.remote_id);
    if(current.status!=='draft')return {id,order:current,reused:true};
    // Operator-only endpoint. Never accept payment claims from the storefront/browser checkout.
    this.store.event('payment-'+id,{orderId:id,paymentReference,source:'authenticated_operator',at:new Date().toISOString()});
    return {id,order:await this.client.submit(local.remote_id)};
  }
  async cancel(id){const local=this.store.order(id);if(!local?.remote_id)throw new ApiError('Bestellung nicht gefunden.',404);return {id,order:await this.client.cancel(local.remote_id)};}
}
