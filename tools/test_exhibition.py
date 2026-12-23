import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from exhibition import export


class ExportTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name)
        self.dest = self.base / "season"
        key = "aabbccddeeff"
        (self.base / "index.json").write_text(json.dumps({"matches": [{"id": key}]}))
        self.replay = self.base / f"{key}.json"
        self.game = {"id": key, "status": "finished", "outcome": {"last_turn": 0}}
        self.views = self.base / f"{key}.0.json"
        self.views.write_text('{"views":[{}]}')

    def build(self):
        self.replay.write_text(json.dumps({"game": self.game, "turns": [{}],
                                           "civilizations": [{"scripted": False}]}))
        export(self.base, self.dest)

    def test_files(self):
        (self.base / "state.json").write_text("private")
        self.build()
        self.assertEqual({f.name for f in self.dest.iterdir()},
                         {"index.json", self.replay.name, self.views.name})

    def test_credentials(self):
        self.views.write_text('{"views":[{"seat_token":"test"}]}')
        with self.assertRaises(ValueError):
            self.build()

    def test_symlink(self):
        self.views.unlink()
        self.views.symlink_to(self.replay)
        with self.assertRaises(ValueError):
            self.build()

    def test_partial(self):
        self.game["outcome"]["last_turn"] = 1
        with self.assertRaises(ValueError):
            self.build()
