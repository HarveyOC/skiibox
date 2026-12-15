TV and web clients go here (webOS first, then Fire TV, Google TV and the web player).

- `web/`: browser player at `/watch`, and the TV interface at `/tv` (`src/tv/`, remote-key navigation and guide). `src/player.ts` is shared by both.
- `webos/`: LG webOS launcher app and sideload instructions.
- `firetv/`: Fire TV (Android) launcher app, build script and sideload instructions.
