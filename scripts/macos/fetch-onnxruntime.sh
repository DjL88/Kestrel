#!/usr/bin/env bash
# The ONNX Runtime library the Mac app carries in Contents/Frameworks and loads at first use (never on someone's own
# computer except through Build-Kestrel.sh; never uploaded).
#
# The Mac app does not link ONNX Runtime: crates/kestrel-vision loads this file the first time a model runs. Microsoft's
# Mac builds need macOS 13.4 (1.23.2) or 14.0 (1.31.1) and import C++ library functions older macOS lacks, so a linked
# runtime stopped the app starting at all on an older Mac. Loaded at first use, an older Mac starts, the file simply does
# not load, and models run in WebAssembly (or, for Pro, on the cloud runner).
#
#   arm64      Microsoft 1.31.1, Apple silicon. Has the int8 ConvInteger kernel V3's SigLIP 2 and SAM 2.1 encoder need.
#   x86_64     Microsoft 1.23.2, Microsoft's last Intel Mac runtime. No int8 ConvInteger: those two use WebAssembly.
#   universal  both, joined into one file (CI's checks run each slice; a universal app finds the right one).
#
# Each comes from Microsoft's signed NuGet package, pinned by version, size and the SHA-512 NuGet publishes for it. The
# result is named @rpath/libonnxruntime.dylib and signed ad hoc (the app's own signing re-signs it when Apple signing
# exists).
#
#   scripts/macos/fetch-onnxruntime.sh <output dir> [arm64|x86_64|universal]     (default: universal)
# Then bundle <output dir>/libonnxruntime.dylib with `--config '{"bundle":{"macOS":{"frameworks":["<that file>"]}}}'`,
# and point a cargo example at it with ORT_DYLIB_PATH.
set -euo pipefail
out="${1:?usage: fetch-onnxruntime.sh <output dir> [arm64|x86_64|universal]}"
arch="${2:-universal}"
case "$arch" in arm64|x86_64|universal) ;; *) echo "Unknown architecture: $arch (arm64, x86_64 or universal)." >&2; exit 2 ;; esac
if [ "$(uname -s)" != "Darwin" ]; then echo "fetch-onnxruntime.sh is for macOS only." >&2; exit 1; fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# fetch VERSION BYTES SHA512_BASE64 RID: one runtime from its pinned NuGet package, to $work/RID.dylib.
fetch() {
  local version="$1" bytes="$2" sha="$3" rid="$4"
  local url="https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/${version}/microsoft.ml.onnxruntime.${version}.nupkg"
  curl --fail --silent --show-error --location --retry 3 --output "$work/$version.nupkg" "$url"
  local size; size="$(stat -f %z "$work/$version.nupkg")"
  if [ "$size" != "$bytes" ]; then
    echo "::error::ONNX Runtime ${version} package is ${size} bytes, expected ${bytes}. Not used." >&2; exit 1
  fi
  local got; got="$(openssl dgst -sha512 -binary "$work/$version.nupkg" | base64 | tr -d '\n')"
  if [ "$got" != "$sha" ]; then
    echo "::error::ONNX Runtime ${version} package does not match its pinned SHA-512. Not used." >&2; exit 1
  fi
  unzip -q -o "$work/$version.nupkg" "runtimes/${rid}/native/libonnxruntime.dylib" -d "$work/$version"
  cp "$work/$version/runtimes/${rid}/native/libonnxruntime.dylib" "$work/${rid}.dylib"
  rm -rf "$work/$version" "$work/$version.nupkg"
}

slices=()
if [ "$arch" != x86_64 ]; then
  fetch 1.31.1 159626394 'QvE8+JyhEccfOL7Oz1m+cSXZGYd4QK7/BtsdoCan0eaF2qqgOSVDV/H7hN5D5JJGesJ5vINCDLDVdHLnO0xjJw==' osx-arm64
  slices+=("$work/osx-arm64.dylib")
fi
if [ "$arch" != arm64 ]; then
  fetch 1.23.2 123371574 'sVAnmG5xfi4JW7YU70jY6z4kSWaCt39tnyRHnqy7QlLIHA4RZ+mBBnzKUKAjhJYyTyPDPy92Wui7MY/kFgs2mA==' osx-x64
  slices+=("$work/osx-x64.dylib")
fi

mkdir -p "$out"
if [ "${#slices[@]}" -eq 1 ]; then
  cp "${slices[0]}" "$out/libonnxruntime.dylib"
else
  lipo -create "${slices[@]}" -output "$out/libonnxruntime.dylib"
fi
install_name_tool -id '@rpath/libonnxruntime.dylib' "$out/libonnxruntime.dylib"
codesign --force --sign - "$out/libonnxruntime.dylib"
lipo -info "$out/libonnxruntime.dylib"
otool -D "$out/libonnxruntime.dylib"
# The macOS each slice needs (LC_BUILD_VERSION minos): a Mac older than this starts InFlight without native models.
otool -arch all -l "$out/libonnxruntime.dylib" | grep -E '^.*architecture|minos' || true
shasum -a 256 "$out/libonnxruntime.dylib"
echo "ONNX Runtime ($arch) ready in ${out}"
