#!/usr/bin/env bash
# Builds clients/androidtv/skiibox-androidtv.apk without Android Studio.
# Needs: JDK 17+, aapt, dalvik-exchange (dx), zipalign, apksigner
#   (Debian/Ubuntu: apt install aapt dalvik-exchange zipalign apksigner)
# and an Android platform jar (API 34): ANDROID_JAR=/path/to/android.jar.
# Signs with KEYSTORE (default: androidtv/skiibox.keystore, created if missing). Keep that file:
# an update must be signed with the same key, or the TV makes you uninstall first.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/app"
out="$here/build"
: "${ANDROID_JAR:?set ANDROID_JAR to an API 34 android.jar}"
KEYSTORE="${KEYSTORE:-$here/skiibox.keystore}"
STOREPASS="${STOREPASS:-skiibox}"

rm -rf "$out" && mkdir -p "$out/assets" "$out/classes" "$out/gen"
# The launcher page is shared with the webOS app.
cp "$here/../webos/app/index.html" "$out/assets/index.html"

aapt package -f -M "$app/AndroidManifest.xml" -S "$app/res" -A "$out/assets" \
  -I "$ANDROID_JAR" -J "$out/gen" -F "$out/unsigned.apk"
javac --release 8 -nowarn -classpath "$ANDROID_JAR" -d "$out/classes" \
  $(find "$app/src" "$out/gen" -name '*.java')
dalvik-exchange --dex --min-sdk-version=22 --output="$out/classes.dex" "$out/classes"
(cd "$out" && aapt add unsigned.apk classes.dex >/dev/null)
zipalign -f 4 "$out/unsigned.apk" "$out/aligned.apk"

if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$STOREPASS" -keypass "$STOREPASS" \
    -alias skiibox -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=skiibox" >/dev/null
fi
apksigner sign --ks "$KEYSTORE" --ks-pass "pass:$STOREPASS" --ks-key-alias skiibox \
  --out "$here/skiibox-androidtv.apk" "$out/aligned.apk"
apksigner verify "$here/skiibox-androidtv.apk"
echo "Built $here/skiibox-androidtv.apk"
