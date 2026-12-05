import {walletPasswordReview} from '../src/review/wallet-password.js';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('LOCAL_REVIEW_ONLY');
document.querySelector('#app').append(walletPasswordReview());
