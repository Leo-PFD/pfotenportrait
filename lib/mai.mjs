import sharp from 'sharp';
import { ApiError } from './prodigi.mjs';

const prompt = 'Create a photorealistic vertical 2:3 bathroom portrait of the exact dog in the reference. Preserve its facial proportions, ears, eyes, unique coat markings and fur color. Center the head and chest with generous margins. Place one white toilet paper roll balanced on its head and a mint toothbrush held sideways in its mouth. Warm daylight, softly blurred cream bathroom tiles, playful expression, detailed fur. Full bleed artwork only, no frame, lettering or watermark.';
const types = {jpeg:'image/jpeg', png:'image/png', webp:'image/webp'};

export function createMai(env, db, request = fetch) {
  const endpoint = (env.MAI_ENDPOINT || '').replace(/\/$/, '');
  const limit = Number(env.MAI_DAILY_LIMIT || 20);
  const enabled = Boolean(env.MAI_ENABLED === 'true' && env.MAI_API_KEY?.trim() &&
    env.MAI_DEPLOYMENT?.trim() && /^https:\/\/[a-z0-9-]+\.services\.ai\.azure\.com$/i.test(endpoint) &&
    Number.isSafeInteger(limit) && limit > 0);
  let busy = false;
  const reserve = enabled && (() => {
    db.exec('CREATE TABLE IF NOT EXISTS mai_usage(day TEXT PRIMARY KEY, attempts INTEGER NOT NULL)');
    return db.prepare(`INSERT INTO mai_usage VALUES(date('now'),1)
      ON CONFLICT(day) DO UPDATE SET attempts=attempts+1 WHERE attempts < ?`);
  })();

  async function edit(type, read, signal) {
    if (!enabled) throw new ApiError('KI-Vorschau ist deaktiviert.',503,'mai_disabled');
    if (!Object.values(types).includes(type)) throw new ApiError('Bitte JPG, PNG oder WebP verwenden.',415);
    if (busy) throw new ApiError('Die Vorschau ist gerade ausgelastet. Bitte kurz warten.',429,'mai_busy');
    busy = true;
    try {
      const raw = await read();
      let photo;
      try {
        const image = sharp(raw,{limitInputPixels:50000000});
        const meta = await image.metadata();
        if (types[meta.format] !== type || meta.pages > 1) throw Error();
        photo = await image.rotate().resize(1536,1536,{fit:'inside',withoutEnlargement:true})
          .flatten({background:'white'}).jpeg({quality:94}).toBuffer();
      } catch {
        throw new ApiError('Bitte ein gültiges Einzelbild mit maximal 50 Megapixeln auswählen.',422);
      }
      const form = new FormData();
      form.set('model',env.MAI_DEPLOYMENT);
      form.set('prompt',prompt);
      form.set('image',new Blob([photo],{type:'image/jpeg'}),'dog.jpg');
      signal.throwIfAborted();
      if (!reserve.run(limit).changes) throw new ApiError('Das Tageslimit für KI-Vorschauen ist erreicht.',429,'mai_limit');
      try {
        const response = await request(endpoint+'/mai/v1/images/edits',{
          method:'POST', headers:{'api-key':env.MAI_API_KEY}, body:form, redirect:'error',
          signal:AbortSignal.any([signal,AbortSignal.timeout(90000)])
        });
        if (!response.ok) throw Error();
        const encoded = (await response.json()).data?.[0]?.b64_json;
        if (typeof encoded !== 'string' || encoded.length > 24000000) throw Error();
        const png = Buffer.from(encoded,'base64');
        const output = sharp(png,{limitInputPixels:16000000});
        const metadata = await output.metadata();
        if (metadata.format !== 'png' || metadata.pages > 1 || !metadata.width || !metadata.height) throw Error();
        // Validate decoding, but keep the provider's original PNG bytes for preview and print.
        await output.stats();
        return png;
      } catch {
        throw new ApiError('Die KI-Vorschau konnte nicht erstellt werden. Bitte später erneut versuchen.',502,'mai_failed');
      }
    } finally { busy = false; }
  }
  return {enabled,edit};
}
