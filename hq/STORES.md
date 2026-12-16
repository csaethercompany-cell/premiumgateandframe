# Liquid HQ in the app stores

Store ID on both stores: `com.csaethervision.liquidhq` (cannot change after the first upload).

## Google Play (`android/`)

A Trusted Web Activity made with Bubblewrap 1.28: it opens the Liquid HQ relay full screen in Chrome, so the
phone app, its updates and its alerts (Web Push) are exactly the web app in `public/`. No store review is
needed for screen changes.

- The address comes from the repository variable `LIQUID_HQ_HOST`, or else from Cloudflare (`liquid-hq.<subdomain>.workers.dev`).
- The upload key is made once by the workflow when the secret `ANDROID_KEY_PASSWORD` exists and is committed
  as `android/upload-key.p12`, locked with that password. If the password is lost, ask Google Play support to
  reset the upload key (Play App Signing keeps the real app key).
- The relay proves the app belongs to it at `/.well-known/assetlinks.json`: package `ANDROID_PACKAGE`, and the
  fingerprints in `ANDROID_CERTS` (wrangler.toml, for Play's app signing key) plus the upload key's (added at deploy).
  Without a matching fingerprint the app still works but shows an address bar.

## App Store (`iphone/`)

Capacitor 9 (Swift Package Manager). `npm run sync` copies `public/` (without the service worker) into the app.
Inside the app the relay's address comes from the phone link and is kept as `link.o`; the relay answers
`capacitor://localhost` with CORS. Links reach the app by `liquidhq://open?h=<host>#p=...` (the
"Open in the app" button on iPhone Safari), by pasting, and later by universal links once `APPLE_APP_ID` is set.

Lock screen alerts are not in the iPhone app yet: WKWebView has no Web Push. Next step is APNs with a
Notification Service Extension that opens the sealed alert on the phone.

## Workflow

`.github/workflows/liquid-hq-apps.yml`: Play `.aab` and `.apk` on every push to `hq/`; the iPhone build check, and
the TestFlight upload once `APPLE_TEAM_ID`, `APPSTORE_KEY_ID`, `APPSTORE_ISSUER_ID`, `APPSTORE_API_KEY_P8` exist,
on "Run workflow" only (Mac minutes count 10 times).
