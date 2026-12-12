#!/usr/bin/env bash
# Linux with JDK 21, Android SDK platform 36 and build-tools 35.0.0.
set -euo pipefail
cd "$(dirname "$0")"
if [[ -n "${ANDROID_HOME:-}" ]]; then
  export PATH="$ANDROID_HOME/build-tools/35.0.0:$PATH"
  PLATFORM="${PLATFORM:-$ANDROID_HOME/platforms/android-36/android.jar}"
fi
: "${PLATFORM:?Provide ANDROID_HOME or PLATFORM=/path/to/android.jar}"
D="${DEPS:-$PWD/.deps}"
mkdir -p "$D" build/{classes,assets,lib/arm64-v8a}
fetch() {
  [[ -f "$D/$1" ]] || curl -fsSL --retry 2 "$2" -o "$D/$1"
  echo "$3  $D/$1" | sha256sum -c -
}
M=sherpa-onnx-streaming-zipformer-en-20M-2023-02-17
R=https://github.com/k2-fsa/sherpa-onnx/releases/download
fetch "$M.tar.bz2" "$R/asr-models/$M.tar.bz2" 9c559283e8498d3fe95913c79ca1cb454bb26281ac2b102b41306c7d752765d9
fetch sherpa-onnx-1.12.20.aar "$R/v1.12.20/sherpa-onnx-1.12.20.aar" e3905b1258b577d8d374db798618602ceaaff5805cbf9b356ab25267cd98144d
K=kotlin-stdlib-2.1.21.jar
fetch "$K" "https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-stdlib/2.1.21/$K" 263bdc679e1f62012db7b091796279b6d71cf36f4797a98ff1ace05835f201c8
tar -xjf "$D/$M.tar.bz2" -C "$D" "$M"
unzip -qo "$D/sherpa-onnx-1.12.20.aar" -d "$D/sherpa"
cp "$D/sherpa/jni/arm64-v8a/"{libonnxruntime,libsherpa-onnx-jni}.so build/lib/arm64-v8a/
cp "$D/$M/"{*.int8.onnx,tokens.txt} NOTICE* LICENSE* build/assets/
aapt2 compile --dir res -o build/res.zip
aapt2 link -o build/base.apk -I "$PLATFORM" --manifest AndroidManifest.xml --java build build/res.zip
javac --release 17 -cp "$PLATFORM:$D/sherpa/classes.jar:$D/$K" -d build/classes src/*.java build/com/magicbox/capture/R.java
jar cf build/app.jar -C build/classes .
fetch r8.jar https://dl.google.com/dl/android/maven2/com/android/tools/r8/8.11.18/r8-8.11.18.jar fbe6f7d59d46d6296919f6cc4793536439921d357c9a6bbf45ea4acc3c8736a7
java -cp "$D/r8.jar" com.android.tools.r8.D8 --min-api 33 --lib "$PLATFORM" --output build build/app.jar "$D/sherpa/classes.jar" "$D/$K"
(
  cd build
  zip -q -0 base.apk classes.dex lib/arm64-v8a/*.so assets/*
  zipalign -P 16 -f 4 base.apk aligned.apk
  if [[ ! -e signing.p12 ]]; then
    keytool -genkeypair -keystore signing.p12 -storetype PKCS12 -storepass localtest -alias test -keyalg RSA -keysize 3072 -validity 3650 -dname "CN=Magic Capture Local Test"
    chmod 600 signing.p12
  fi
  apksigner sign --ks signing.p12 --ks-pass pass:localtest --out MagicCapture.apk aligned.apk
  apksigner verify --verbose --print-certs MagicCapture.apk
  zipalign -c -P 16 4 MagicCapture.apk
)
