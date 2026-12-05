#!/bin/sh
# Cargo examples share the crate's dev-dependencies, which enable verify-reverse. Link the
# example as a normal release consumer to time the same engine that the browser ships.
set -eu
cd "$(dirname "$0")/../../../.."
runner=target/perf-runner
mkdir -p "$runner"
cat > "$runner/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "engine-perf"
version = "0.0.0"
edition = "2024"
publish = false
[dependencies]
usual-core = { path = "../../crates/core" }
serde_json = "1"
[features]
verify-reverse = ["usual-core/verify-reverse"]
[[bin]]
name = "perf"
path = "../../crates/core/examples/perf.rs"
TOML
sed -n '/^\[profile.release\]/,$p' Cargo.toml >> "$runner/Cargo.toml"
cp Cargo.lock "$runner/Cargo.lock"
CARGO_TARGET_DIR="$PWD/target/perf-native" cargo run --offline --release --manifest-path "$runner/Cargo.toml"
