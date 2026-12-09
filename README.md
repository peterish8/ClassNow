# ClassNow

Your weekly class timetable on Android: import a photo, screenshot or PDF, check it day by day, and get an ongoing notification for the current and next class.

## Layout

| Path | What it is | Runs on |
| --- | --- | --- |
| `apps/mobile` | Expo / React Native Android app with on-device PaddleOCR | Android |
| `apps/web` | Website: send a timetable photo or PDF from a laptop to the phone | Vercel, https://classnow-web.vercel.app |
| `services/cloud` | Cloudflare Worker: cloud timetable reader (Gemini → OpenRouter → Groq), phone links and the laptop → phone inbox | Cloudflare, `classnow-cloud` |

Each folder keeps its own `package.json` and `node_modules`. React Native autolinking is not workspace-hoisted on purpose.

## Common commands (from the repo root)

```sh
npm run install:all      # install mobile + cloud dependencies
npm run check            # typecheck and test mobile, typecheck cloud
npm run mobile:apk       # build the release APK
npm run cloud:deploy     # deploy the Worker
npm run web:deploy       # deploy the website to Vercel
```

## Secrets

Nothing secret is committed.

- Provider keys and `APP_TOKEN` live only in the Worker: `cd services/cloud && npx wrangler secret put <NAME>`.
- The app reads its Worker URL and `APP_TOKEN` at build time from `apps/mobile/.env` (git-ignored):
  `EXPO_PUBLIC_CLOUD_EXTRACT_URL` and `EXPO_PUBLIC_CLOUD_APP_TOKEN`.

## Laptop ↔ phone

The phone makes one private 12-character code (Settings → Use on a laptop) and registers it with the Worker. Enter it once on the website and that browser stays linked. Timetables sent from the website wait in the Worker's KV inbox for 7 days and open in review the next time the app is opened. "New code" on the phone unlinks every browser.

App details: [apps/mobile/README.md](apps/mobile/README.md). Worker details: [services/cloud/README.md](services/cloud/README.md).
