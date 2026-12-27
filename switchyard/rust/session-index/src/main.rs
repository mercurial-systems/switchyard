// Read a single company directory. No network, no session writes, no project access.
use serde_json::value::RawValue;
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Read, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};
type Object<'a> = BTreeMap<String, &'a RawValue>;
fn id_ok(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit() && !c.is_ascii_uppercase()
            }
        })
}
fn header<'a>(bytes: &'a [u8], id: &str) -> Option<Object<'a>> {
    let mut obj: Object = serde_json::from_slice(bytes).ok()?;
    if serde_json::from_str::<String>(obj.get("id")?.get()).ok()? != id {
        return None;
    }
    let state = serde_json::from_str::<String>(obj.get("state")?.get()).ok()?;
    // JS repairs interrupted runs and rotates oversized or malformed histories.
    if !matches!(state.as_str(), "idle" | "error" | "stopped") {
        return None;
    }
    let events = obj.remove("events")?.get();
    if events.len() > 1024 * 1024
        || serde_json::from_str::<Vec<&RawValue>>(events).ok()?.len() > 512
    {
        return None;
    }
    if !obj.remove("history")?.get().starts_with('[') {
        return None;
    }
    if let Some(raw) = obj.remove("pageEnds") {
        let ends = serde_json::from_str::<Vec<u64>>(raw.get()).ok()?;
        let mut prev = 0;
        for end in ends {
            if end <= prev || end - prev > 128 || end > 9007199254740991 {
                return None;
            }
            prev = end
        }
    }
    for key in [
        "report",
        "swarm",
        "question",
        "activity",
        "previewOptOut",
        "checkpoint",
        "continuityScope",
    ] {
        obj.remove(key);
    }
    Some(obj)
}
fn read(path: &Path, buf: &mut Vec<u8>) -> io::Result<()> {
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let meta = f.metadata()?;
    if !meta.is_file() || meta.nlink() != 1 || meta.len() > 16 * 1024 * 1024 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    buf.clear();
    f.take(meta.len() + 1).read_to_end(buf)?;
    if buf.len() as u64 != meta.len() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(())
}
fn main() -> io::Result<()> {
    let mut bytes = vec![];
    let mut out = io::BufWriter::new(io::stdout().lock());
    for e in fs::read_dir(".")? {
        let e = e?;
        let p = e.path();
        let Some(id) = p
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_suffix(".json"))
            .filter(|s| id_ok(s))
        else {
            continue;
        };
        if read(&p, &mut bytes).is_err() {
            continue;
        }
        if let Some(h) = header(&bytes, id) {
            serde_json::to_writer(&mut out, &h)?;
            out.write_all(b"\n")?
        }
    }
    out.flush()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn excludes_history_and_defers_recovery() {
        let input = |state: &str, ends: &str| {
            format!(
                r#"{{"id":"a","state":"{state}","events":[{{"text":"body"}}],"history":[],"checkpoint":{{}},"pageEnds":{ends}}}"#
            )
        };
        assert_eq!(
            header(input("idle", "[128,129]").as_bytes(), "a")
                .unwrap()
                .len(),
            2
        );
        for (state, ends) in [
            ("idle", "[129]"),
            ("waiting", "[]"),
            ("running", "[]"),
            ("error", "[3,2]"),
        ] {
            assert!(header(input(state, ends).as_bytes(), "a").is_none())
        }
        assert!(!id_ok("../file"));
        assert!(id_ok("12345678-abcd-4321-8000-123456789abc"));
    }
}
