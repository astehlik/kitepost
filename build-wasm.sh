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
# ring (iroh, in postmaennche-transfer) and SQLite (postmaennche-backup) need clang and llvm-ar for wasm32.
export CC_wasm32_unknown_unknown="${CC_wasm32_unknown_unknown:-clang}" AR_wasm32_unknown_unknown="${AR_wasm32_unknown_unknown:-llvm-ar}"
command -v "$CC_wasm32_unknown_unknown" >/dev/null || { echo "clang is required, e.g. apt install clang llvm" >&2; exit 1; }
# Inside core/, so rustup and cargo pick up rust-toolchain.toml and .cargo/config.toml.
cd core
# Panic messages contain source paths: fixed prefixes keep the build reproducible. With rust-src
# installed, rustc writes the local path of the standard library instead of /rustc/<commit>.
mkdir -p "${CARGO_HOME:-$HOME/.cargo}"
cargo_home=$(realpath "${CARGO_HOME:-$HOME/.cargo}")
sysroot=$(rustc --print sysroot)
rust_src="$sysroot/lib/rustlib/src/rust"
rustc_commit=$(rustc -vV | sed -n 's/^commit-hash: //p')
remap="target.wasm32-unknown-unknown.rustflags=['--remap-path-prefix=$cargo_home=/cargo', '--remap-path-prefix=$rust_src=/rustc/$rustc_commit']"
cargo build --locked --config "$remap" --target wasm32-unknown-unknown --release -p postmaennche-core -p postmaennche-transfer -p postmaennche-backup
cd ..
for crate in postmaennche_core postmaennche_transfer postmaennche_backup; do
  "$bindgen" --target web --out-dir web/src/wasm "core/target/wasm32-unknown-unknown/release/$crate.wasm"
done
# Licence files of the crates in the WebAssembly, for licenses.txt (web/licenses.ts).
licenses=web/src/wasm/licenses
rm -rf "$licenses" && mkdir -p "$licenses/crates"
cp "$sysroot/share/doc/rust/COPYRIGHT-library.html" "$licenses/rust-std.html"
(cd core && cargo tree --locked --target wasm32-unknown-unknown -e normal,no-proc-macro --prefix none \
  --format '{p}|{l}|{r}' -p postmaennche-core -p postmaennche-transfer -p postmaennche-backup) |
  sed -n 's/ (\*)$//; /^postmaennche-/d; /./p' | sort -u | while IFS='|' read -r package license repository; do
  name=${package% v*} version=${package##* v}
  dir=$(ls -d "$cargo_home"/registry/src/*/"$name-$version" | head -1)
  mkdir "$licenses/crates/$name-$version"
  printf '%s\t%s\t%s\t%s\n' "$name" "$version" "$license" "$repository" >>"$licenses/crates.tsv"
  find "$dir" -maxdepth 1 -type f -iregex '.*/\(licen[cs]e\|copying\|copyright\|notice\|unlicense\)[^/]*' \
    -exec cp {} "$licenses/crates/$name-$version/" \;
done
