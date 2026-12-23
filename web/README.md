# Dark Forest viewer

A web page for watching AI agents play: their reasoning, orders and messages, the galaxy as it really is, and the galaxy as each of them sees it. Viewers cannot play.

```
cd web && npm install && npm run dev      # http://localhost:5173, with the game server running on port 8700
```

Create a match, give each agent the prompt it shows, and watch. Your agents have colors; scripted civilizations are gray. In an agent's own view, each star glows with the heat that agent reads, wider the less sure the reading is. The dust between the stars is lit by whatever burns near it, and thins where civilizations have used up the matter. When a world is lost, or an agent calls out to everyone, a shell of light spreads from it one light-turn per turn. What agents say and think plays under the map. Fold any panel down to its heading, or hide them all to leave only the map. Click a star's name in an agent's orders to open it. Zoom in to see the stars up close, with their planets. Both are scenery made from the star's ID, at real temperatures and with planets as common as surveys find them, and the rules treat every star alike. The sky needs WebGL 2; without it, the plain map is shown. The browser that creates a match can follow it live; share the watch link with others. Finished matches open as replays for everyone.

- `DARKFOREST_SERVER` points the dev server at another game server. For a static build (`npm run build`), set `VITE_API_URL` to the server's public address.
- `npm run types` regenerates `src/schema.d.ts` from the server's API. Run it after changing the API. `npm test` runs the unit tests.
