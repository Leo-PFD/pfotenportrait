import {ApiError} from './prodigi.mjs';
export class GelatoClient {
 constructor({key=process.env.GELATO_API_KEY,fetchImpl=fetch}={}){this.key=key;this.fetch=fetchImpl;}
 async request(path,{product=false,body,method}={}){
  if(!this.key)throw new ApiError('Gelato ist noch nicht eingerichtet.',503,'gelato_unconfigured');
  let r;try{r=await this.fetch((product?'https://product.gelatoapis.com':'https://order.gelatoapis.com')+path,{method:method||(body?'POST':'GET'),headers:{'X-API-KEY':this.key,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});}catch{throw new ApiError('Gelato ist momentan nicht erreichbar.',503,'gelato_unavailable');}
  const data=await r.json().catch(()=>({}));if(!r.ok)throw new ApiError('Gelato hat die Anfrage abgelehnt.',502,'gelato_error',{upstreamStatus:r.status,code:data.code,requestId:data.requestId});return data;
 }
 catalogs(){return this.request('/v3/catalogs',{product:true});}
 search(catalog,filters={}){return this.request('/v3/catalogs/'+encodeURIComponent(catalog)+'/products:search',{product:true,body:{attributeFilters:filters,limit:100,offset:0}});}
 product(uid){return this.request('/v3/products/'+encodeURIComponent(uid)+'?withContentAreas=true',{product:true});}
 quote(body){return this.request('/v4/orders:quote',{body});}
}
