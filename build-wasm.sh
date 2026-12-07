#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
version=$(scripts/wasm-bindgen-version.sh)
bindgen=tools/bin/wasm-bindgen
if [ "$(wasm-bindgen --version 2>/dev/null)" = "wasm-bindgen $version" ]; then
  bindgen=wasm-bindgen
elif [ "$($bindgen --version 2>/dev/null)" != "wasm-bindgen $version" ]; then
  cargo install wasm-bindgen-cli --version "$version" --locked --root tools
fi
# ring (iroh, in kitepost-transfer) and SQLite (kitepost-backup) need clang and llvm-ar for wasm32.
export CC_wasm32_unknown_unknown="${CC_wasm32_unknown_unknown:-clang}" AR_wasm32_unknown_unknown="${AR_wasm32_unknown_unknown:-llvm-ar}"
command -v "$CC_wasm32_unknown_unknown" >/dev/null || { echo "clang is required, e.g. apt install clang llvm" >&2; exit 1; }
# Inside core/, so rustup and cargo pick up rust-toolchain.toml and .cargo/config.toml.
cd core
# Panic messages contain source paths: fixed prefixes keep the build reproducible. With rust-src
# installed, rustc writes the local path of the standard library instead of /rustc/<commit>.
mkdir -p "${CARGO_HOME:-$HOME/.cargo}"
cargo_home=$(realpath "${CARGO_HOME:-$HOME/.cargo}")
rust_src="$(rustc --print sysroot)/lib/rustlib/src/rust"
rustc_commit=$(rustc -vV | sed -n 's/^commit-hash: //p')
remap="target.wasm32-unknown-unknown.rustflags=['--remap-path-prefix=$cargo_home=/cargo', '--remap-path-prefix=$rust_src=/rustc/$rustc_commit']"
cargo build --locked --config "$remap" --target wasm32-unknown-unknown --release -p kitepost-core -p kitepost-transfer -p kitepost-backup
cd ..
for crate in kitepost_core kitepost_transfer kitepost_backup; do
  "$bindgen" --target web --out-dir web/src/wasm "core/target/wasm32-unknown-unknown/release/$crate.wasm"
done
