# skiibox for Fire TV

`app/` is a small Android launcher, the same idea as the webOS app. It asks for your skiibox server address once (the same page as webOS), then opens the TV interface that skiibox serves at `/tv`. The TV screens update with the Docker image, so you only install the APK once.

Remote: Up/Down change channel, Select pauses and plays, Left/Right (once the channel banner has gone) or the playback buttons rewind and fast forward, holding Select opens the guide, Back closes the guide or asks to exit. The Menu (☰) button also opens the guide, and remotes with Guide or CH+/CH− buttons work too. On the "Connecting…" screen, press Select to change the server address.

Playback: Fire TV tries direct play first. If the file won't play in Fire TV's built-in browser engine (common with MKV files or AC3/DTS audio), it asks Jellyfin for a transcode instead, like the web player.

## 1. Let the Fire TV reach skiibox

Same as webOS step 1: allow port 8080 through Windows Firewall and use the PC's LAN address (for example `192.168.1.20:8080`), not `localhost`.

## 2. Allow sideloading on the Fire TV

1. **Settings > My Fire TV > About**: select your device name (the first line) 7 times until it says you're a developer.
2. **Settings > My Fire TV > Developer options**: turn on **ADB debugging**.
3. Note the Fire TV's IP address under **Settings > My Fire TV > About > Network**.

## 3. Install the APK

Use the prebuilt `skiibox-firetv.apk`. Either way works:

**From the PC (ADB).** Install Google's [Platform Tools](https://developer.android.com/tools/releases/platform-tools), then in a terminal in that folder:

```powershell
.\adb connect 192.168.1.60
.\adb install -r path\to\skiibox-firetv.apk
```

Accept the "Allow USB debugging?" prompt on the TV the first time, then run `adb install` again.

**From the TV (Downloader app).** Put the APK somewhere the TV can download it (for example in `clients/web/public` so skiibox serves it, or any web link), install **Downloader** from the Amazon Appstore, allow it under **Developer options > Install unknown apps**, and open the link in Downloader.

skiibox then appears under **Your Apps & Channels** (hold the Home button > Apps). On first launch type your server address, then sign in with your Jellyfin username and password.

## Building the APK yourself

You only need this after changing `app/`. On Linux (or WSL):

```bash
sudo apt install aapt dalvik-exchange zipalign apksigner openjdk-17-jdk
ANDROID_JAR=/path/to/android-34/android.jar clients/firetv/build.sh
```

`android.jar` comes from the Android SDK (`platforms/android-34`). The script signs with `clients/firetv/skiibox.keystore` (password `skiibox`) and creates it if missing. Keep that file: an update signed with a different key has to be uninstalled first.

## Troubleshooting

- **"Couldn't reach …"**: check the firewall rule and that Docker Desktop is running.
- **A programme says "This can't play right now"**: neither direct play nor the Jellyfin transcode worked. Check the Jellyfin dashboard for transcoding errors.
