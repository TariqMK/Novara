// Novara desktop shell: finds the data folder beside the app, starts the log, builds the
// window and macOS menus, reads and writes the files the user picks, and runs --self-test and --e2e.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod applog;

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const APP_NAME: &str = "Novara";
const VERSION: &str = env!("CARGO_PKG_VERSION");
const DATA_FOLDER: &str = "Novara-data";
const REPO_URL: &str = "https://github.com/TariqMK/Novara";
/// Licence notices of the libraries inside the app, made at build time (see build.rs).
const THIRD_PARTY: &str = include_str!(concat!(env!("OUT_DIR"), "/THIRD-PARTY-LICENSES.txt"));
const CHECK_TIMEOUT: Duration = Duration::from_secs(60);
/// The window's size at start-up, in logical pixels, before fitting it to the screen.
const WINDOW_SIZE: (f64, f64) = (1280.0, 820.0);
const MIN_SIZE: (f64, f64) = (640.0, 420.0);

/// How the app was started: normally, or for one of the build checks.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
enum Mode {
    Normal,
    SelfTest,
    E2e,
}

struct AppState {
    mode: Mode,
    data_dir: PathBuf,
    /// Problem with the data folder to show the user, if any.
    data_problem: Option<String>,
    work_dir: Option<PathBuf>,
    started: Instant,
    check_done: Mutex<bool>,
    /// The window has been sized to its screen (done in setup where the screen is known, else by the page).
    fitted: Mutex<bool>,
    shown: Mutex<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: &'static str,
    version: String,
    build_kind: &'static str,
    os: String,
    mode: Mode,
    data_dir: String,
    log_path: Option<String>,
    log_ok: bool,
    data_problem: Option<String>,
    work_dir: Option<String>,
    is_mac: bool,
}

// ---------- Data folder ----------

/// The data folder beside the app: next to the .app on macOS, next to the AppImage file on
/// Linux, next to the .exe on Windows. Run from source (debug build), it is in the project root.
fn default_data_dir() -> PathBuf {
    if cfg!(debug_assertions) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap_or(Path::new("."));
        return root.join(DATA_FOLDER);
    }
    if let Ok(appimage) = std::env::var("APPIMAGE") {
        if let Some(dir) = Path::new(&appimage).parent() {
            return dir.join(DATA_FOLDER);
        }
    }
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("."));
    let dir = exe.parent().unwrap_or(Path::new(".")).to_path_buf();
    if cfg!(target_os = "macos") {
        if let Some(app) = dir.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")) {
            return app.parent().unwrap_or(Path::new(".")).join(DATA_FOLDER);
        }
    }
    dir.join(DATA_FOLDER)
}

/// Creates the data folder and checks it can be written to.
fn prepare_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let probe = dir.join(".novara-write-check");
    fs::write(&probe, b"ok").map_err(|e| e.to_string())?;
    let _ = fs::remove_file(probe);
    Ok(())
}

fn build_kind() -> &'static str {
    if VERSION.starts_with("0.0.0") {
        "development build"
    } else if VERSION.contains('-') {
        "test build"
    } else {
        "release"
    }
}

/// The operating system in the form people know it, for example "macOS 27.2", "Windows 11", "Ubuntu 24.04".
fn os_label() -> String {
    let info = os_info::get();
    let version = info.version().to_string();
    let short = |v: &str| v.split('.').take(2).collect::<Vec<_>>().join(".");
    match info.os_type() {
        os_info::Type::Macos => format!("macOS {}", short(&version)),
        os_info::Type::Windows => info.edition().map(|e| e.to_string()).unwrap_or_else(|| format!("Windows {version}")),
        other => {
            if version == "Unknown" {
                other.to_string()
            } else {
                format!("{other} {}", short(&version))
            }
        }
    }
}

// ---------- Commands the window calls ----------

#[tauri::command]
fn app_info(state: tauri::State<AppState>) -> AppInfo {
    AppInfo {
        name: APP_NAME,
        version: VERSION.to_string(),
        build_kind: build_kind(),
        os: os_label(),
        mode: state.mode.clone(),
        data_dir: state.data_dir.display().to_string(),
        log_path: applog::path().map(|p| p.display().to_string()),
        log_ok: applog::is_writing(),
        data_problem: state.data_problem.clone(),
        work_dir: state.work_dir.as_ref().map(|p| p.display().to_string()),
        is_mac: cfg!(target_os = "macos"),
    }
}

#[tauri::command]
fn log_line(level: String, area: String, message: String) {
    let level = match level.as_str() {
        "warning" => "WARNING",
        "error" => "ERROR",
        _ => "INFO",
    };
    applog::write(level, &area, &message);
}

/// Reads a text file the user chose in an Open dialog. Strips a UTF-8 BOM if present.
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    let started = Instant::now();
    match fs::read_to_string(&path) {
        Ok(text) => {
            applog::info("file", &format!("Read {path} ({} bytes) in {} ms", text.len(), started.elapsed().as_millis()));
            Ok(text.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(text))
        }
        Err(e) => {
            applog::error("file", &format!("Could not read {path}: {e} ({:?})", e.kind()));
            Err(format!("Could not read the file. {e}."))
        }
    }
}

/// Writes a text file the user chose in a Save dialog.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    write_file(&path, contents.as_bytes())
}

/// Writes an image the user chose in a Save dialog. The window sends its bytes in base64.
#[tauri::command]
fn write_binary_file(path: String, base64: String) -> Result<(), String> {
    let bytes = STANDARD.decode(base64).map_err(|e| {
        applog::error("file", &format!("Could not write {path}: bad image data ({e})"));
        "Could not save the file. The image data is damaged.".to_string()
    })?;
    write_file(&path, &bytes)
}

/// Writes to a temporary file first and then renames it into place, so a failed write
/// never leaves a half-written file.
fn write_file(path: &str, contents: &[u8]) -> Result<(), String> {
    let started = Instant::now();
    let target = PathBuf::from(path);
    let tmp = target.with_extension("novara-tmp");
    let result = fs::write(&tmp, contents).and_then(|_| fs::rename(&tmp, &target));
    match result {
        Ok(()) => {
            applog::info("file", &format!("Wrote {path} ({} bytes) in {} ms", contents.len(), started.elapsed().as_millis()));
            Ok(())
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            applog::error("file", &format!("Could not write {path}: {e} ({:?})", e.kind()));
            Err(format!("Could not save the file. {e}."))
        }
    }
}

/// Shows the log file in Finder, File Explorer or the file manager.
/// On failure returns the log file's path, so the window can show it with a Copy Path button.
#[tauri::command]
fn view_logs() -> Result<(), String> {
    let Some(path) = applog::path() else { return Err(String::new()) };
    applog::info("logs", "View Logs selected");
    let shown = if cfg!(target_os = "linux") {
        // Most Linux file managers can't select a file, so open its folder.
        let folder = path.parent().unwrap_or(Path::new(".")).display().to_string();
        tauri_plugin_opener::open_path(folder, None::<&str>).map_err(|e| e.to_string())
    } else {
        tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| e.to_string())
    };
    shown.map_err(|e| {
        applog::warn("logs", &format!("Could not show the log file: {e}"));
        path.display().to_string()
    })
}

/// Opens a Novara page on GitHub in the default browser. Other addresses are refused.
#[tauri::command]
fn open_github(url: String) -> Result<(), String> {
    let allowed = url == REPO_URL || url.starts_with(&format!("{REPO_URL}/"));
    if !allowed {
        applog::warn("links", &format!("Refused to open {url}"));
        return Err("Novara only opens its own GitHub pages.".into());
    }
    applog::info("links", &format!("Opening {}", url.split('?').next().unwrap_or("")));
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn third_party_licenses() -> &'static str {
    THIRD_PARTY
}

/// Called by the window when a --self-test or --e2e run has finished its checks.
#[tauri::command]
fn finish_check(state: tauri::State<AppState>, ok: bool, lines: Vec<String>) {
    end_check(&state, ok, &lines);
}

fn end_check(state: &AppState, ok: bool, lines: &[String]) {
    {
        let Ok(mut done) = state.check_done.lock() else { return };
        if *done {
            return;
        }
        *done = true;
    }
    let mut report: Vec<String> = lines.to_vec();
    report.push(format!("Checks took {} ms", state.started.elapsed().as_millis()));
    report.push(if ok { "RESULT: PASS".into() } else { "RESULT: FAIL".into() });
    report.push(format!("{APP_NAME} v{VERSION}"));
    for line in &report {
        applog::info("check", line);
    }
    if let Some(work) = &state.work_dir {
        let _ = fs::write(work.join("e2e-result.txt"), report.join("\n") + "\n");
    }
    // A windowed Windows build has no console, so printing may fail; never let that crash the check.
    let mut out = std::io::stdout();
    for line in &report {
        let _ = writeln!(out, "{line}");
    }
    let _ = out.flush();
    applog::info("app", applog::SESSION_END);
    // The self-test's data folder is temporary; leave nothing behind.
    if matches!(state.mode, Mode::SelfTest) {
        let _ = fs::remove_dir_all(&state.data_dir);
    }
    std::process::exit(if ok { 0 } else { 1 });
}

// ---------- Self-test checks that need no window ----------

/// Checks the build carries its web files and icon. Returns problems found.
fn check_bundle(app: &tauri::AppHandle) -> Vec<String> {
    let mut problems = Vec::new();
    let resolver = app.asset_resolver();
    match resolver.get("index.html".into()) {
        None => problems.push("index.html is missing from the build".into()),
        Some(asset) => {
            let html = String::from_utf8_lossy(&asset.bytes);
            for part in html.split(['"', '\'']).filter(|s| s.starts_with("/assets/")) {
                if resolver.get(part.to_string()).is_none() {
                    problems.push(format!("{part} is missing from the build"));
                }
            }
        }
    }
    if app.default_window_icon().is_none() {
        problems.push("The window icon is missing from the build".into());
    }
    if THIRD_PARTY.trim().is_empty() {
        problems.push("The third-party licence notices are empty".into());
    }
    problems
}

// ---------- Window ----------

/// The start-up size that fits a screen: the usual size, or smaller on a small screen,
/// leaving room for the menu bar, taskbar or dock.
fn fitted_size(screen_w: f64, screen_h: f64) -> (f64, f64) {
    let w = WINDOW_SIZE.0.min(screen_w * 0.92).max(MIN_SIZE.0);
    let h = WINDOW_SIZE.1.min(screen_h * 0.85).max(MIN_SIZE.1);
    (w.floor(), h.floor())
}

/// Shrinks the window to fit the screen it opens on, and centres it.
/// Returns false if the screen is not known yet (Wayland, before the window is shown).
fn fit_to_screen(window: &tauri::WebviewWindow) -> bool {
    // A window that is not shown yet may have no monitor of its own, so fall back to the main screen.
    let monitor = match window.current_monitor() {
        Ok(Some(m)) => Some(m),
        _ => window.primary_monitor().ok().flatten(),
    };
    let Some(monitor) = monitor else { return false };
    let screen = monitor.size().to_logical::<f64>(monitor.scale_factor());
    resize_for(window, screen.width, screen.height);
    true
}

fn resize_for(window: &tauri::WebviewWindow, screen_w: f64, screen_h: f64) {
    let (w, h) = fitted_size(screen_w, screen_h);
    if (w, h) != WINDOW_SIZE {
        applog::info("app", &format!("Screen is {screen_w:.0}x{screen_h:.0}; window set to {w:.0}x{h:.0}"));
        let _ = window.set_size(tauri::LogicalSize::new(w, h));
    }
    let _ = window.center();
}

fn show_once(state: &AppState, window: &tauri::WebviewWindow, why: &str) {
    if matches!(state.mode, Mode::Normal) {
        let Ok(mut shown) = state.shown.lock() else { return };
        if !*shown {
            *shown = true;
            let _ = window.show();
            let _ = window.set_focus();
            applog::info("app", &format!("Window shown {why}"));
        }
    }
}

/// Called by the page once it has loaded, with the size of the screen it is on.
#[tauri::command]
fn window_ready(window: tauri::WebviewWindow, state: tauri::State<AppState>, screen_w: f64, screen_h: f64) {
    let fitted = state.fitted.lock().map(|f| *f).unwrap_or(true);
    if !fitted && screen_w > 0.0 && screen_h > 0.0 {
        resize_for(&window, screen_w, screen_h);
    }
    show_once(&state, &window, "when the page loaded");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_fits_small_screens_and_keeps_its_size_on_big_ones() {
        assert_eq!(fitted_size(2560.0, 1440.0), WINDOW_SIZE);
        let (w, h) = fitted_size(1366.0, 768.0);
        assert!(w <= 1366.0 && h <= 768.0 * 0.85);
        assert_eq!(fitted_size(640.0, 480.0), MIN_SIZE);
    }
}

// ---------- macOS menu ----------

#[cfg(target_os = "macos")]
fn build_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
    let item = |id: &str, text: &str, accel: Option<&str>| MenuItem::with_id(app, id, text, true, accel);
    let sep = || PredefinedMenuItem::separator(app);
    let about = AboutMetadata {
        name: Some(APP_NAME.into()),
        version: Some(format!("v{VERSION}")),
        short_version: Some(String::new()),
        license: Some("GPL-3.0-or-later".into()),
        website: Some(REPO_URL.into()),
        website_label: Some("Novara on GitHub".into()),
        icon: app.default_window_icon().cloned(),
        ..Default::default()
    };
    let app_menu = Submenu::with_items(
        app,
        APP_NAME,
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About Novara"), Some(about))?,
            &sep()?,
            &item("settings", "Settings…", Some("CmdOrCtrl+,"))?,
            &sep()?,
            &PredefinedMenuItem::services(app, None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep()?,
            // Quit goes through the window's close check, so unsaved changes are never lost.
            &item("quit", "Quit Novara", Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("new", "New", Some("CmdOrCtrl+N"))?,
            &item("open", "Open…", Some("CmdOrCtrl+O"))?,
            &sep()?,
            &item("save", "Save", Some("CmdOrCtrl+S"))?,
            &item("save-as", "Save As…", Some("CmdOrCtrl+Shift+S"))?,
            &sep()?,
            &item("export", "Export…", Some("CmdOrCtrl+Shift+E"))?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &item("undo", "Undo", Some("CmdOrCtrl+Z"))?,
            &item("redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?,
            &sep()?,
            // Cut, Copy and Paste are the system's own, so they work in text boxes and on the canvas.
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &item("duplicate", "Duplicate", Some("CmdOrCtrl+D"))?,
            &item("select-all", "Select All", Some("CmdOrCtrl+A"))?,
            &sep()?,
            &item("group", "Group", Some("CmdOrCtrl+G"))?,
            &item("ungroup", "Ungroup", Some("CmdOrCtrl+Shift+G"))?,
            &sep()?,
            &item("front", "Bring to Front", Some("CmdOrCtrl+Shift+]"))?,
            &item("forward", "Bring Forward", Some("CmdOrCtrl+]"))?,
            &item("backward", "Send Backward", Some("CmdOrCtrl+["))?,
            &item("back", "Send to Back", Some("CmdOrCtrl+Shift+["))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item("zoom-in", "Zoom In", Some("CmdOrCtrl+="))?,
            &item("zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?,
            &item("zoom-reset", "Actual Size", Some("CmdOrCtrl+0"))?,
            &item("zoom-fit", "Fit Diagram", Some("CmdOrCtrl+1"))?,
            &sep()?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    let help = Submenu::with_items(
        app,
        "Help",
        true,
        &[&item("view-logs", "View Logs", None)?, &item("report", "Report a Problem…", None)?],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window, &help])
}

// ---------- Start-up ----------

fn main() {
    let started = Instant::now();
    let args: Vec<String> = std::env::args().collect();
    let mode = if args.iter().any(|a| a == "--self-test") {
        Mode::SelfTest
    } else if args.iter().any(|a| a == "--e2e") {
        Mode::E2e
    } else {
        Mode::Normal
    };
    let work_dir = args.iter().position(|a| a == "--e2e").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    if matches!(mode, Mode::E2e) && work_dir.as_ref().is_none_or(|w| !w.is_dir()) {
        let _ = writeln!(std::io::stderr(), "Usage: {APP_NAME} --e2e <existing work folder>");
        std::process::exit(2);
    }

    // The checks never write beside the build: the self-test uses a temporary folder, --e2e its work folder.
    let data_dir = match (&mode, &work_dir) {
        (Mode::SelfTest, _) => std::env::temp_dir().join(format!("{APP_NAME}-self-test-{}", std::process::id())),
        (Mode::E2e, Some(w)) => w.join(DATA_FOLDER),
        _ => default_data_dir(),
    };
    let data_problem = prepare_dir(&data_dir).err().map(|e| {
        format!("Novara can't write to its data folder, so it keeps no log file this session. Move Novara to a folder you can write to, such as Applications or Documents. ({e})")
    });
    let unclean = applog::init(data_dir.join(format!("{APP_NAME}.log")));
    write_session_header(&data_dir, &mode);
    if unclean {
        applog::warn("app", "The previous session did not close normally (crash or forced quit).");
    }
    if let Some(problem) = &data_problem {
        applog::warn("app", problem);
    }
    std::panic::set_hook(Box::new(|info| {
        let bt = std::backtrace::Backtrace::force_capture();
        applog::error("panic", &format!("{info}\n{bt}"));
    }));

    // WebView2 (Windows) and WebKitGTK (Linux) keep their files in the data folder too.
    // If it can't be written, they use a temporary folder so the window still opens.
    let webview_dir = if data_problem.is_none() {
        data_dir.join("WebView")
    } else {
        std::env::temp_dir().join(format!("{APP_NAME}-WebView"))
    };

    let state = AppState {
        mode: mode.clone(),
        data_dir: data_dir.clone(),
        data_problem,
        work_dir,
        started,
        check_done: Mutex::new(false),
        fitted: Mutex::new(false),
        shown: Mutex::new(false),
    };
    let checking = !matches!(mode, Mode::Normal);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            app_info,
            log_line,
            read_text_file,
            write_text_file,
            write_binary_file,
            view_logs,
            open_github,
            third_party_licenses,
            finish_check,
            window_ready
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            if checking {
                let problems = check_bundle(&handle);
                if !problems.is_empty() {
                    let state = handle.state::<AppState>();
                    end_check(&state, false, &problems.iter().map(|p| format!("FAIL {p}")).collect::<Vec<_>>());
                }
                // Give up if the window never reports back.
                let h = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(CHECK_TIMEOUT);
                    let state = h.state::<AppState>();
                    end_check(&state, false, &["FAIL The window did not finish its checks within 60 s".to_string()]);
                });
            }
            #[cfg(target_os = "macos")]
            {
                let menu = build_menu(&handle)?;
                app.set_menu(menu)?;
                use tauri::Emitter;
                app.on_menu_event(|app, event| {
                    let id: String = event.id().0.clone();
                    let _ = app.emit_to("main", "menu", id);
                });
            }
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(APP_NAME)
                .inner_size(WINDOW_SIZE.0, WINDOW_SIZE.1)
                .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
                .disable_drag_drop_handler()
                .incognito(true)
                .data_directory(webview_dir.clone())
                .visible(false)
                .build()?;
            if fit_to_screen(&window) {
                *handle.state::<AppState>().fitted.lock().unwrap() = true;
            }
            if !checking {
                // The page shows the window once it has loaded (window_ready). If it never does, show it anyway.
                let h = handle.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(3));
                    if let Some(w) = h.get_webview_window("main") {
                        show_once(&h.state::<AppState>(), &w, "after 3 s without the page");
                    }
                });
            }
            applog::info("app", &format!("Window created; start-up took {} ms", started.elapsed().as_millis()));
            Ok(())
        })
        .build(tauri::generate_context!())
        .unwrap_or_else(|e| {
            applog::error("app", &format!("Novara could not start: {e}"));
            std::process::exit(1);
        });

    app.run(|_, event| {
        if let tauri::RunEvent::Exit = event {
            applog::info("app", applog::SESSION_END);
        }
    });
}

fn write_session_header(data_dir: &Path, mode: &Mode) {
    applog::info("app", applog::SESSION_START);
    let from = if cfg!(debug_assertions) { "run from source" } else { "built app" };
    applog::info("app", &format!("{APP_NAME} v{VERSION} ({}, {from})", build_kind()));
    applog::info(
        "app",
        &format!(
            "System: {} ({}), Tauri {}, web view {}",
            os_label(),
            std::env::consts::ARCH,
            tauri::VERSION,
            tauri::webview_version().unwrap_or_else(|_| "unknown".into())
        ),
    );
    applog::info("app", &format!("Data folder: {}", data_dir.display()));
    applog::info("app", "Settings: all at their defaults (Novara has no settings yet)");
    match mode {
        Mode::SelfTest => applog::info("app", "Started with --self-test"),
        Mode::E2e => applog::info("app", "Started with --e2e"),
        Mode::Normal => {}
    }
}
