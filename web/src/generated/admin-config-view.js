import { validateAdminConfigUnits } from './admin-settings.js';
export const CONFIG_DEPENDENCIES=Object.freeze({5:[6],23:[24],24:[25],25:[24,68],68:[25],28:[29],29:[28],65:[66],66:[65,67],67:[66,6,69],69:[67,6]});
const configHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/i.test(s);
const configUnits=s=>typeof s==='string'&&/^(0|[1-9][0-9]*)$/.test(s)&&s.length<=78&&BigInt(s)<(1n<<256n);


export function validateConfigQuote(quote,key,value,definitions) {
  const items=new Map(definitions.map(i=>[i.key,i]));
  if(!quote||quote.key!==key||quote.new_value!==value||!configUnits(quote.old_value)||!configHash(quote.owner_pubkey)||!Array.isArray(quote.dependencies))throw Error('ADMIN_CONFIG_READ');
  validateAdminConfigUnits(items.get(key),value);
  // Должно совпадать с dependencies() в chain-core/src/generated/admin-config.rs (тест следит за этим).
  const keys=CONFIG_DEPENDENCIES[key]||([10,1010,2010].includes(key)?[key+1]:[11,1011,2011].includes(key)?[key-1]:[]);
  if(quote.dependencies.length!==keys.length||quote.dependencies.some((d,i)=>d?.key!==keys[i]||!configUnits(d.value)))throw Error('ADMIN_CONFIG_READ');
  return Object.freeze({...quote,dependencies:Object.freeze(quote.dependencies.map(d=>Object.freeze({...d})))});
}


