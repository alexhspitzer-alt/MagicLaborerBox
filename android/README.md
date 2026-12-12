# Magic Capture • Android pilot

This companion app tests the path from a Bluetooth microphone to local speech recognition, numeric observations and the **Phone sessions** panel in [Magic Laborer Box](https://alexhspitzer-alt.github.io/MagicLaborerBox/#phone-sessions). It targets ARM64 phones running Android 13 or newer. It adapts the [Sherpa Android streaming example](https://github.com/k2-fsa/sherpa-onnx/tree/v1.12.20/android/SherpaOnnx) using the released library and a bundled English model.

## First session

1. Install the test APK on your phone. Connect one headset with call audio enabled and end any active call. Start alone or obtain consent from everyone in range.
2. Open Magic Capture, check consent and tap **Start session**. Allow the microphone, nearby devices and notifications, then tap **Start session** again. Nothing starts at boot.
3. Wait for **Listening · Bluetooth verified**. Say “I need to remember to pick up the milk tomorrow morning.” Pause for three seconds. Check that the phrase count increases.
4. Lock the phone for two minutes. During that time, say “What if we could walk there?” and “I will call tomorrow” with several seconds of quiet between them. Stop from the notification. Reopen the app. Check duration and phrase count against the baseline. A missed cue can be a speech or pattern error.
5. Start a fresh session and disconnect the earbuds. Verify the app stops. Speak after disconnection and check that the count stays fixed. A start with no connected headset should also fail. Do not rely on the app in shared spaces until routing is tested.
6. Tap **Get one-time code**, remember the eight digits, then **Open Laborer Box**. On this phone, allow the browser's local network prompt if shown and enter the code in **Phone sessions**. Compare the numbers. If the panel is missing, reload the website to update its offline copy. A blocked browser connection does not affect local sessions.

For a battery trial, run for 30 minutes with the screen off and phone unplugged. Record the battery percentage point change. Compare to an idle control with the same headset and similar conditions. The change covers all phone activity. A negative change means the battery level fell.

## Limits and privacy

- AudioRecord feeds 100 ms frames into sherpa-onnx. The app checks the Bluetooth route, discards warm-up samples, and stops on a detected route change. Android controls physical routing. Route detection can lag. An active microphone foreground service, ongoing notification and time-limited wake lock support screen-off capture. Calls, other apps and Android can interrupt it.
- Transient recognition segments end at pauses or 20 seconds. Stopping discards unfinished speech. The app does not log, display or write audio or transcripts. It clears its input array, resets the recognizer and releases native objects. Managed strings and native buffers can remain in RAM until reclaimed. This is no guarantee against a compromised device, external recording or memory inspection.
- SQLite holds up to 30 sessions in private app storage with backup rules disabled for these records. The only fields are a local row number, start time rounded down to 15 minutes, elapsed seconds, nonempty recognition segments, three cue counts and battery drop. Clear history deletes rows without guaranteeing forensic erasure. Times and counts can reveal activity.
- Cue patterns cover commitments, reminders and ideas. They can overlap, mishear words or count someone else. No speaker identification, task text, scheduling, cloud sync or automatic AI inference. Test this capture stage before adding inference.
- The Internet permission supports a temporary HTTP socket on 127.0.0.1:38641 only. No outbound data connection is implemented by the Android app. GET /v1/sessions requires the expected Host, the GitHub Pages origin and an eight-digit bearer code. The origin is shared by other sites on that Pages host. Codes expire after one read, five failed attempts, cancellation or about two minutes. Local apps can spoof HTTP headers, so keep the code private. The website displays counts in memory. Closing the panel clears the view. No listener exists by default.
- Pilot builds are test-signed. A different signing key requires uninstalling first, which removes local counts. Keep build/signing.p12 private if maintaining your own builds.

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
