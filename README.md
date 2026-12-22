# Arcade Fight Club

Play against the bot, share a keyboard, or fight another player in a private room. Use a desktop browser and a keyboard.

## Run on Windows

1. Install Python 3.13 with the Python launcher. Extract the ZIP into a writable folder.
2. Double-click `start.bat`. The first run downloads the packages in `requirements.txt`. Run it once before going offline.
3. Keep the terminal open and visit the address it prints. The game starts at [http://127.0.0.1:5000](http://127.0.0.1:5000) and tries ports up to 5010 if needed. Press Ctrl+C in the terminal to stop.

On Linux, macOS or GitHub Codespaces, run `bash start.sh` in the game folder with Python 3 and venv installed. In Codespaces, open the forwarded port shown in the terminal and check who can access it before sharing the link.

## Play

- **AI-Bot** starts a guest match.
- **Local Co-Op** uses two different player accounts on one keyboard. Register each account on the login screen.
- **Online Co-Op** uses two different accounts. Choose **Create Game** on one PC and share the room code. On the other PC choose **Join Game** and enter the code. On one laptop, use separate browser profiles or a regular window and a private window.

For two PCs on the same trusted network, run `.\start.bat --lan` from PowerShell on the host instead of double-clicking. On Linux or macOS use `bash start.sh --lan`. Only the host runs the server. On Windows use `ipconfig` to find the active Wi-Fi or Ethernet adapter's IPv4 address. The second PC opens that address with the port shown in the terminal, for example `http://192.168.1.25:5000`. Both devices must be able to reach each other. Some campus Wi-Fi networks isolate devices.

| Mode | Move | Jump | Punch | Combo |
| --- | --- | --- | --- | --- |
| Bot or online | A / D | W | L | K |
| Local player 1 | A / F | W | D | S |
| Local player 2 | J / ; | O | K | L |

Press Space to pause or resume. A full power bar enables a combo.

Online ping includes the round trip to the other browser through the relay and the time spent waiting for game updates. Jitter shows how much that delay varies. FPS measures the local browser's frame rate. The host confirms damage. A lost connection ends the fight without a score. Choosing **Club** during a connected match forfeits it.

Accounts and rankings stay in `fightClub.db` in the game folder. Keep this file private. Use demo passwords on a shared network and sign in again after restarting the server.
