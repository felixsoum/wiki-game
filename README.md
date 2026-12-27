# Wiki Hop

Race from one Wikipedia page to another, using only the links on the page.

**Play: https://felixsoum.com/wiki-game/**

1. One player creates a room and sends the invite link.
2. The host picks a theme, a length and how long the others may continue after the first finish.
3. When everyone is ready, the start and destination are revealed and the race begins.

The host's page must stay open: it runs the room. Going back counts as a hop. Navigation boxes, footnotes and outside links are hidden.

## How it works

A static site without a build step. Articles come live from the Wikipedia API. Players connect directly to each other with [PeerJS](https://peerjs.com), whose free public server only introduces them.

| File | What it does |
|---|---|
| `game.js` | Rooms, rules and screens |
| `wiki.js` | Which links count; shared by the game and the checker |
| `challenges.json` | The prepared challenges, written by the checker |
| `tools/candidates.json` | Pairs to try, by theme: add new ones here |
| `tools/check.mjs` | Finds a route for each pair and drops pairs without one |
| `tools/explore.mjs` | Wanders from a random page to suggest new pairs |
| `tools/e2e.mjs` | Two automated browsers play a match |

```
cd tools
npm install
node check.mjs   # takes several minutes: Wikipedia limits scripts
node e2e.mjs     # needs Chrome (set CHROME to its path if it is elsewhere)
```

Try it locally with `python -m http.server` in the main folder.

Article text and images come from Wikipedia and its contributors (text: CC BY-SA 4.0). This project is not affiliated with Wikipedia.
