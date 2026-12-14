// Tauri build script: generates the app context from tauri.conf.json, and puts the
// third-party licence notices (made by `npm run licenses`) where main.rs embeds them.
use std::{env, fs, path::Path};

fn main() {
    let notices = Path::new("THIRD-PARTY-LICENSES.txt");
    println!("cargo:rerun-if-changed=THIRD-PARTY-LICENSES.txt");
    let text = fs::read_to_string(notices).unwrap_or_else(|_| {
        "Licence notices are added to release builds. Run `npm run licenses` to make them for a local build.\n".to_string()
    });
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("THIRD-PARTY-LICENSES.txt");
    fs::write(out, text).expect("could not write the licence notices");
    tauri_build::build()
}
