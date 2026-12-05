import { newPhrase, normalizePhrase, publicKey, validateName, sealWallet } from './wallet-crypto.js';
import { random } from './bytes.js';

// A draft lives only in this object. Cancellation revokes late network/crypto
// results. It cannot overwrite an existing encrypted wallet.
export class WalletOnboarding {
  #vault; #reader; #revision = 0; #draft = null; #controller; #saving = false;
  constructor(vault, reader) { this.#vault = vault; this.#reader = reader; }
  cancel() {
    this.#revision++; this.#controller?.abort(); this.#controller = null;
    if (this.#draft) this.#draft.phrase = '';
    this.#draft = null;
  }
  async prepare(kind, name, phrase) {
    if (this.#saving) throw new Error('WALLET_BUSY');
    this.cancel();
    const revision = this.#revision;
    this.#controller = new AbortController();
    const signal = this.#controller.signal;
    validateName(name);
    if (!['new', 'existing'].includes(kind)) throw new Error('WALLET_SETUP_INVALID');
    if (await this.#vault.read()) throw new Error('WALLET_ALREADY_SAVED');
    const seed = kind === 'new' ? newPhrase() : normalizePhrase(phrase);
    const key = await publicKey(seed);
    let binding;
    try { binding = await this.#reader[kind === 'new' ? 'create' : 'restore'](key, name, signal); }
    catch (error) {
      if (kind !== 'existing' || error.message !== 'WALLET_RESTORE_NOT_FOUND') throw error;
      const pending = await this.#vault.readRegistration({ publicKey: key, name });
      if (!pending) throw error;
      binding = await this.#reader.resumeRegistration(key, name, pending, signal);
    }
    if (revision !== this.#revision) throw new Error('SESSION_CHANGED');
    const indices = new Set();
    while (indices.size < 3) {
      const byte = random(1)[0];
      if (byte < 252) indices.add(byte % 12);
    }
    this.#draft = { phrase: seed, name, publicKey: key, binding, indices: [...indices].sort((a, b) => a - b), confirmed: kind === 'existing' };
    return { name, publicKey: key, binding: { ...binding }, ...(kind === 'new' ? { phrase: seed } : {}) };
  }
  challenge() {
    if (!this.#draft || this.#draft.binding.kind !== 'new') throw new Error('WALLET_SETUP_INVALID');
    return [...this.#draft.indices];
  }
  confirmBackup(words) {
    const draft = this.#draft;
    if (!draft || draft.binding.kind !== 'new' || !Array.isArray(words) || words.length !== 3
        || !draft.indices.every((position, i) => words[i]?.trim() === draft.phrase.split(' ')[position])) throw new Error('BACKUP_CHECK_FAILED');
    draft.confirmed = true;
  }
  async save(password) {
    if (this.#saving) throw new Error('WALLET_BUSY');
    const draft = this.#draft, revision = this.#revision;
    if (!draft || !draft.confirmed) throw new Error('BACKUP_REQUIRED');
    this.#saving = true;
    try {
      const record = await sealWallet(draft, password);
      if (revision !== this.#revision) throw new Error('SESSION_CHANGED');
      await this.#vault.create(record, { signal: this.#controller?.signal });
      // Once committed, the encrypted wallet remains saved even if the user
      // closes this screen. No rollback may delete a newer wallet from a tab.
      if (revision !== this.#revision) throw new Error('SESSION_CHANGED');
      this.cancel();
      return { name: record.name, publicKey: record.publicKey };
    } finally { this.#saving = false; password = ''; }
  }
}
