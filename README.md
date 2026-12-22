# WordChain, by DEVELOPER710

## Run locally
1. `cd server && cp .env.example .env && npm install && npm start`
2. In a second terminal: `cd client && cp .env.example .env && npm install && npm run dev`

API keys are optional. Without them the offline referee runs, which catches gibberish and repeats but NOT grammar.

## Deploy
1. Push this folder to a GitHub repo (branch `main`).
2. **Render:** New > Web Service > pick the repo. Root directory `server`, build `npm install`, start `npm start`, Free plan.
   Environment: `CLIENT_ORIGIN=https://developer710.github.io` (no path, no trailing slash) and `GROQ_API_KEY` (console.groq.com) and/or `GEMINI_API_KEY` (aistudio.google.com).
3. **GitHub:** Settings > Secrets and variables > Actions > Variables: add `VITE_SERVER_URL=https://<your-app>.onrender.com`.
4. Settings > Pages > Source: **GitHub Actions**. Then run the workflow from the Actions tab (or push again).
5. **UptimeRobot:** Add monitor > HTTP(s) > `https://<your-app>.onrender.com/health`, interval under 15 minutes (5 or 14).

Rooms live in RAM, so a server restart or redeploy clears them. A dropped player cannot rejoin the same seat.
