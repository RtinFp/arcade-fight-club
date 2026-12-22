<p align="center">
  <img src="static/img/title.png" width="360" alt="Arcade Fight Club">
</p>

I started this with two fighters and one keyboard. For my software project course, I added a bot and online matches with room codes.

![Tyler lands a kick in a local match](docs/gameplay.webp)

## Requirements

- Python 3.12 or 3.13
- A desktop browser and a keyboard

## Run

On Windows, double-click `start.bat`. On Linux or macOS, run `bash start.sh`.
The first run needs internet to install the dependencies. Open the address printed in the terminal.

I usually run it from an active virtual environment.

```sh
python -m pip install -r requirements.txt
flask run
```

## Play

- **Bot** — Jump straight in without an account.
- **Local** — Sign in with two different accounts and share a keyboard.
- **Online** — Create a game and send your friend the room code. Both players need an account on the same server.

For LAN, run `.\start.bat --lan` in PowerShell or `bash start.sh --lan` on Linux or macOS. On the second PC, use the host's IP and the port printed in the terminal, e.g. `http://192.168.1.25:5000`.

| Mode | Move | Jump | Punch | Combo |
| --- | --- | --- | --- | --- |
| Bot or online | A / D | W | L | K |
| Local player 1 | A / F | W | D | S |
| Local player 2 | J / ; | O | K | L |

Land punches to fill the combo bar. Press **Space** to pause or resume.
