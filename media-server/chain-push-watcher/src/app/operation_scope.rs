//! Revocable authority carried by commands and their private background work.
//! Absent context is reserved for server binaries and offline tests.
use std::{
    cell::RefCell,
    future::Future,
    sync::{Arc, Mutex},
};
use tokio::sync::watch;

#[derive(serde::Serialize)]
#[serde(transparent)]
pub struct SecretString(pub String);
impl Drop for SecretString {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.0.zeroize();
    }
}
#[derive(serde::Serialize)]
#[serde(transparent)]
pub struct SecretMap(pub std::collections::HashMap<String, String>);
impl Drop for SecretMap {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.0.values_mut().for_each(|v| v.zeroize());
    }
}

tokio::task_local! { static ASYNC_SCOPE: Lease; }
thread_local! { static SYNC_SCOPE: RefCell<Option<Lease>> = const { RefCell::new(None) }; }

#[derive(Clone)]
pub struct Lease {
    pub id: u64,
    revoked: Arc<Mutex<bool>>,
    signal: watch::Sender<bool>,
}
impl Lease {
    pub fn new() -> Self {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let (signal, _) = watch::channel(false);
        Self {
            id: NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            revoked: Arc::new(Mutex::new(false)),
            signal,
        }
    }
    pub fn revoke(&self) {
        if let Ok(mut revoked) = self.revoked.lock() {
            *revoked = true;
            self.signal.send_replace(true);
        }
    }
    pub fn check(&self) -> Result<(), String> {
        if *self.revoked.lock().map_err(|_| "APP_LOCKED")? {
            Err("APP_LOCKED".into())
        } else {
            Ok(())
        }
    }
    pub async fn run<T>(
        &self,
        future: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let mut signal = self.signal.subscribe();
        self.check()?;
        ASYNC_SCOPE
            .scope(self.clone(), async {
                let result = tokio::select! {
                    biased;
                    _ = signal.changed() => Err("APP_LOCKED".into()),
                    result = future => result,
                };
                self.check()?;
                result
            })
            .await
    }
    pub fn run_sync<T>(&self, f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
        self.check()?;
        struct Restore(Option<Lease>);
        impl Drop for Restore {
            fn drop(&mut self) {
                SYNC_SCOPE.with(|s| *s.borrow_mut() = self.0.take());
            }
        }
        let _restore = Restore(SYNC_SCOPE.with(|s| s.replace(Some(self.clone()))));
        let result = f();
        self.check()?;
        result
    }
}
fn current() -> Option<Lease> {
    ASYNC_SCOPE
        .try_with(Clone::clone)
        .ok()
        .or_else(|| SYNC_SCOPE.with(|s| s.borrow().clone()))
}
pub fn checkpoint() -> Result<(), String> {
    current().map_or(Ok(()), |s| s.check())
}
// Serialize the short final file publication with revocation. Expensive key
// derivation and network waits must never run inside this section.
pub fn commit<T>(f: impl FnOnce() -> std::io::Result<T>) -> std::io::Result<T> {
    let scope = current();
    let guard = scope
        .as_ref()
        .map(|s| s.revoked.lock())
        .transpose()
        .map_err(|_| std::io::Error::other("APP_LOCKED"))?;
    if guard.as_deref() == Some(&true) {
        return Err(std::io::Error::other("APP_LOCKED"));
    }
    f()
}
pub fn spawn(future: impl Future<Output = ()> + Send + 'static) -> tokio::task::JoinHandle<()> {
    let scope = current();
    tokio::spawn(async move {
        if let Some(scope) = scope {
            let _ = scope
                .run(async {
                    future.await;
                    Ok(())
                })
                .await;
        } else {
            future.await;
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    #[tokio::test]
    async fn lock_drops_pending_work_and_its_secrets() {
        struct Secret(Arc<AtomicBool>);
        impl Drop for Secret {
            fn drop(&mut self) {
                self.0.store(true, Ordering::SeqCst);
            }
        }
        let lease = Lease::new();
        let dropped = Arc::new(AtomicBool::new(false));
        let (started, ready) = tokio::sync::oneshot::channel();
        let l = lease.clone();
        let d = dropped.clone();
        let task = tokio::spawn(async move {
            l.run(async {
                let _secret = Secret(d);
                started.send(()).unwrap();
                std::future::pending::<Result<(), String>>().await
            })
            .await
        });
        ready.await.unwrap();
        lease.revoke();
        assert_eq!(task.await.unwrap().unwrap_err(), "APP_LOCKED");
        assert!(dropped.load(Ordering::SeqCst));
    }
    #[tokio::test]
    async fn children_are_revoked_and_new_scope_cannot_revive_old_work() {
        let lease = Lease::new();
        let child = lease
            .run(async { Ok(spawn(std::future::pending())) })
            .await
            .unwrap();
        lease.revoke();
        child.await.unwrap();
        assert!(Lease::new().run(async { Ok(()) }).await.is_ok());
        assert_eq!(
            lease
                .run(async {
                    panic!("revoked work executed");
                    #[allow(unreachable_code)]
                    Ok(())
                })
                .await
                .unwrap_err(),
            "APP_LOCKED"
        );
    }
    #[test]
    fn synchronous_key_derivation_cannot_publish_after_revocation() {
        let lease = Lease::new();
        assert_eq!(
            lease
                .run_sync(|| {
                    lease.revoke();
                    let error =
                        commit(|| -> std::io::Result<()> { panic!("published after lock") })
                            .unwrap_err();
                    assert_eq!(error.to_string(), "APP_LOCKED");
                    Ok(())
                })
                .unwrap_err(),
            "APP_LOCKED"
        );
        assert!(checkpoint().is_ok()); // context restored
    }
}
