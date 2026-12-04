# SPDX-License-Identifier: GPL-3.0-or-later
# simulacrum's ffmpeg.wasm core (the ProRes encoder of the clean video).
# From this folder:
#   docker buildx build -o dist .
# writes dist/ffmpeg-core.js, dist/ffmpeg-core.wasm and dist/BUILD.txt.
# The same Emscripten as ffmpeg.wasm's 0.12.10 release; FFmpeg from the
# release tarball kept here (sha256 checked); the bindings and fftools in
# wasm/ are ffmpeg.wasm's at 71aa99d, unchanged.
FROM emscripten/emsdk:3.1.40@sha256:c1e807a6e03ac5bd5b37bae2ace3c46c08579e2ddeb951037a3b8dac7067f2cc
COPY ffmpeg-5.1.4.tar.xz build.sh /build/
COPY wasm /build/wasm
RUN echo "54383bb890a1cd62580e9f1eaa8081203196ed53bde9e98fb6b0004423f49063  /build/ffmpeg-5.1.4.tar.xz" | sha256sum -c - \
 && mkdir /work && bash /build/build.sh

FROM scratch
COPY --from=0 /out /
