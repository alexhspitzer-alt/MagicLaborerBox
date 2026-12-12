#!/usr/bin/env bash
# After build.sh, on Linux x86-64 with JDK 21, Python 3 and FFmpeg with flite.
set -euo pipefail
cd "$(dirname "$0")/.."
D="${DEPS:-$PWD/.deps}"
P="${PLATFORM:-${ANDROID_HOME:-}/platforms/android-36/android.jar}"
M="$D/sherpa-onnx-streaming-zipformer-en-20M-2023-02-17"
if [[ ! -f "$D/linux.jar" ]]; then
  curl -fsSL https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.12.20/sherpa-onnx-native-lib-linux-x64-v1.12.20.jar -o "$D/linux.jar"
fi
echo "baa839c265f37b6f7f1dafde6f1d8125b4c8422d7c4ae3ceef2c58bb6e084383  $D/linux.jar" | sha256sum -c -
unzip -qo "$D/linux.jar" -d "$D"
export LD_LIBRARY_PATH="$D/sherpa-onnx/native/linux-x64"
cp="$D/sherpa/classes.jar:$D/kotlin-stdlib-2.1.21.jar:$P"
javac -cp "$cp" -d build/tests src/{Bridge,Ear,Signals,Vault}.java tests/{SpeechTest,BridgeTest,VaultTest}.java
java -ea -cp build/tests com.magicbox.capture.BridgeTest
java -ea -cp "build/tests:$P" com.magicbox.capture.VaultTest
python3 tests/ledger.py
for voice in rms awb slt; do
  ffmpeg -y -loglevel error -f lavfi -i "flite=text='I need to remember to pick up the milk tomorrow morning':voice=$voice" -ar 16000 "build/$voice.wav"
done
java -ea -Djava.library.path="$LD_LIBRARY_PATH" -cp "build/tests:$cp" com.magicbox.capture.SpeechTest "$M" "$M/test_wavs/0.wav" build/{rms,awb,slt}.wav
