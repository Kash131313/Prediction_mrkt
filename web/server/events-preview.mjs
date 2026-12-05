// Local read-only guest preview. No archive, wallet, credentials or write endpoints.
import {createRequire} from 'node:module';
import {fetchEventsMarker} from '../src/core/events-network.js';
import {CONFIG} from '../src/config.js';
import {createMarketEventsModel} from './market-events-model.mjs';
const require=createRequire(new URL('../../media-server/server.js',import.meta.url)),express=require('express');
const {installMarketEventsApi}=require('./market-events-api');
const app=express(),model=createMarketEventsModel({readMarker:()=>fetchEventsMarker(CONFIG.market)});
installMarketEventsApi({app,getModel:async()=>model,authorize:()=>{throw Object.assign(Error('PREVIEW_GUEST_ONLY'),{status:401});}});
const server=app.listen(5181,'127.0.0.1',()=>console.log('Read-only Events preview http://127.0.0.1:5181'));
const stop=()=>{model.close();server.close();};process.on('SIGINT',stop);process.on('SIGTERM',stop);
