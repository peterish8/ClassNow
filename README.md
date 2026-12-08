# ClassNow

ClassNow is an Android timetable scanner and class reminder. It reads a screenshot or camera photo, shows the extracted week for review, and saves the confirmed timetable on the device.

## Use ClassNow

- Choose **Import timetable** to open the image picker. To use the camera, select **Take timetable photo** in Settings.
- Review each day. Highlighted entries need confirmation. Open an entry to see its source cell, rescan it, or correct the subject, faculty, date and time.
- Save the timetable, then allow notifications and exact alarms for class reminders.
- Select **Settings → Updates → Check for updates** to check for a newer build. **Download update** opens the APK download directly. Open the downloaded file to confirm installation in Android.

The scanner works offline. Updates use the network only when you check for or download one. Timetable images and schedules stay on the device.

## Build

Use Node.js 22, a supported JDK, and Android SDK platform and build tools 36. The app targets arm64 devices on Android 8 and newer.

```sh
npm ci
npm run typecheck
npm run prepare:ocr
npm run prebuild:android
npm run android
```

`prepare:ocr` verifies pinned SHA-256 hashes for the PaddleOCR v6 detection and recognition models. Model downloads happen at build time. The Expo module bundles both models and runs them with ONNX Runtime.

For an installable release, set `CLASSNOW_RELEASE_KEYSTORE` to the release key path and `CLASSNOW_RELEASE_PASSWORD` in the build environment, then run `npm run apk`. The default key alias is `classnow-release`. The signed APK is `dist/ClassNow.apk`. Without signing credentials the script writes `dist/ClassNow-debug-signed.apk` for local testing.

Increment the Android version code and app version for each release. Use the same signing key, and publish the signed APK as `ClassNow.apk` under a GitHub release tagged `vMAJOR.MINOR.PATCH` in `peterish8/ClassNow`. Settings checks the latest stable release and offers it only when its version is newer.

## Verify

- `npm test` checks the real Week 19 OCR capture, including all 30 entries, merged periods, gaps, and the corrections offered for review. The exact wording assertions use the confirmed labels.
- In `android/`, run `gradlew :classnow-native:connectedDebugAndroidTest` with a compatible Android emulator or device. The Week 19 test runs on-device inference and layout reconstruction on the real image.
- For release testing, import the fixture through the installed app with airplane mode enabled. Check review, save, and reminders. Restore network access to exercise the Updates section.

The native pipeline lives in `modules/classnow-native/android/src/main/java/expo/modules/classnow/`. TypeScript parses and validates scan documents in `src/timetable/`. Saved weeks retain the existing schedule format. The native scheduler handles alerts while the app is closed.

### Scanner measurements

The Week 19 emulator capture used Small with grayscale contrast normalization. Both Tiny and Small produced usable text, but Small read several text fragments and faculty names more accurately on this fixture. The selected Small run took 3.59 seconds through the native pipeline on the emulator. It generated 28 timed entries and two day statuses. Seven subject or faculty labels and one contradictory year required review. These measurements cover one fixture and do not establish performance on a physical phone or accuracy on other timetables.

### v2.2.0

Bundled PaddleOCR is the sole image scanner; AICore/Gemini Nano is no longer required or included. Abbreviated dates, multiple explicitly timed sessions per cell, shared rooms, and break/lunch rows are supported. Layout fallback reuses OCR tokens and runs only when geometry or anchors are weak. Uncertain readings require review. Android 8+ arm64 remains the target; physical-device latency and accuracy must be verified before publishing a release.
