# Magic Capture 0.2 • Android

An ARM64 Android 13+ Bluetooth speech capture app with a one-time handoff to [Magic Laborer Box](https://alexhspitzer-alt.github.io/MagicLaborerBox/#phone-sessions). Uses the [Sherpa streaming sample](https://github.com/k2-fsa/sherpa-onnx/tree/v1.12.20/android/SherpaOnnx) and an offline English model.

## Capture and transfer

1. Connect a headset with call audio enabled. Start alone or obtain consent from everyone in range, including consent to retain and transfer text. Check consent and **Keep transcript**. Leaving the second box empty records diagnostics only. Grant permissions and tap Start session again if prompted.
2. Wait for the saving indicator, speak, then stop from the app or notification. The 30-minute cap remains. A normal stop attempts to finish the last phrase. Bluetooth loss can drop unfinished speech.
3. Tap **Choose transcript** after stopping. Pick a session by first phrase time. Tap **Open Laborer Box** and enter the eight digits on the same phone within two minutes. Allow local network access if prompted. Reload the web app if it still says Read counts.
4. Tap **Receive session**. Review raw recognition with approximate end offsets. Download a plain text copy if desired before closing the panel or page. A download has its own lifetime and may be accessible to other apps. The diagnostics code sends counts only.

## Privacy and limits

- No audio files. Android controls physical routing and can briefly change routes before detection. Test headset disconnection and screen-off operation on the intended device. A foreground service, notification and bounded wake lock support screen-off operation.
- Encrypted phrase bodies use Android Keystore AES-GCM. Session times, counts and battery changes remain local metadata. Up to 30 sessions. Text expires 24 hours after each phrase and expired rows are purged on subsequent access. Use Delete transcript to remove one session's text without losing diagnostics. Clear history removes both. Deletion does not guarantee forensic erasure.
- A temporary HTTP socket binds only to 127.0.0.1:38641. GET /v1/sessions checks Host, Pages origin and one-time bearer code. Other sites on that Pages host share its origin. Native clients can spoof headers. Keep the code private. Access ends on success, cancellation, five wrong codes or timeout. Words are visible in the receiving browser. No model runs, sync, Sheets writes or calendar actions are triggered. Downloaded files and browser copies are independent of Android deletion.
- Session timestamps in statistics are rounded down to 15 minutes. Historical v0.1 cue counts persist. New sessions skip cue classification. Battery change is measured across the phone in percentage points. The hourly estimate appears after ten minutes. Compare unplugged runs under similar conditions.
- Test builds signed with the same key can update in place. Keep build/signing.p12 private. Different signing keys require uninstalling and losing local history.

## Build and test

On Linux with JDK 21, curl, tar, zip, unzip, Android SDK platform 36 and build-tools 35.0.0, set ANDROID_HOME. From this folder run the following.

~~~sh
bash build.sh
bash tests/run.sh
~~~

The build verifies dependency hashes and produces build/MagicCapture.apk. The test script also requires x86-64 Linux, FFmpeg with flite and Python 3. It checks the production recognition loop with Linux JNI, the HTTP contract and the SQL statements in SQLite. No personal recordings are needed.

For the browser test, run the following at the repository root after those tests. A Chromium installation for Playwright or CHROMIUM_PATH is required.

~~~sh
npm ci
npm run build
npm run test:queue
node android/tests/browser.mjs
~~~

The test serves the local page at the expected origin in an isolated browser and talks to the Java bridge with a synthetic session. Physical headset routing, phone stability, battery use and Android permission flows still require hardware.
