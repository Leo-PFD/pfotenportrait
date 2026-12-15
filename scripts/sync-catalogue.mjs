import {readFile,writeFile} from 'node:fs/promises';
import {ProdigiClient} from '../lib/prodigi.mjs';
const config=JSON.parse(await readFile(new URL('../catalogue.config.json',import.meta.url)));
const client=new ProdigiClient();
const products=[];
for(const p of config.products){const variants=[];for(const sku of p.skus){const v=await client.variant(sku);if(!v?.dimensions||!v.printAreas?.length)throw Error('Fehlende Maße: '+sku);variants.push(v);}products.push({...p,variants});}
const snapshot={syncedAt:new Date().toISOString(),products};
await writeFile(new URL('../catalogue.snapshot.json',import.meta.url),JSON.stringify(snapshot,null,2));
for(const p of products)console.log(p.label,p.variants.map(v=>v.sku+' '+v.sizeLabel?.metric).join(', '));
