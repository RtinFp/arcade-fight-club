"""Run with python tests/test_room.py using the game's Python environment."""
import os
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


class MatchTest(unittest.TestCase):
    def setUp(self):
        # Importing the app initializes SQLite in the working directory.
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        original = os.getcwd()
        try:
            os.chdir(directory.name)
            import app
        finally:
            os.chdir(original)
        self.game = app
        self.addCleanup(setattr, app, "DATABASE", app.DATABASE)
        app.DATABASE = str(Path(directory.name) / "test.db")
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

        self.browser, self.host = connect("Alice", "host")
        _, self.joiner = connect("Bobby", "joiner")
        self.joiner.get_received()
        self.host.get_received()

    def test_startup_skips_an_occupied_port(self):
        import socket

        host = "127.0.0.1"
        first = self.game.choose_port(host)
        with socket.socket() as running:
            running.bind((host, first))
            running.listen()
            self.assertGreater(self.game.choose_port(host), first)

    def test_lost_connection_does_not_award_a_win(self):
        self.host.disconnect()
        events = self.joiner.get_received()
        self.assertEqual([e["name"] for e in events], ["opponent_disconnected"])
        self.assertNotIn("winner", events[0]["args"][0])
        self.assertIsNone(self.game.get_room("ring"))
        self.assertEqual(self.game.list_ranked_fighters(), [])
        self.joiner.disconnect()

    def test_explicit_leave_still_forfeits(self):
        self.joiner.emit("leave_match", {"room": "ring"})
        event, = self.host.get_received()
        self.assertEqual(event["name"], "opponent_left")
        self.assertEqual(event["args"][0]["winner"], "Alice")
        self.joiner.disconnect()
        self.host.disconnect()

    def test_only_the_two_fighters_can_relay_their_own_updates(self):
        packet = {"room": "ring", "action": {"seq": 5}, "state": {"seq": 6}}
        self.joiner.emit("game_state", packet)
        self.host.emit("player_action", packet)
        self.assertEqual(self.joiner.get_received(), [])
        self.assertEqual(self.host.get_received(), [])
        self.joiner.emit("player_action", packet)
        self.assertEqual(self.host.get_received()[0]["args"], [packet["action"]])
        self.host.disconnect()
        self.joiner.disconnect()

    def test_knockout_before_disconnect(self):
        app, browser, host, joiner = self.game, self.browser, self.host, self.joiner
        for seq in (1, 2, 3):
            state = {"seq": seq, "gameOver": seq == 3}
            host.emit("game_state", {"room": "ring", "state": state})
        confirmation, = host.get_received()
        self.assertEqual(confirmation["name"], "game_state_update")
        self.assertEqual(confirmation["args"], [state])
        host.disconnect()
        events = joiner.get_received()
        self.assertEqual([e["args"][0]["seq"] for e in events], [1, 2, 3])
        self.assertTrue(all(e["name"] == "game_state_update" for e in events))
        self.assertIsNone(app.get_room("ring"))
        joiner.disconnect()

        for _ in range(2):
            response = browser.post("/result", json={"winner": "Alice", "loser": "Bobby"})
            self.assertEqual(response.status_code, 200)
        ranks = app.list_ranked_fighters()
        self.assertEqual([(p["win"], p["lose"]) for p in ranks], [(1, 0), (0, 1)])


if __name__ == "__main__":
    unittest.main()
