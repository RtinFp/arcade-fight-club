"""Run with python tests/test_room.py using the game's Python environment."""
import os
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


class MatchTest(unittest.TestCase):
    def test_knockout_before_disconnect(self):
        # Importing the app initializes SQLite in the working directory.
        with tempfile.TemporaryDirectory() as directory:
            original = os.getcwd()
            try:
                os.chdir(directory)
                import app
                self.addCleanup(setattr, app, "DATABASE", app.DATABASE)
                app.DATABASE = str(Path(directory) / "test.db")
                app.init_db()
                app.create_room_in_db("ring", "Alice")
                app.claim_joiner("ring", "Bobby")

                def connect(name, role):
                    browser = app.app.test_client()
                    with browser.session_transaction() as session:
                        session["username"] = name
                    socket = app.socketio.test_client(app.app, flask_test_client=browser)
                    socket.emit("join_game", {"room": "ring", "player": role})
                    return browser, socket

                browser, host = connect("Alice", "host")
                _, joiner = connect("Bobby", "joiner")
                joiner.get_received()
                for seq in (1, 2, 3):
                    state = {"seq": seq, "gameOver": seq == 3}
                    host.emit("game_state", {"room": "ring", "state": state})
                host.disconnect()
                app.socketio.sleep(0.07)
                events = joiner.get_received()
                self.assertEqual([e["args"][0]["seq"] for e in events], [1, 3])
                self.assertTrue(all(e["name"] == "game_state_update" for e in events))
                self.assertIsNone(app.get_room("ring"))
                joiner.disconnect()

                for _ in range(2):
                    response = browser.post("/result", json={"winner": "Alice", "loser": "Bobby"})
                    self.assertEqual(response.status_code, 200)
                ranks = app.list_ranked_fighters()
                self.assertEqual([(p["win"], p["lose"]) for p in ranks], [(1, 0), (0, 1)])
            finally:
                os.chdir(original)


if __name__ == "__main__":
    unittest.main()
