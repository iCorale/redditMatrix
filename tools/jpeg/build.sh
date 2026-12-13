#!/bin/sh
# Run with Emscripten 4.0.15 activated, CMake and Ninja on PATH.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone --quiet --depth 1 --branch 3.2.1 https://github.com/libjpeg-turbo/libjpeg-turbo "$tmp/jpeg"
emcmake cmake -S "$tmp/jpeg" -B "$tmp/build" -G Ninja -DCMAKE_BUILD_TYPE=MinSizeRel \
  -DENABLE_SHARED=OFF -DWITH_SIMD=OFF -DWITH_TURBOJPEG=OFF -DWITH_TOOLS=OFF -DWITH_TESTS=OFF
cmake --build "$tmp/build" --target jpeg-static
emcc -O3 "$here/region.c" "$here/progressive.c" -I"$tmp/build" -I"$tmp/jpeg/src" "$tmp/build/libjpeg.a" \
  -sSTANDALONE_WASM --no-entry -sALLOW_MEMORY_GROWTH -sMAXIMUM_MEMORY=100663296 \
  -sEXPORTED_FUNCTIONS='["_malloc","_free","_decode_region","_decode_patch"]' -o "$here/../../src/utils/photo/jpeg.wasm"
