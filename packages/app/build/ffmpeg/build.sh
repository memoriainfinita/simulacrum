#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Builds simulacrum's ffmpeg.wasm core inside the Dockerfile next to this
# script: FFmpeg 5.1.4 with only what the clean video's ProRes needs (raw RGBA
# in, scale to BT.709 limited range and tag the frames so, prores_ks, raw
# packets out), without --enable-gpl and without external libraries, so the
# core is LGPL-2.1-or-later.
# The configure and link flags follow ffmpeg.wasm's build/ffmpeg.sh and
# build/ffmpeg-wasm.sh at 71aa99d (the release of @ffmpeg/core 0.12.10),
# single-threaded and with the production flags of its Makefile (`make prd`).
set -euo pipefail

CFLAGS="-O3 -msimd128"
JOBS="${JOBS:-2}"

tar -xJf /build/ffmpeg-5.1.4.tar.xz -C /work --strip-components=1
cd /work

CONF_FLAGS=(
  --target-os=none
  --arch=x86_32
  --enable-cross-compile
  --disable-asm
  --disable-stripping
  --disable-programs
  --disable-doc
  --disable-debug
  --disable-runtime-cpudetect
  --disable-autodetect
  --disable-pthreads
  --disable-w32threads
  --disable-os2threads
  --disable-network
  --nm=emnm
  --ar=emar
  --ranlib=emranlib
  --cc=emcc
  --cxx=em++
  --objcc=emcc
  --dep-cc=emcc
  --extra-cflags="$CFLAGS"
  --extra-cxxflags="$CFLAGS"

  # Only the ProRes path of src/export/prores.ts.
  --disable-everything
  --enable-protocol=file
  --enable-demuxer=rawvideo
  --enable-decoder=rawvideo
  --enable-encoder=prores_ks
  --enable-muxer=rawvideo
  --enable-filter=buffer,buffersink,format,null,scale,setparams
)

emconfigure ./configure "${CONF_FLAGS[@]}"
# No GPL part may be built: configure says so in its summary.
grep -q '^#define CONFIG_GPL 0' config.h
grep -q '^#define CONFIG_POSTPROC 0' config.h
emmake make -j"$JOBS"

cp -r /build/wasm/src /work/src
mkdir -p /out
emcc \
  -I. -I./src/fftools \
  -Llibavcodec -Llibavdevice -Llibavfilter -Llibavformat -Llibavutil -Llibswresample -Llibswscale \
  -lavcodec -lavdevice -lavfilter -lavformat -lavutil -lswresample -lswscale \
  -Wno-deprecated-declarations \
  $CFLAGS \
  -sENVIRONMENT=worker \
  -sWASM_BIGINT \
  -sMODULARIZE \
  -sINITIAL_MEMORY=32MB -sALLOW_MEMORY_GROWTH \
  -sEXPORT_NAME=createFFmpegCore \
  -sEXPORTED_FUNCTIONS="$(node src/bind/ffmpeg/export.js)" \
  -sEXPORTED_RUNTIME_METHODS="$(node src/bind/ffmpeg/export-runtime.js)" \
  -lworkerfs.js \
  --pre-js src/bind/ffmpeg/bind.js \
  src/fftools/cmdutils.c \
  src/fftools/ffmpeg.c \
  src/fftools/ffmpeg_filter.c \
  src/fftools/ffmpeg_hw.c \
  src/fftools/ffmpeg_mux.c \
  src/fftools/ffmpeg_opt.c \
  src/fftools/opt_common.c \
  src/fftools/ffprobe.c \
  -sEXPORT_ES6 \
  -o /out/ffmpeg-core.js

# The runtime Emscripten links into the core: its glue and musl's libc.
mkdir -p /out/licenses
cp "$EMSDK/upstream/emscripten/LICENSE" /out/licenses/Emscripten-LICENSE
cp "$EMSDK/upstream/emscripten/system/lib/libc/musl/COPYRIGHT" /out/licenses/musl-COPYRIGHT

# What went in, for the licences file and anyone checking.
{
  echo "FFmpeg 5.1.4 configured with:"
  printf '  %s\n' "${CONF_FLAGS[@]}"
  echo "emcc: $(emcc --version | head -1)"
  grep -E '^#define CONFIG_(GPL|VERSION3|NONFREE|POSTPROC) ' config.h
} > /out/BUILD.txt
