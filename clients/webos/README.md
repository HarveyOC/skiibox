# skiibox for LG webOS

`app/` is a small launcher. It asks for your skiibox server address once, then opens the TV interface that skiibox serves at `/tv`. The TV screens update whenever you update the Docker image, so you only sideload this app once (plus Developer Mode renewals).

Remote: Down or CH+ goes to the next channel number, Up or CH− to the previous, OK pauses and plays, Left and Right rewind and fast forward (once the channel banner has gone), holding OK or pressing GUIDE opens the guide, number keys jump to a channel, Back closes the guide or asks to exit. Playback buttons work too, on remotes that have them. On the launcher's "Connecting…" screen, press OK to change the server address.

## 1. Let the TV reach skiibox (Windows + Docker Desktop)

1. Find your PC's LAN address: run `ipconfig` and note the IPv4 address (for example `192.168.1.20`).
2. Allow port 8080 through Windows Firewall. In PowerShell **as administrator**:
   ```powershell
   New-NetFirewallRule -DisplayName "skiibox" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow
   ```
3. Check from your phone on the same Wi-Fi: `http://192.168.1.20:8080/tv` should show the sign-in screen.

## 2. Turn on Developer Mode on the TV

1. Create a free account at [webostv.developer.lge.com](https://webostv.developer.lge.com) (top-right "Sign in" > create account).
2. On the TV, open the LG Content Store, search **Developer Mode** and install it.
3. Open Developer Mode, sign in with that account, and switch **Dev Mode Status** on. The TV restarts.
4. Open Developer Mode again and switch **Key Server** on. Note the TV's **IP address** and the **passphrase** shown on screen.

The Developer Mode session lasts 1,000 hours (LG raised it from 50). When it runs out, the TV removes sideloaded apps. Extend it from the Developer Mode app, or set up the automatic renewal in step 6.

## 3. Install the webOS CLI on Windows

Install [Node.js LTS](https://nodejs.org), then in a terminal:

```powershell
npm install -g @webos-tools/cli
```

## 4. Pair the PC with the TV

Replace the IP with your TV's:

```powershell
ares-setup-device -a tv -i "username=prisoner" -i "host=192.168.1.50" -i "port=9922"
```

Then fetch the key (enter the passphrase from the Developer Mode app when asked):

```powershell
ares-novacom --device tv --getkey
```

## 5. Package, install and launch

From the repo root:

```powershell
ares-package clients\webos\app
ares-install --device tv com.skiibox.tv_0.1.0_all.ipk
ares-launch --device tv com.skiibox.tv
```

skiibox then appears in the TV's app list. On first launch, type your server address (for example `192.168.1.20:8080`; `http://` and port 8080 are added if you leave them out), then sign in with your Jellyfin username and password.

## 6. Renew Developer Mode automatically (optional)

`tools\extend-devmode.ps1` runs LG's extend command (`ares-launch com.palmdts.devmode -p extend=true`) about once a week, whenever the TV is on. The Developer Mode app shows for a few seconds and then closes. It needs steps 3 and 4 done on this PC.

In PowerShell (no admin needed), from the repo root:

```powershell
$script = (Resolve-Path clients\webos\tools\extend-devmode.ps1).Path
$action = New-ScheduledTaskAction -Execute powershell.exe -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Hours 1)
Register-ScheduledTask -TaskName "skiibox Dev Mode renew" -Action $action -Trigger $trigger
```

To test it now: `Start-ScheduledTask "skiibox Dev Mode renew"`, then check `%LOCALAPPDATA%\skiibox\devmode-extend.log`. The PC has to be on now and then for this to work; with 1,000 hours there are about six weeks of slack.

## Store release

`appinfo.json` declares `"requiredACG": []`. The launcher and the TV interface call no webOS (Luna) system APIs, so they need no ACG permissions. Add groups there if that changes.

## Troubleshooting

- **"Couldn't reach …"**: check the firewall rule and that Docker Desktop is running. The address must be the PC's LAN IP, not `localhost`.
- **`ares-install` fails with authentication errors**: Key Server must be on in the Developer Mode app; run `ares-novacom --device tv --getkey` again.
- **A programme says "This can't play right now"**: neither direct play nor the Jellyfin transcode fallback worked. Check the Jellyfin dashboard for transcoding errors.
- **Debugging**: `ares-inspect --device tv --app com.skiibox.tv --open` opens Chrome DevTools for the app.
