# skiibox

Scheduled "live TV" channels from a Jellyfin library. The scheduler server builds each channel's
timeline; TV clients direct-play from Jellyfin and stitch programmes, ads and idents themselves.
The server never transcodes or encodes video.

```
server/   scheduler, API and Dockerfile
admin/    admin web UI (served by the server)
shared/   types shared by server, admin and clients
clients/  TV and web clients (web/ is the browser player and TV interface, webos/ the LG app,
          androidtv/ the Fire TV and Google TV app)
```

## Run it

1. In Jellyfin, go to **Dashboard > API Keys** and create a key called `skiibox`.
2. On the Docker machine, clone this repo, then:

   ```sh
   echo "JELLYFIN_API_KEY=<the key>" > .env
   docker compose up -d --build
   ```

3. Open `http://<docker-machine-ip>:8080` and sign in with a Jellyfin **admin** account.
4. In **Settings**, pick the ads library. Tag ads in Jellyfin (for example `Kids`, `Adult`);
   each tag becomes an ad category.

5. Watch channels in a browser at `http://<docker-machine-ip>:8080/watch` (any Jellyfin user).
   It direct-plays from Jellyfin and asks Jellyfin to transcode only when the browser can't play a file.
6. On an LG TV, install the webOS app: see `clients/webos/README.md`.
   On a Fire TV or Google TV: see `clients/androidtv/README.md`.
7. Phone remote: on the TV press Back, choose **Phone remote**, and scan the QR code with a phone
   on the same Wi-Fi (or open `http://<docker-machine-ip>:8080/remote` and type the code).
8. Several people on one TV: press Back, choose **Switch profile**, then **Add person**. Each person signs in
   once per TV. An optional PIN is under **Settings** on the TV and applies to that TV only.
9. SKIIFAX: press the yellow button on live TV (or press Back and choose **SKIIFAX**) for news, sport and weather.
   Type a page number, or use Up, Down and OK. Back returns to the picture.
   Each person picks their forecast town under **Settings** on the TV. The server gets the pages from
   BBC RSS feeds, Open-Meteo and ESPN while someone is reading, so it needs internet access.

Settings, schedules, logos and idents are kept in `./data`.

| Variable | Default | |
| --- | --- | --- |
| `JELLYFIN_URL` | (required) | Jellyfin base URL |
| `JELLYFIN_API_KEY` | (required) | Used to read the library when building schedules |
| `TZ` | system | Time zone for time slots, marathons, weekly blocks and "per day" limits |
| `PORT` | `8080` | |
| `DATA_DIR` | `/data` | |

## Client API

Sign in with `POST /api/auth/login` `{ username, password, deviceId }` (Jellyfin credentials, plus an id
the client makes up once and keeps, so sign-ins on different devices don't replace each other). The returned
token is the user's Jellyfin access token: send it as `Authorization: Bearer <token>` here, and use
it to stream from Jellyfin directly.

| Endpoint | |
| --- | --- |
| `GET /api/channels` | Channel list |
| `GET /api/channels/:id/now?at=` | Current item (or the item at `at`, for viewers paused or skipping ahead), offset into it (ms) and the next items |
| `GET /api/themes` | Theme presets, designer themes and the default |
| `GET /api/skiifax` | Every SKIIFAX page, laid out on a 40×25 grid, with the viewer's own forecast |
| `GET /api/towns?q=` | Towns by name, for the viewer's `weatherTown` |
| `GET`/`PUT /api/me/prefs` | The viewer's own settings |
| `GET /api/channels/:id/schedule?from=&to=&kinds=` | Timeline between two epoch-ms times |
| `GET /api/guide?from=&to=` | Programmes for every channel (EPG) |

Timeline items have a `kind`: `programme` and `ad` carry a `jellyfinId` to direct-play; `ident`
carries a `mediaUrl` on this server; `bumper`, `standby` and `offline` are drawn by the client. Times are
wall-clock epoch milliseconds, so every client tuned to a channel lands at the same point.

## Develop

```sh
npm install
npm test            # engine and API tests against a mock Jellyfin
npm run typecheck
JELLYFIN_URL=... JELLYFIN_API_KEY=... npm run dev -w server   # API on :8080
npm run dev -w admin                                          # admin UI with hot reload
npm run dev -w clients/web                                    # web player with hot reload
```
