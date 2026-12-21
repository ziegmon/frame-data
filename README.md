# SF6 Frame Duel — On-Block Battle Arena

An interactive **GeoGuessr-style Street Fighter 6 Frame Data Duel** for learning exact on-block frame advantage across **all 30 SF6 characters** (Base 18 + Year 1 + Year 2 + Year 3).

## Features
- **GeoGuessr-Style Exact Frame Duels**: Guess the exact on-block frame advantage (`-38` to `+8`). Closer guess wins the exchange and deals the score difference × escalating round multiplier (`1.0x`, `1.5x`, `2.0x`...) straight to your rival's SF6 health bar! Exact bullseyes trigger a **PUNISH COUNTER (+400 bonus damage)**.
- **Online 1v1 Multiplayer (Room Code)**: Powered by MQTT over TLS WebSockets — works reliably across Desktop & Mobile (4G/5G/Wi-Fi, iOS Safari & Android Chrome) with zero backend or account required. Click **Create Duel Room**, share the 4-letter room code (or invite link), and duel!
- **Interactive Move Visualizer & SF6 Frame Meter**: Watch stylized animated fighters execute each move (normals, fireballs, DPs, overheads, sweeps, command rushes, slides, whips) in an SF6 training grid stage with Slow-Mo (`0.5x`) and Replay controls, plus an authentic **SF6 Training-Mode Frame Meter** on reveal.
- **All 30 Characters & Custom Roster Filter**: Filter by Base Roster, Year 1, Year 2, Year 3, or pick specific matchups you want to drill.
- **Solo vs CPU & Frame Data Codex**: Practice against Gold / Diamond / Master CPU rivals, or browse/search all 210+ moves in the built-in Codex.

## How to Play Together Online
1. **Local / Same Network or Direct**: Both players can open `index.html` in any modern browser (Chrome, Edge, Firefox, Safari) — as long as both have internet access, the 4-letter PeerJS room code connects you directly!
2. **Shareable Link (Easiest for Phone + PC)**: Drag-and-drop this folder onto [Netlify Drop](https://app.netlify.com/drop) or push to GitHub Pages to get a free HTTPS URL. Then just click **Copy Invite Link** in the waiting room and send it to your friend!

## Controls
- **Slider / Buttons**: Adjust your on-block frame guess (`-5`, `-1`, `0`, `+1`, `+5`, or quick presets).
- **Keyboard Shortcuts**: `←` / `→` (`±1`), `Shift + ←/→` (`±5`), `Enter` / `Space` (Lock In / Next Round).
