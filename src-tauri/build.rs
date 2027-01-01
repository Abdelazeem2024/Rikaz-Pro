use sha2::{Digest, Sha256};

fn stamp_field(stamp: &str, key: &str) -> Option<String> {
    // The stamp is JSON written by copy-dist.js (JSON.stringify, 2-space).
    // Extract "key": "value" without a JSON dependency in the build script.
    let needle = format!("\"{}\"", key);
    let at = stamp.find(&needle)? + needle.len();
    let rest = stamp[at..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let rest = rest.strip_prefix('"')?;
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{:02x}", b)).collect()
}

fn main() {
    // R-006: Rust reads the update public key from deploy-target.json via
    // include_str!; registering the key there must rebuild the binary.
    println!("cargo:rerun-if-changed=../tools/update/deploy-target.json");
    println!("cargo:rerun-if-env-changed=RIKAZ_UPDATE_PUBLIC_KEY");
    println!("cargo:rerun-if-env-changed=RIKAZ_REQUIRE_RELEASE");
    println!("cargo:rerun-if-env-changed=RIKAZ_ALLOW_PRECHANNEL");
    println!("cargo:rerun-if-changed=../dist/.rikaz-build.json");
    for f in ["index.html", "app.js", "app.css", "license-module.js", "loading.html", "loading.css"] {
        println!("cargo:rerun-if-changed=../dist/{}", f);
    }
    // R-091 + NEW184-B2: a release binary must not silently embed a stale or
    // tampered dist. copy-dist.js seals dist/.rikaz-build.json with the
    // sha256 of every shipped file; here each hash and the version are
    // actually verified, not just the mode string. CI sets
    // RIKAZ_REQUIRE_RELEASE=1.
    let profile = std::env::var("PROFILE").unwrap_or_default();
    let require_release = std::env::var("RIKAZ_REQUIRE_RELEASE").map(|v| v == "1").unwrap_or(false);
    if profile == "release" || require_release {
        let stamp_path = std::path::Path::new("../dist/.rikaz-build.json");
        let stamp = std::fs::read_to_string(stamp_path).unwrap_or_else(|_| {
            panic!("dist/.rikaz-build.json missing: run `node copy-dist.js --release` before building a release binary")
        });
        let stamp_mode = stamp_field(&stamp, "mode").unwrap_or_default();
        if !matches!(stamp_mode.as_str(), "test" | "local" | "release") {
            panic!("dist stamp mode {:?} is not test/local/release: rerun copy-dist.js", stamp_mode);
        }
        if require_release && stamp_mode != "release" {
            panic!("RIKAZ_REQUIRE_RELEASE=1 but dist stamp mode is not release: rerun `node copy-dist.js --release`");
        }
        // Band E RK25: a release-profile binary must not silently carry a
        // test/local stamp (no update channel). Prechannel CI opts in
        // explicitly with RIKAZ_ALLOW_PRECHANNEL=1; everyone else stops here.
        let allow_prechannel = std::env::var("RIKAZ_ALLOW_PRECHANNEL").map(|v| v == "1").unwrap_or(false);
        if profile == "release" && stamp_mode != "release" && !allow_prechannel {
            panic!("release build with {} dist stamp: rerun `node copy-dist.js --release`, or set RIKAZ_ALLOW_PRECHANNEL=1 for a prechannel build", stamp_mode);
        }
        let stamp_version = stamp_field(&stamp, "version").unwrap_or_default();
        if stamp_version != env!("CARGO_PKG_VERSION") {
            panic!(
                "dist stamp version {} != Cargo version {}: rerun `node version.mjs && node copy-dist.js --release`",
                stamp_version,
                env!("CARGO_PKG_VERSION")
            );
        }
        // index.html is sealed pre-BOM (copy-dist hashes `content`, writes BOM+content).
        let sealed: [(&str, &str, bool); 6] = [
            ("app.js", "appJsSha256", false),
            ("index.html", "indexSha256", true),
            ("license-module.js", "licenseSha256", false),
            ("app.css", "cssSha256", false),
            ("loading.html", "loadingSha256", false),
            ("loading.css", "loadingCssSha256", false),
        ];
        for (file, key, strip_bom) in sealed {
            let want = stamp_field(&stamp, key).unwrap_or_else(|| {
                panic!("dist stamp missing {}: rerun `node copy-dist.js --release`", key)
            });
            let path = std::path::Path::new("../dist").join(file);
            let mut bytes = std::fs::read(&path).unwrap_or_else(|_| {
                panic!("dist/{} missing: rerun `node copy-dist.js --release`", file)
            });
            if strip_bom && bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
                bytes.drain(..3);
            }
            if sha256_hex(&bytes) != want {
                panic!(
                    "dist/{} does not match its seal ({}): stale or tampered dist — rerun `node copy-dist.js --release`",
                    file, key
                );
            }
        }
    }
    tauri_build::build()
}
