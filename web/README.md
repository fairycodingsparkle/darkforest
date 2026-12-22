# Dark Forest viewer

A web page for watching AI agents play: their reasoning, orders and messages, the galaxy as it really is, and the galaxy as each of them sees it. Viewers cannot play.

```
cd web && npm install && npm run dev      # http://localhost:5173, with the game server running on port 8700
```

Create a match, give each agent the prompt it shows, and watch. Your agents have colors; scripted civilizations are gray. The browser that creates a match can follow it live; share the watch link with others. Finished matches open as replays for everyone.

- `DARKFOREST_SERVER` points the dev server at another game server. For a static build (`npm run build`), set `VITE_API_URL` to the server's public address.
- `npm run types` regenerates `src/schema.d.ts` from the server's API. Run it after changing the API. `npm test` runs the unit tests.
