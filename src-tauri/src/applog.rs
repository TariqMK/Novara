// Novara's one log file, Novara.log, in the data folder beside the app. It is always on,
// trims its oldest lines past 1 MB, shows the home folder as ~ and never leaves the computer.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

pub const MAX_BYTES: u64 = 1_000_000;
pub const KEEP_BYTES: usize = 500_000;
pub const SESSION_START: &str = "======== Novara session started ========";
pub const SESSION_END: &str = "Session ended";
pub const TRIM_MARK: &str = "--- older entries removed ---";

pub struct Log {
    path: PathBuf,
    file: Mutex<Option<File>>,
    home: Option<String>,
}

static LOG: OnceLock<Log> = OnceLock::new();

/// Opens the log file and makes it the app's log. Returns true if the previous
/// session in the file did not end normally. Logging stays off if the file can't be opened.
pub fn init(path: PathBuf) -> bool {
    let _ = trim_file(&path, MAX_BYTES, KEEP_BYTES);
    let unclean = previous_session_unclean(&path);
    let file = OpenOptions::new().create(true).append(true).open(&path).ok();
    let _ = LOG.set(Log { path, file: Mutex::new(file), home: home_dir() });
    unclean
}

pub fn path() -> Option<PathBuf> {
    LOG.get().map(|l| l.path.clone())
}

/// True when log lines reach the file.
pub fn is_writing() -> bool {
    LOG.get().map(|l| l.file.lock().map(|f| f.is_some()).unwrap_or(false)).unwrap_or(false)
}

pub fn info(area: &str, msg: &str) {
    write("INFO", area, msg);
}

pub fn warn(area: &str, msg: &str) {
    write("WARNING", area, msg);
}

pub fn error(area: &str, msg: &str) {
    write("ERROR", area, msg);
}

/// Writes one entry. Never fails: if the file can't be written, the entry is dropped.
pub fn write(level: &str, area: &str, msg: &str) {
    let Some(log) = LOG.get() else { return };
    let line = format_line(&timestamp(), level, area, msg);
    let line = mask_home(&line, log.home.as_deref(), cfg!(windows));
    let Ok(mut guard) = log.file.lock() else { return };
    let Some(file) = guard.as_mut() else { return };
    if file.write_all(line.as_bytes()).is_err() {
        return;
    }
    let _ = file.flush();
    if file.metadata().map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        *guard = None;
        let _ = trim_file(&log.path, MAX_BYTES, KEEP_BYTES);
        *guard = OpenOptions::new().create(true).append(true).open(&log.path).ok();
    }
}

pub fn timestamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f %:z").to_string()
}

/// One log line: time, level padded to 7 characters, area in brackets, message.
/// Extra lines in the message (a stack trace) follow on their own lines.
pub fn format_line(time: &str, level: &str, area: &str, msg: &str) -> String {
    format!("{time} {level:<7} [{area}] {}\n", msg.trim_end())
}

/// Drops the oldest lines when the file is bigger than max, keeping about keep bytes,
/// cut at a line start, with a marker line first. Returns true if it trimmed.
pub fn trim_file(path: &Path, max: u64, keep: usize) -> io::Result<bool> {
    let size = fs::metadata(path)?.len();
    if size <= max {
        return Ok(false);
    }
    let data = fs::read(path)?;
    let start = data.len().saturating_sub(keep);
    let mut tail = &data[start..];
    if start > 0 {
        if let Some(nl) = tail.iter().position(|&b| b == b'\n') {
            tail = &tail[nl + 1..];
        }
    }
    let mut out = Vec::with_capacity(tail.len() + TRIM_MARK.len() + 1);
    out.extend_from_slice(TRIM_MARK.as_bytes());
    out.push(b'\n');
    out.extend_from_slice(tail);
    fs::write(path, out)?;
    Ok(true)
}

/// True if the last session in the file started but never wrote "Session ended".
pub fn previous_session_unclean(path: &Path) -> bool {
    let Ok(data) = fs::read(path) else { return false };
    let text = String::from_utf8_lossy(&data);
    match text.rfind(SESSION_START) {
        Some(i) => !text[i..].contains(SESSION_END),
        None => false,
    }
}

/// Replaces the user's home folder with ~ so their user name never appears.
/// On Windows it matches both slash directions and ignores case.
pub fn mask_home(text: &str, home: Option<&str>, windows: bool) -> String {
    let Some(home) = home.map(|h| h.trim_end_matches(['/', '\\'])) else { return text.to_string() };
    if home.len() < 2 {
        return text.to_string();
    }
    if !windows {
        return text.replace(home, "~");
    }
    // Compare with \ and / treated the same and ASCII letters in one case; byte lengths stay equal.
    let norm = |s: &str| s.to_ascii_lowercase().replace('\\', "/");
    let hay = norm(text);
    let needle = norm(home);
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let mut from = 0;
    while let Some(pos) = hay[from..].find(&needle) {
        let at = from + pos;
        out.push_str(&text[last..at]);
        out.push('~');
        last = at + needle.len();
        from = last;
    }
    out.push_str(&text[last..]);
    out
}

pub fn home_dir() -> Option<String> {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var(var).ok().filter(|h| !h.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("novara-test-{}-{name}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir.join("Novara.log")
    }

    #[test]
    fn trim_keeps_newest_whole_lines_with_marker() {
        let path = temp_file("trim");
        let lines: String = (0..2000).map(|i| format!("line {i:05} {}\n", "x".repeat(40))).collect();
        fs::write(&path, &lines).unwrap();
        assert!(trim_file(&path, 50_000, 20_000).unwrap());
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.starts_with(&format!("{TRIM_MARK}\nline ")));
        assert!(text.ends_with("line 01999 xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n"));
        assert!(text.len() <= 20_000 + TRIM_MARK.len() + 1);
        // A small file is left alone.
        assert!(!trim_file(&path, 1_000_000, 500_000).unwrap());
    }

    #[test]
    fn home_folder_becomes_tilde() {
        assert_eq!(mask_home("open /Users/ann/x.json", Some("/Users/ann"), false), "open ~/x.json");
        assert_eq!(
            mask_home(r"C:\Users\Ann\a.json and c:/users/ann/b.json", Some(r"C:\Users\Ann"), true),
            "~\\a.json and ~/b.json"
        );
        assert_eq!(mask_home("nothing here", None, false), "nothing here");
    }

    #[test]
    fn unclean_previous_session_is_found() {
        let path = temp_file("unclean");
        fs::write(&path, format!("{SESSION_START}\nINFO a\n{SESSION_END}\n{SESSION_START}\nINFO b\n")).unwrap();
        assert!(previous_session_unclean(&path));
        fs::write(&path, format!("{SESSION_START}\nINFO a\n{SESSION_END}\n")).unwrap();
        assert!(!previous_session_unclean(&path));
    }

    #[test]
    fn line_format_has_level_and_area() {
        let line = format_line("2026-12-14 21:00:00.000 +00:00", "INFO", "file", "Saved a.json\n");
        assert_eq!(line, "2026-12-14 21:00:00.000 +00:00 INFO    [file] Saved a.json\n");
    }
}
