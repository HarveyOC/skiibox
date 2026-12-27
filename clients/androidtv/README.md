# skiibox for Fire TV and Google TV

One app for both. `app/` is a small Android launcher, the same idea as the webOS app. It asks for your skiibox server address once (the same page as webOS), then opens the TV interface that skiibox serves at `/tv`. The TV screens update with the Docker image, so you only reinstall the APK when the launcher itself changes.

Remote: Up/Down change channel, OK pauses and plays, Left/Right (once the channel banner has gone) or the playback buttons rewind and fast forward, and holding OK opens the guide. In the guide, press Up from the top channel to reach the categories. Back closes the guide, or opens a menu with Info, Subtitles, Favourite, SKIIFAX, Settings and Exit, because these remotes have no colour buttons. If yours has Menu (☰), Guide, Info, CH+/CH− or colour buttons, they work too. On the "Connecting…" screen, press OK to change the server address.

Playback: skiibox tries direct play first. If the file won't play in the device's built-in browser engine (common with MKV files or AC3/DTS audio), it asks Jellyfin for a transcode instead, like the web player.

## 1. Let the TV reach skiibox

Same as webOS step 1: allow port 8080 through Windows Firewall and use the PC's LAN address (for example `192.168.1.20:8080`), not `localhost`.

## 2. Turn on debugging

**Google TV** (Chromecast with Google TV, Google TV Streamer, TVs with Google TV)

1. **Settings > System > About**: select **Android TV OS build** 7 times until it says you're a developer.
2. **Settings > System > Developer options**: turn on **USB debugging** and, if it's listed, **Wireless debugging**.
3. Open **Wireless debugging** and note the IP address and port, for example `192.168.1.60:37123`. The port changes, so check it each time. If your device has no Wireless debugging, use its IP address from the network settings with port `5555`.

**Fire TV**

1. **Settings > My Fire TV > About**: select your device name (the first line) 7 times until it says you're a developer.
2. **Settings > My Fire TV > Developer options**: turn on **ADB debugging**.
3. Note the IP address under **Settings > My Fire TV > About > Network**. The port is `5555`.

## 3. Install the APK

Install Google's [Platform Tools](https://developer.android.com/tools/releases/platform-tools) on the PC, then in a terminal in that folder, with your address and port:

```powershell
.\adb connect 192.168.1.60:5555
.\adb install -r path\to\skiibox-androidtv.apk
```

Accept the debugging prompt on the TV the first time, then run `adb install` again.

If Google TV refuses the connection, choose **Pair device with pairing code** under **Wireless debugging**, run `.\adb pair` with the address and port shown there, type the code, then run `adb connect` again with the address and port from the main Wireless debugging screen.

You can also install from the TV with the **Downloader** app, if you put the APK at a web link the TV can open. Allow Downloader to install unknown apps first.

skiibox then appears with your other apps (on Fire TV, hold Home > Apps). On first launch press OK on the box to open the keyboard and type your server address, then sign in with your Jellyfin username and password.

An earlier `skiibox-firetv.apk` updates in place and keeps its server address and sign-ins.

## Building the APK yourself

You only need this after changing `app/`. On Linux (or WSL):

```bash
sudo apt install aapt dalvik-exchange zipalign apksigner openjdk-17-jdk
ANDROID_JAR=/path/to/android-34/android.jar clients/androidtv/build.sh
```

`android.jar` comes from the Android SDK (`platforms/android-34`). The script signs with `clients/androidtv/skiibox.keystore` (password `skiibox`) and creates it if missing. Keep that file: an update signed with a different key has to be uninstalled first.

## Troubleshooting

- **"Couldn't reach …"**: check the firewall rule and that Docker Desktop is running.
- **A programme says "This can't play right now"**: neither direct play nor the Jellyfin transcode worked. Check the Jellyfin dashboard for transcoding errors.
