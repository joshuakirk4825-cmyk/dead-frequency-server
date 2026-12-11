# Dead Frequency server

This small program runs the online games for Dead Frequency. It has no dependencies: it only needs Node.js 18 or newer.

## Put it online (Render, free tier)

1. Make a free GitHub account and create a new repository. Upload `server.js`, `package.json` and this `README.md` to it.
2. Make a free account at render.com and choose **New → Web Service**, then pick that repository.
3. Settings:
   - Runtime: **Node**
   - Build command: leave empty (or `npm install`)
   - Start command: `node server.js`
   - Instance type: **Free**
4. Click **Create Web Service** and wait until it says *Live*. Render gives you an address like `https://dead-frequency.onrender.com`.
   Open it in a browser: you should see "Dead Frequency relay is running."
5. In the game's `index.html`, near the top, put that address in the server line, starting with `wss://` instead of `https://`:

   ```
   window.DF_SERVER='wss://dead-frequency.onrender.com';
   ```

6. Upload the updated `index.html` (and `three.min.js`) to CrazyGames again.

Free Render servers go to sleep after about 15 minutes with nobody online. The first player after that waits up to a minute while it wakes; the game keeps retrying on its own. A paid instance (about $7/month) stays awake.

Other hosts that run Node.js work the same way (Railway, Fly.io, a VPS): start it with `node server.js` and make sure it is reachable over HTTPS, so the game can connect with `wss://`.

## Settings (environment variables, all optional)

| Name | What it does |
|---|---|
| `PORT` | Port to listen on. Hosting services set this for you. |
| `MAX_PLAYERS` | Players per game. Default 10. |
| `ALLOWED_ORIGINS` | Comma-separated list of web addresses allowed to connect, e.g. `https://www.crazygames.com`. Leave empty to allow any. |

## What it does

- Every game is a room named by its 4-letter code. The main menu sits in a lobby room.
- Public games appear in the in-game server browser and in Quick Join. Private games can only be joined with the code.
- Each game holds up to 10 players; an 11th is refused with a "game is full" message.
- The host player's game runs the world; the server only passes updates between players (about 15 times a second, only what changed). If the host leaves, another player takes over automatically.
- Players who lose their connection reconnect and rejoin their game by themselves.
- Messages are size- and rate-limited, and dead connections are cleaned up every 25 seconds.
- Nothing is stored: no accounts, no logs of chat, no database.
