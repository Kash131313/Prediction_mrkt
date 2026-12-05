export const CONFIG = Object.freeze({
  origin: 'https://app.4all.website',
  api: 'https://4all.website:8443',
  graphql: ['https://mainnet.ackinacki.org/graphql'],
  market: '0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8',
  dapp: '815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8',
  // Счета в собственном DApp ID (не в DApp маркета): кошелёк платформы Multisig.
  foreignDapps: Object.freeze({'0:f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782': 'f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782'}),
});
export const dappFor = address => CONFIG.foreignDapps[address] || CONFIG.dapp;
