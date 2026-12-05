//! Reuse a completed read only for the exact freshly fetched account and wallet.
//! No disk, TTL fallback, quotes or results of transactions are cached here.
use super::{Account, Serializable};
use std::sync::{Arc, Mutex};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct SnapshotKey {
    account: [u8; 32],
    wallet: String,
}
impl SnapshotKey {
    pub(super) fn new(account: &Account, wallet: &str) -> Result<Self, String> {
        let root = account.serialize().map_err(|_| "Cannot fingerprint market snapshot")?;
        let hash = *root.repr_hash().as_slice();
        Ok(Self { account: hash, wallet: wallet.into() })
    }
    pub(super) fn matches_wallet(&self, wallet: &str) -> bool { self.wallet == wallet }
    #[cfg(test)]
    pub(super) fn artificial(snapshot: u8, wallet: &str) -> Self {
        Self { account: [snapshot; 32], wallet: wallet.into() }
    }
}

// A single retained snapshot per index type; old wallets/snapshots are replaced.
// Slow getter calls run outside the mutex. Concurrent misses can prepare twice,
// but a late completion can never serve data to a different snapshot key.
pub(super) struct SnapshotCache<T> {
    entry: Mutex<Option<(SnapshotKey, Arc<T>)>>,
}
impl<T> SnapshotCache<T> {
    pub(super) const fn new() -> Self { Self { entry: Mutex::new(None) } }
    pub(super) fn read(&self, key: SnapshotKey, prepare: impl FnOnce() -> Result<T, String>) -> Result<Arc<T>, String> {
        {
            let entry = self.entry.lock().map_err(|_| "Market index preparation interrupted")?;
            if let Some((saved, value)) = &*entry {
                if saved == &key { return Ok(Arc::clone(value)); }
            }
        }
        let value = Arc::new(prepare()?);
        *self.entry.lock().map_err(|_| "Market index preparation interrupted")? = Some((key, Arc::clone(&value)));
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matching_keys_share_data_and_replace_previous_wallets_and_snapshots() {
        let cache = SnapshotCache::new();
        let first = cache.read(SnapshotKey::artificial(1,"A"),||Ok(vec![1])).unwrap();
        let same = cache.read(SnapshotKey::artificial(1,"A"),||panic!("Already prepared")).unwrap();
        assert!(Arc::ptr_eq(&first,&same));
        let other = cache.read(SnapshotKey::artificial(1,"B"),||Ok(vec![2])).unwrap();
        assert_eq!(*other,vec![2]);
        let fresh = cache.read(SnapshotKey::artificial(2,"A"),||Ok(vec![3])).unwrap();
        assert_eq!(*fresh,vec![3]);
        let mut own_copy = Arc::clone(&fresh);
        Arc::make_mut(&mut own_copy).push(4);
        assert_eq!(*cache.read(SnapshotKey::artificial(2,"A"),||panic!()).unwrap(),vec![3]);
        assert_eq!(*cache.read(SnapshotKey::artificial(1,"A"),||Ok(vec![5])).unwrap(),vec![5]);
        assert_eq!(*first,vec![1]);
    }
    #[test]
    fn failed_preparation_never_returns_an_older_key_or_caches_a_partial_read() {
        let cache = SnapshotCache::new();
        cache.read(SnapshotKey::artificial(1,"A"),||Ok(vec![1])).unwrap();
        for _ in 0..2 {
            assert_eq!(cache.read(SnapshotKey::artificial(2,"A"),||Err("Broken index".into())).unwrap_err(),"Broken index");
        }
        assert_eq!(*cache.read(SnapshotKey::artificial(2,"A"),||Ok(vec![2])).unwrap(),vec![2]);
    }
    #[test]
    fn snapshot_key_covers_account_address_balance_code_data_and_wallet() {
        use tvm_block::{CurrencyCollection, StateInit};
        use tvm_types::BuilderData;
        let cell = |tag| BuilderData::with_raw(vec![tag],8).unwrap().into_cell().unwrap();
        let address = format!("0:{}","1".repeat(64)).parse().unwrap();
        let mut init = StateInit::default();init.set_code(cell(1));init.set_data(cell(2));
        let mut account = Account::active_by_init_code_hash(address,CurrencyCollection::with_grams(1),0,init,false).unwrap();
        let initial = SnapshotKey::new(&account,"A").unwrap();
        assert_eq!(initial,SnapshotKey::new(&account.clone(),"A").unwrap());
        assert_ne!(initial,SnapshotKey::new(&account,"B").unwrap());
        account.set_balance(CurrencyCollection::with_grams(2));
        let balance = SnapshotKey::new(&account,"A").unwrap();assert_ne!(initial,balance);
        assert!(account.set_code(cell(3)));let code = SnapshotKey::new(&account,"A").unwrap();assert_ne!(balance,code);
        assert!(account.set_data(cell(4)));let data = SnapshotKey::new(&account,"A").unwrap();assert_ne!(code,data);
        let other = Account::with_address(format!("0:{}","2".repeat(64)).parse().unwrap());
        assert_ne!(SnapshotKey::new(&Account::with_address(format!("0:{}","1".repeat(64)).parse().unwrap()),"A").unwrap(),SnapshotKey::new(&other,"A").unwrap());
    }
    #[test]
    fn overlapping_reads_do_not_hold_the_mutex_during_preparation_or_mix_keys() {
        use std::sync::mpsc;
        let cache = Arc::new(SnapshotCache::new());
        let worker = Arc::clone(&cache);let (started,wait_started)=mpsc::channel();let (finish,wait_finish)=mpsc::channel();
        let thread = std::thread::spawn(move||worker.read(SnapshotKey::artificial(1,"A"),||{
            started.send(()).unwrap();wait_finish.recv().unwrap();Ok(vec![1])
        }).unwrap());
        wait_started.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
        let (sent,received)=mpsc::channel();let concurrent=Arc::clone(&cache);
        let second=std::thread::spawn(move||sent.send(concurrent.read(SnapshotKey::artificial(2,"B"),||Ok(vec![2])).unwrap()).unwrap());
        let result=received.recv_timeout(std::time::Duration::from_secs(5));
        finish.send(()).unwrap();assert_eq!(*thread.join().unwrap(),vec![1]);second.join().unwrap();
        assert_eq!(*result.expect("Preparation must release the mutex"),vec![2]);
        assert_eq!(*cache.read(SnapshotKey::artificial(2,"B"),||Ok(vec![3])).unwrap(),vec![3]);
    }
}
