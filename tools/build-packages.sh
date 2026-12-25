#!/usr/bin/env bash
# Universal AI Laboratory — package builder (run on the Linux build VM).
# Produces: release/win-unpacked/ + NSIS installer, release/*.apk,
# release/web-bundle-manifest.json (SHA-256 of every bundled web file,
# identical across both packages and the tested web build).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
REL="$ROOT/release"
mkdir -p "$REL"

# --- 1. Stage the web bundle (exactly the tested app files) ---
STAGE="$REL/web-stage"
rm -rf "$STAGE"; mkdir -p "$STAGE"
for f in index.html companion.html manifest.webmanifest sw.js; do cp "$f" "$STAGE/"; done
cp -r src icons examples "$STAGE/"
# Packaged builds bundle the MediaPipe/Three runtime locally (vendor/) so
# hand-tracking and the 3D bench work offline with no first-load download.
# The staged importmap points Three.js at the local copy; the repo/web
# build keeps the CDN importmap.
if [ -d vendor ]; then
  cp -r vendor "$STAGE/"
  python3 - <<'PY'
import pathlib
p = pathlib.Path("release/web-stage/index.html")
html = p.read_text()
html = html.replace("https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js", "./vendor/three.module.js")
html = html.replace("https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/", "./vendor/addons/")
p.write_text(html)
print("staged importmap -> local vendor")
PY
fi
node -e "
const fs=require('fs'),crypto=require('crypto'),path=require('path');
const root='$STAGE'; const out={};
const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name); if(e.isDirectory()) walk(p); else out[path.relative(root,p).split(path.sep).join('/')]=crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');}};
walk(root);
fs.writeFileSync('$REL/web-bundle-manifest.json', JSON.stringify({generated:new Date().toISOString(), files:out}, null, 2));
console.log('web bundle files:', Object.keys(out).length);
"

# --- 2. Windows: Electron win32 folder + NSIS installer ---
if [ "${SKIP_WIN:-0}" != "1" ]; then
ELECTRON_ZIP=$(ls ~/.cache/electron/*/electron-v45.5.0-win32-x64.zip | head -1 || true)
echo "electron zip: $ELECTRON_ZIP"
WIN="$REL/win-unpacked"
rm -rf "$WIN"; mkdir -p "$WIN"
unzip -q "$ELECTRON_ZIP" -d "$WIN"
rm -rf "$WIN/resources/default_app.asar"
mkdir -p "$WIN/resources/app/web"
cp electron/main.cjs electron/package.json "$WIN/resources/app/"
cp -r "$STAGE/." "$WIN/resources/app/web/"
mv "$WIN/electron.exe" "$WIN/Universal AI Laboratory.exe"
LONGEST=$(find "$WIN" -type f | awk '{ print length, $0 }' | sort -nr | head -1)
echo "win-unpacked files: $(find "$WIN" -type f | wc -l), longest path: $LONGEST"
if [ ! -e /usr/share/nsis ]; then ln -sfn "$HOME/workspace/.tools/nsis-pkg/extracted/usr/share/nsis" /usr/share/nsis; fi
(cd electron && makensis -V2 installer.nsi)
echo "installer: $(stat -c %s "$REL/Universal AI Laboratory Setup 1.0.5.exe") bytes"
sha256sum "$REL/Universal AI Laboratory Setup 1.0.5.exe"
fi

# --- 3. Android: manual aapt2/javac/d8/zipalign/apksigner pipeline ---
SDK="$HOME/Android/Sdk"; BT="$SDK/build-tools/35.0.0"; AJAR="$SDK/platforms/android-36/android.jar"
export JAVA_HOME="$HOME/jdk17/jdk-17.0.20.1+1" PATH="$HOME/jdk17/jdk-17.0.20.1+1/bin:$PATH"
WORK="$REL/apk-work"; rm -rf "$WORK"; mkdir -p "$WORK/classes" "$WORK/dex" "$WORK/assets" "$WORK/res-compiled"
cp -r "$STAGE/." "$WORK/assets/"
# v1.0.1: platform-only WebView shell (no AndroidX), real launcher icon,
# crash reporter, bundled vendor runtime.
"$BT/aapt2" compile --dir android-manual/res -o "$WORK/res-compiled/res.zip"
"$BT/aapt2" link -o "$WORK/base.apk" -I "$AJAR" \
  --manifest android-manual/AndroidManifest.xml \
  -R "$WORK/res-compiled/res.zip" \
  -A "$WORK/assets" --min-sdk-version 26 --target-sdk-version 36 \
  --version-code 6 --version-name 1.0.5
javac -encoding UTF-8 --release 17 -cp "$AJAR" -d "$WORK/classes" android-manual/MainActivity.java
(cd "$WORK/classes" && jar cf "$WORK/appclasses.jar" .)
"$BT/d8" --lib "$AJAR" --min-api 26 --output "$WORK/dex" "$WORK/appclasses.jar"
cp "$WORK/base.apk" "$WORK/withdex.apk"
(cd "$WORK/dex" && zip -q "$WORK/withdex.apk" classes.dex)
"$BT/zipalign" -f 4 "$WORK/withdex.apk" "$WORK/aligned.apk"
APK="$REL/Universal-AI-Laboratory-1.0.5.apk"
"$BT/apksigner" sign --ks "$HOME/workspace/.tools/apk-build/debug.keystore" \
  --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey \
  --out "$APK" "$WORK/aligned.apk"
"$BT/apksigner" verify --verbose "$APK" | head -4
"$BT/aapt2" dump badging "$APK" | grep -E "package:|application-label|launchable-activity|uses-permission" | head -12
echo "apk: $(stat -c %s "$APK") bytes"
sha256sum "$APK"
echo "BUILD PACKAGES DONE"
