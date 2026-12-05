import { invoke } from "./tauri-mock.js";
import { DAPP_ID, isAccountId, isAddress, isLegacyAddress, isSdk3Address, shortAddress, toSdk3Address } from "./address.js";

function isValidName(value = "") {
  return /^[a-zA-Z0-9_-]{3,20}$/.test(String(value || "").trim());
}

async function safeGetWalletName(address) {
  try {
    return await invoke("get_wallet_name", { pnAddress: address });
  } catch {
    return "";
  }
}

function normalizeResolvedAddress(value = "", allowNetworkWallets = false) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (isSdk3Address(raw) ? (!allowNetworkWallets && raw.split('::')[0].toLowerCase() !== DAPP_ID) : !isLegacyAddress(raw) && !isAccountId(raw)) {
    throw new Error("Получатель не найден. Проверьте адрес или wallet name.");
  }
  const address = (allowNetworkWallets && isSdk3Address(raw)?raw:toSdk3Address(raw)).toLowerCase();
  if (!isSdk3Address(address) || address.split('::')[0] === '0'.repeat(64) || address.split('::')[1] === '0'.repeat(64)) throw new Error("Получатель не найден. Проверьте адрес или wallet name.");
  return allowNetworkWallets && !isSdk3Address(raw)?'0:'+address.split('::')[1]:address;
}



export async function resolveRecipient(raw = "", {lookupName = true, allowNetworkWallets = false} = {}) {
  const input = String(raw || "").trim();
  if (!input) throw new Error("Введите адрес или wallet name");

  let address = "";
  let kind = "";
  let walletName = "";

  if (isAddress(input)) {
    address = normalizeResolvedAddress(input,allowNetworkWallets);
    kind = "address";
    walletName = lookupName ? await safeGetWalletName(address) : '';
  } else {
    if (!isValidName(input)) throw new Error("Введите адрес или wallet name (3-20 символов: буквы, цифры, _ или -)");
    try {
      address = normalizeResolvedAddress(await invoke("resolve_wallet_name", { walletName: input }),allowNetworkWallets);
    } catch (error) {
      const code=String(error?.message||error);
      if(code==='RECIPIENT_NOT_FOUND'||code==='WALLET_NAME_NOT_FOUND'||code==='WALLET_NAME_NOT_REGISTERED'||code.includes('Wallet name не найден')||code.includes('Имя кошелька не найдено'))throw Error('RECIPIENT_NOT_FOUND');
      throw Error('RECIPIENT_UNAVAILABLE');
    }
    kind = "wallet_name";
    walletName = input;
  }

  return {
    input,
    kind,
    address: allowNetworkWallets?address:toSdk3Address(address),
    walletName: walletName || "",
    label: walletName || shortAddress(address, 12, 8),
  };
}


