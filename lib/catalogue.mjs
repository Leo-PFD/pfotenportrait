import {readFile} from 'node:fs/promises';
import {ApiError} from './prodigi.mjs';
import {retailPrice} from './pricing.mjs';
export const config = JSON.parse(await readFile(new URL('../catalogue.config.json',import.meta.url)));
export function attributesFor(product, variant) {
  const attributes = {...variant.attributes,...product.attributes};
  for(const [name,value] of Object.entries(attributes)) {
    const options=variant.attributeOptions?.[name];
    if(options?.length&&!options.includes(value))throw new ApiError('Diese Produktausführung ist nicht verfügbar.',409,'invalid_attributes',{name});
  }
  if(variant.combinations?.length && !variant.combinations.some(c=>Object.entries(c.attributes||c).every(([k,v])=>attributes[k]===v)))throw new ApiError('Diese Kombination ist nicht verfügbar.',409,'invalid_attributes');
  return attributes;
}
export function normalizeVariant(product,v) {
  const area=v.printAreas?.find(a=>a.name==='default');
  if(!v.dimensions?.width?.mm||!v.dimensions?.height?.mm||!area?.widthMm||!area?.heightMm||!area.recommendedDpi)throw new ApiError('Die Druckmaße fehlen beim Lieferanten.',503,'missing_print_dimensions');
  const attributes=attributesFor(product,v);
  return {id:v.sku,productId:product.id,name:v.name,label:v.sizeLabel?.metric||'',widthMm:v.dimensions.width.mm,heightMm:v.dimensions.height.mm,printArea:area,
    widthPx:Math.ceil(area.widthMm/25.4*area.recommendedDpi),heightPx:Math.ceil(area.heightMm/25.4*area.recommendedDpi),attributes,
    productionTime:v.productionTime||null,shipsTo:v.shipsTo||[],physicalLabel:formatDimension(v.dimensions.width.mm)+' × '+formatDimension(v.dimensions.height.mm)+' cm'};
}
function formatDimension(mm){return new Intl.NumberFormat('de-AT',{maximumFractionDigits:2}).format(mm/10);}
export class Catalogue {
  constructor(client){this.client=client;this.cached=null;this.pending=null;}
  async load({force=false}={}) {
    if(!force&&this.cached&&Date.now()-this.cached.timestamp<15*60*1000)return this.cached;
    if(this.pending)return this.pending;
    this.pending=(async()=>{
      const products=[];
      for(const p of config.products){const values=await Promise.all(p.skus.map(s=>this.client.variant(s)));products.push({...p,description:process.env.GELATO_API_KEY&&p.id==='framed'?'Premium-Mattposter, schwarzer Holzrahmen mit Acrylglas, ohne Passepartout':p.description,variants:values.map(v=>normalizeVariant(p,v))});}
      this.cached={syncedAt:new Date().toISOString(),timestamp:Date.now(),products};return this.cached;
    })();
    try{return await this.pending;}finally{this.pending=null;}
  }
  async selection(sku){const c=await this.load();for(const p of c.products){const v=p.variants.find(v=>v.id===sku);if(v)return {product:p,variant:v};}throw new ApiError('Unbekannte Produktgröße.',400,'unknown_variant');}
  async publicCatalogue(){const c=await this.load();return {syncedAt:c.syncedAt,products:c.products.map(({id,label,description,variants})=>({id,label,description,variants:variants.map(v=>({...v,retailPrice:retailPrice(v.id)}))}))};}
}
