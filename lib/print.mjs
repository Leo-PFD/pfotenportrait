import sharp from 'sharp';
import {ApiError} from './prodigi.mjs';
export function printCheck({width,height},variant,productId,{sizing='fitPrintArea'}={}) {
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>120000000)throw new ApiError('Ungültige Bildabmessungen.');
  if(sizing!=='fitPrintArea')throw new ApiError('Nur die vollständige Darstellung ohne Beschnitt wird unterstützt.',400,'unsupported_sizing');
  const a=variant.printArea;
  // Canvas artwork belongs on its visible front; the remaining print area is white wrap.
  const mmW=productId==='canvas'?variant.widthMm:a.widthMm;
  const mmH=productId==='canvas'?variant.heightMm:a.heightMm;
  const dpi=Math.max(width/(mmW/25.4),height/(mmH/25.4));
  const imageRatio=width/height,targetRatio=mmW/mmH;
  const borderPercent=Math.round((1-Math.min(imageRatio/targetRatio,targetRatio/imageRatio))*100);
  const minimumDpi=Math.min(150,a.recommendedDpi);
  return {source:{width,height},effectiveDpi:Math.floor(dpi),recommendedDpi:a.recommendedDpi,minimumDpi,
    recommendedPixels:{width:Math.ceil(mmW/25.4*a.recommendedDpi),height:Math.ceil(mmH/25.4*a.recommendedDpi)},
    printFilePixels:{width:variant.widthPx,height:variant.heightPx},quality:dpi<minimumDpi?'insufficient':dpi<a.recommendedDpi?'acceptable':'excellent',
    readyForPrint:dpi>=minimumDpi,bordersPossible:borderPercent>2,borderPercent,sizing:'fitPrintArea',
    message:dpi<minimumDpi?'Für diese Druckgröße ist das Bild zu klein. Bitte verwende eine höher aufgelöste Datei.':dpi<a.recommendedDpi?'Druck möglich; für die beste Qualität empfehlen wir eine höhere Auflösung.':'Die Auflösung ist für diese Druckgröße sehr gut.'};
}
export async function inspectImage(buffer){
  let meta;try{meta=await sharp(buffer,{limitInputPixels:120000000,animated:false}).metadata();}catch{throw new ApiError('Die Bilddatei konnte nicht geöffnet werden.');}
  if(!['jpeg','png','webp'].includes(meta.format)||!meta.width||!meta.height||meta.pages>1)throw new ApiError('Erlaubt sind einzelne JPG-, PNG- und WebP-Bilder.');
  const rotated=meta.orientation>=5&&meta.orientation<=8;
  return {width:rotated?meta.height:meta.width,height:rotated?meta.width:meta.height,format:meta.format};
}
export async function preparePrint(buffer,variant,productId){
  const meta=await inspectImage(buffer),check=printCheck(meta,variant,productId);
  if(!check.readyForPrint)throw new ApiError(check.message,422,'image_too_small',check);
  let image=sharp(buffer,{limitInputPixels:120000000}).rotate().toColourspace('srgb').flatten({background:'#ffffff'});
  let output;
  if(productId==='canvas'){
    const w=Math.min(variant.widthPx,Math.round(variant.widthMm/25.4*variant.printArea.recommendedDpi));
    const h=Math.min(variant.heightPx,Math.round(variant.heightMm/25.4*variant.printArea.recommendedDpi));
    const face=await image.resize(w,h,{fit:'contain',background:'#ffffff'}).png().toBuffer();
    output=await sharp({create:{width:variant.widthPx,height:variant.heightPx,channels:3,background:'#ffffff'}}).composite([{input:face,gravity:'centre'}]).jpeg({quality:95,chromaSubsampling:'4:4:4'}).toBuffer();
  }else output=await image.resize(variant.widthPx,variant.heightPx,{fit:'contain',background:'#ffffff'}).jpeg({quality:95,chromaSubsampling:'4:4:4'}).toBuffer();
  return {buffer:output,check};
}
