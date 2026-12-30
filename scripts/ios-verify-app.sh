#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: scripts/ios-verify-app.sh <path/to/App.app>" >&2
}

if [ $# -ne 1 ] || [ ! -d "$1" ]; then
  usage
  exit 1
fi

APP="$1"
INFO="$APP/Info.plist"
CAP_CONFIG="$APP/capacitor.config.json"
SHARE_INFO="$APP/PlugIns/ShareExtension.appex/Info.plist"
failures=0

fail() {
  echo "error: $1" >&2
  failures=$((failures + 1))
}

# A missing key prints nothing and returns success, so the comparison that
# follows reports it as a mismatch instead of aborting the whole check.
plist_value() {
  plutil -extract "$1" raw -o - "${2:-$INFO}" 2>/dev/null || return 0
}

[ "$(plist_value CFBundleIdentifier)" = "ai.dividimos.app" ] \
  || fail "CFBundleIdentifier is '$(plist_value CFBundleIdentifier)', expected ai.dividimos.app."
# The sign-in sheet ("… Wants to Use accounts.google.com to Sign In") shows
# CFBundleName, not the display name.
for key in CFBundleDisplayName CFBundleName; do
  [ "$(plist_value "$key")" = "Dividimos" ] \
    || fail "$key is '$(plist_value "$key")', expected Dividimos."
done

[ "$(plist_value MinimumOSVersion)" = "18.4" ] \
  || fail "MinimumOSVersion is '$(plist_value MinimumOSVersion)', expected 18.4; older iPhones cannot open encrypted accounts."

# The share extension puts the app in the share menu. App Store Connect rejects
# a build whose extension has other version numbers.
if [ ! -f "$SHARE_INFO" ]; then
  fail "PlugIns/ShareExtension.appex is missing; Dividimos would not be in the share menu."
else
  [ "$(plist_value CFBundleIdentifier "$SHARE_INFO")" = "ai.dividimos.app.share" ] \
    || fail "the share extension's CFBundleIdentifier is '$(plist_value CFBundleIdentifier "$SHARE_INFO")', expected ai.dividimos.app.share."
  [ "$(plist_value CFBundleDisplayName "$SHARE_INFO")" = "Dividimos" ] \
    || fail "the share menu would show '$(plist_value CFBundleDisplayName "$SHARE_INFO")', expected Dividimos."
  [ "$(plist_value NSExtension.NSExtensionPointIdentifier "$SHARE_INFO")" = "com.apple.share-services" ] \
    || fail "ShareExtension.appex is not a share extension."
  [ "$(plist_value NSExtension.NSExtensionPrincipalClass "$SHARE_INFO")" = "ShareExtension.ShareViewController" ] \
    || fail "the share extension opens '$(plist_value NSExtension.NSExtensionPrincipalClass "$SHARE_INFO")', expected ShareExtension.ShareViewController."
  [ "$(plist_value MinimumOSVersion "$SHARE_INFO")" = "18.4" ] \
    || fail "the share extension's MinimumOSVersion is '$(plist_value MinimumOSVersion "$SHARE_INFO")', expected 18.4."
  for key in CFBundleShortVersionString CFBundleVersion; do
    [ "$(plist_value "$key" "$SHARE_INFO")" = "$(plist_value "$key")" ] \
      || fail "$key is '$(plist_value "$key" "$SHARE_INFO")' in the share extension and '$(plist_value "$key")' in the app."
  done
fi

if plutil -extract NSAppTransportSecurity xml1 -o - "$INFO" >/dev/null 2>&1; then
  fail "Info.plist declares NSAppTransportSecurity; the app only loads https://www.dividimos.ai."
fi

for key in NSContactsUsageDescription NSLocationWhenInUseUsageDescription NSLocationAlwaysAndWhenInUseUsageDescription NSUserTrackingUsageDescription; do
  if [ -n "$(plist_value "$key")" ]; then
    fail "Info.plist declares $key, but no iOS feature requests that permission."
  fi
done

# @capacitor/camera rejects every getPhoto unless all three camera and photo
# keys exist, and iOS kills the app when the microphone or speech recognizer
# starts without its key.
for key in NSCameraUsageDescription NSPhotoLibraryUsageDescription NSPhotoLibraryAddUsageDescription NSMicrophoneUsageDescription NSSpeechRecognitionUsageDescription; do
  if [ -z "$(plist_value "$key")" ]; then
    fail "Info.plist is missing $key, which a shipped feature needs."
  fi
done

if [ ! -f "$CAP_CONFIG" ]; then
  fail "$CAP_CONFIG is missing; run 'npx cap sync ios' before building."
else
  node - "$CAP_CONFIG" <<'NODE' || failures=$((failures + 1))
const fs = require("node:fs");
const path = require("node:path");
const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const problems = [];
const startPath = config.server?.appStartPath ?? "";
if (!fs.existsSync(path.join(path.dirname(process.argv[2]), "public", startPath))) {
  problems.push(`server.appStartPath is ${JSON.stringify(startPath)}, but public${startPath} is not in the bundle; the app would quit at launch.`);
}
if (config.server?.url !== "https://www.dividimos.ai") {
  problems.push(`server.url is ${JSON.stringify(config.server?.url)}; a dev sync was packaged.`);
}
if (config.server?.cleartext === true) problems.push("server.cleartext is true.");
if (config.server?.errorPath !== "offline.html") {
  problems.push(`server.errorPath is ${JSON.stringify(config.server?.errorPath)}, expected offline.html.`);
}
if (config.ios?.webContentsDebuggingEnabled === true) {
  problems.push("ios.webContentsDebuggingEnabled is true.");
}
for (const problem of problems) console.error(`error: capacitor.config.json ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
NODE
fi

[ -f "$APP/public/offline.html" ] || fail "public/offline.html is missing from the bundle."

if [ -d "$APP/Frameworks" ]; then
  for forbidden in FBSDKCoreKit FBSDKLoginKit FacebookCore FacebookLogin CapacitorCommunityContacts; do
    if [ -e "$APP/Frameworks/$forbidden.framework" ]; then
      fail "$forbidden.framework is embedded; it is disabled for iOS."
    fi
  done
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures release configuration problem(s) in $APP." >&2
  exit 1
fi
echo "Release configuration OK: $APP"
