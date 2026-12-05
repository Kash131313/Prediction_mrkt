import {walletSendReview} from '../src/review/wallet-send.js';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('LOCAL_REVIEW_ONLY');
document.querySelector('#app').append(walletSendReview());
