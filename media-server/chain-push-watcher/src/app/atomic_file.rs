//! Replace a private local file only after the complete new contents are flushed.
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

#[derive(Debug)]
struct Published(io::Error);
impl std::fmt::Display for Published { fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { write!(f, "STORAGE_COMMIT_UNCERTAIN: {}", self.0) } }
impl std::error::Error for Published {}
pub(crate) fn published(error: &io::Error) -> bool { error.get_ref().is_some_and(|e| e.is::<Published>()) }
pub(crate) fn error_code(error: &io::Error) -> String {
    if published(error) { "STORAGE_COMMIT_UNCERTAIN".into() }
    else if matches!(error.raw_os_error(), Some(28 | 122)) { "STORAGE_NO_SPACE".into() }
    else if error.to_string() == "APP_LOCKED" { "APP_LOCKED".into() }
    else { "STORAGE_WRITE".into() }
}
pub(crate) fn sync_parent(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    File::open(path.parent().ok_or_else(|| io::Error::other("missing parent"))?)?.sync_all()?;
    Ok(())
}
pub(crate) fn read_private(path: &Path, limit: u64) -> io::Result<Option<Vec<u8>>> {
    use std::io::Read;
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
        Ok(m) if !m.is_file() || m.file_type().is_symlink() || m.len() > limit => return Err(io::Error::other("invalid private file")),
        _ => {},
    }
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit { return Err(io::Error::other("private file too large")); }
    Ok(Some(bytes))
}
#[cfg(test)]
thread_local! { static FAILURE: std::cell::Cell<Option<&'static str>> = const { std::cell::Cell::new(None) }; }
fn fault(stage: &'static str) -> io::Result<()> {
    #[cfg(test)]
    if FAILURE.with(|f| if f.get() == Some(stage) { f.set(None); true } else { false }) { return Err(io::Error::from_raw_os_error(28)); }
    let _ = stage;
    Ok(())
}
#[cfg(test)]
pub(crate) fn fail_once(stage: &'static str) { FAILURE.with(|f| f.set(Some(stage))); }

pub(crate) fn write_private(path: &Path, contents: &[u8]) -> io::Result<()> {
    write_private_mode(path,contents,true)
}

// Publish a fully flushed new file without replacing any existing destination.
pub(crate) fn create_private(path:&Path,contents:&[u8])->io::Result<()> {
    write_private_mode(path,contents,false)
}

pub(crate) fn publish_new(temp: &Path, path: &Path) -> io::Result<()> {
    fs::hard_link(temp, path)?;
    let _ = fs::remove_file(temp);
    Ok(())
}

fn write_private_mode(path:&Path,contents:&[u8],replace:bool)->io::Result<()> {
    let parent = path.parent().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing parent directory"))?;
    let name = path.file_name().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "missing file name"))?;
    let mut temp_name = name.to_os_string();
    temp_name.push(format!(".{}.{}.tmp", std::process::id(), NEXT_TEMP.fetch_add(1, Ordering::Relaxed)));
    let temp = parent.join(temp_name);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // create_new refuses to follow a pre-existing temporary file or symlink.
    let mut file = options.open(&temp)?;
    let mut published = false;
    let result = (|| {
        fault("write")?;
        file.write_all(contents)?;
        fault("sync")?;
        file.sync_all()?;
        drop(file);
        crate::operation_scope::commit(|| {
        fault("publish")?;
        if replace {fs::rename(&temp,path)?;} else {
            publish_new(&temp,path)?; // atomic, refuses existing files and symlinks
        }
        published = true;
        fault("directory_sync")?;
        sync_parent(path)?;
        Ok(())
        })
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|e| if published { io::Error::other(Published(e)) } else { e })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn space_failures_before_publication_preserve_the_original() {
        let dir = TestDir::new(); let path = dir.0.join("state.json");
        write_private(&path, b"original").unwrap();
        for stage in ["write", "sync", "publish"] {
            fail_once(stage);
            let error = write_private(&path, b"replacement").unwrap_err();
            assert_eq!(error_code(&error), "STORAGE_NO_SPACE");
            assert!(!published(&error)); assert_eq!(fs::read(&path).unwrap(), b"original");
            assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
        }
    }
    #[test]
    fn directory_failure_reports_the_full_published_snapshot_without_claiming_durability() {
        let dir = TestDir::new(); let path = dir.0.join("state.json");
        write_private(&path, b"original").unwrap(); fail_once("directory_sync");
        let error = write_private(&path, b"complete replacement").unwrap_err();
        assert!(published(&error)); assert_eq!(error_code(&error), "STORAGE_COMMIT_UNCERTAIN");
        assert_eq!(fs::read(&path).unwrap(), b"complete replacement"); sync_parent(&path).unwrap();
    }
    #[test]
    fn bounded_reads_reject_large_files_directories_and_symlinks() {
        let dir = TestDir::new(); let path = dir.0.join("private");
        assert!(read_private(&path, 2).unwrap().is_none()); fs::write(&path, b"123").unwrap();
        assert!(read_private(&path, 2).is_err()); assert!(read_private(&dir.0, 128).is_err());
        #[cfg(unix)] {
            let link = dir.0.join("link"); std::os::unix::fs::symlink(&path, &link).unwrap();
            assert!(read_private(&link, 128).is_err()); assert_eq!(fs::read(&path).unwrap(), b"123");
        }
    }

    pub(crate) struct TestDir(pub std::path::PathBuf);
    impl TestDir {
        pub(crate) fn new() -> Self {
            let path = std::env::temp_dir().join(format!("astra-storage-test-{}-{}",
                std::process::id(), NEXT_TEMP.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn replaces_complete_file_with_private_permissions() {
        let dir = TestDir::new();
        let path = dir.0.join("state.json");
        write_private(&path, b"old complete data").unwrap();
        write_private(&path, b"new").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(path).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn failed_replace_preserves_destination_and_cleans_temp() {
        let dir = TestDir::new();
        let path = dir.0.join("state.json");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("keep"), "existing").unwrap();
        assert!(write_private(&path, b"new").is_err());
        assert_eq!(fs::read_to_string(path.join("keep")).unwrap(), "existing");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn concurrent_new_file_publication_has_one_winner_and_preserves_existing_bytes() {
        let dir=TestDir::new();let path=dir.0.join("new.json");
        let successes=std::thread::scope(|scope|{(0..8).map(|i|{let p=&path;scope.spawn(move||create_private(p,format!("candidate-{i}").as_bytes()).is_ok())}).collect::<Vec<_>>().into_iter().map(|h|h.join().unwrap()).filter(|ok|*ok).count()});
        assert_eq!(successes,1);let before=fs::read(&path).unwrap();assert!(create_private(&path,b"replacement").is_err());assert_eq!(fs::read(&path).unwrap(),before);assert_eq!(fs::read_dir(&dir.0).unwrap().count(),1);
        #[cfg(unix)]{use std::os::unix::fs::PermissionsExt;assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777,0o600);}
    }

    #[cfg(unix)]
    #[test]
    fn new_publication_never_follows_or_replaces_an_existing_symlink() {
        let dir=TestDir::new();let original=dir.0.join("original");let path=dir.0.join("wallet.json");
        fs::write(&original,b"preserve").unwrap();
        std::os::unix::fs::symlink(&original,&path).unwrap();
        assert!(create_private(&path,b"replacement").is_err());
        assert!(fs::symlink_metadata(&path).unwrap().file_type().is_symlink());
        assert_eq!(fs::read(&original).unwrap(),b"preserve");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(),2);
    }
}
