import jsQR from 'jsqr';import {recipient} from './transfer-model.js';
export function decodeQrPixels(data,width,height){if(!(data instanceof Uint8ClampedArray)||!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0||width*height>4194304||data.length!==width*height*4)throw Error('QR_IMAGE');return jsQR(data,width,height,{inversionAttempts:'attemptBoth'})?.data||null;}
export function qrRecipient(value){if(typeof value!=='string'||value.length>256)throw Error('QR_RECIPIENT');recipient(value.trim());return value.trim();}
