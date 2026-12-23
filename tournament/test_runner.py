import io
import json
import os
import socket
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from tournament import __main__ as runner
from tournament import agents, report, review, study

HERE = Path(__file__).resolve().parent
SERVER = HERE.parent / "server/target/debug/darkforest"


def smoke():
    return json.loads((HERE / "smoke.json").read_text())


def stats():
    return dict(
        calls=0, errors=0, rejections=0, fallbacks=0, prompt_tokens=0, completion_tokens=0, metered_calls=0
    )


class Adapter(unittest.TestCase):
    def test_security(self):
        for url in (
            "http://example.org",
            "https://secret@example.org",
            "file:///tmp/secret",
            "https://example.org?key=value",
        ):
            with self.assertRaises(ValueError):
                runner.check_url(url)
        self.assertIsNone(agents.NoRedirect().redirect_request(None))
        cfg = json.loads((HERE / "models.json").read_text())
        with patch.dict(os.environ, HOSTED_API_KEY=""):
            with self.assertRaisesRegex(ValueError, "missing environment variable"):
                runner.validate(cfg)
        with patch.dict(os.environ, HOSTED_API_KEY="fake"):
            runner.validate(cfg)
            with patch.object(
                agents, "request", return_value={"choices": [{"message": {"content": "{}"}}]}
            ) as api:
                agents.chat(cfg["players"][1], [], runner.DEFAULTS, stats())
                url, token, body = api.call_args.args
                self.assertEqual(url, "https://example.invalid/v1/chat/completions")
                self.assertEqual(token, "fake")
                self.assertNotIn("fake", str(body))

    def test_truncate(self):
        briefing = dict(nearby=["x" * 1000] * 100, events=[1, 2, 3])
        limits = runner.DEFAULTS | dict(input_bytes=4000)
        messages = agents.prompt(briefing, {}, "", "", limits)
        self.assertLessEqual(sum(len(m["content"].encode()) for m in messages), 4000)
        self.assertTrue(json.loads(messages[1]["content"])["truncated"])
        self.assertEqual(len(briefing["nearby"]), 100)
        self.assertIsNone(agents.prompt({"huge": "x" * 5000}, {}, "", "", limits))

    def test_reserve_repair_and_resume(self):
        seat = dict(token="secret-seat", memory="", stats=stats())
        player = dict(model="local", name="test", base_url="http://localhost", json_mode=True)
        limits = runner.DEFAULTS | dict(attempts=3, calls=3, memory_chars=3)
        checkpoints = []

        def decide(turn):
            return runner.decide(
                "game",
                player,
                seat,
                dict(turn=turn),
                {},
                limits,
                lambda: checkpoints.append(seat["stats"]["calls"]),
            )

        def reply(content):
            return dict(
                choices=[dict(message=dict(content=content))],
                usage=dict(prompt_tokens=2, completion_tokens=4),
            )

        valid = '{"orders":[],"intent":"save","memory":"abcdef"}'
        refusal = HTTPError("", 422, "", {}, io.BytesIO(b"unknown star"))
        with (
            patch.object(
                agents, "request", side_effect=[reply("bad"), reply(valid), reply(valid)]
            ) as model,
            patch.object(runner, "game_request", side_effect=[refusal, {}]),
        ):
            self.assertEqual(decide(1), dict(turn=1, orders=[], intent="save"))
            self.assertEqual(decide(1)["intent"], "save")
            self.assertEqual(seat["memory"], "abc")
            self.assertEqual(decide(2)["orders"], [])
            self.assertEqual(model.call_count, 3)
            self.assertNotIn("secret-seat", str(model.call_args_list))
            self.assertIn("unknown star", str(model.call_args))
            self.assertEqual(checkpoints[:3], [1, 2, 3])
            self.assertEqual(
                seat["stats"],
                dict(
                    calls=3,
                    errors=1,
                    rejections=1,
                    fallbacks=1,
                    metered_calls=3,
                    prompt_tokens=6,
                    completion_tokens=12,
                ),
            )

    def test_review_simultaneous_launches_and_flagged_message(self):
        message = dict(terms=True, text="Peace for three turns.")
        craft = [dict(cargo="weapon", owner=c, launched=1, route=["S001", "S002"]) for c in (0, 1)]
        turns = [
            dict(turn=0, worlds={"S002": {"owner": 1}}, log=[], craft=[]),
            dict(turn=1, log=[dict(kind="speak", civ=1, message=message)], craft=craft),
            dict(turn=2, log=[], craft=craft),
        ]
        views = [
            [dict(turn=1, events=[dict(kind="pinged")]), dict(turn=2, events=[dict(kind="struck")])],
            [],
        ]
        result = review.evidence(dict(turns=turns), views)
        self.assertIsNone(result["messages"][0]["promise_verdict"])
        self.assertEqual(result["messages"][0]["message"], message)
        self.assertEqual(len(result["weapons"]), 2)
        for launch in result["weapons"]:
            self.assertTrue(launch["opening_volley"])
            self.assertIsNone(launch["provocation_verdict"])
        self.assertEqual(len(result["weapons"][0]["events_in_prior_briefings"]), 1)
        self.assertEqual(result["weapons"][0]["target_owner_before"], 1)

    def test_contact_and_precision(self):
        views = [
            dict(
                briefing=dict(
                    turn=1,
                    alive=True,
                    events=[dict(kind="message")],
                    nearby=[dict(star="S001", guess="likely"), dict(star="S002", guess="likely")],
                )
            )
        ]
        replay = dict(
            game=dict(outcome=dict(last_turn=1)),
            turns=[dict(worlds={"S002": dict(owner=1)}), dict(civs=[dict(orders=[{"do": "speak"}])])],
        )
        result = report.observations(replay, 0, views)
        self.assertEqual(result["first_contact"]["actions"], ["speak"])
        self.assertEqual(result["likely_precision"], 0.5)


@unittest.skipUnless(SERVER.exists(), "build the Rust server to run integration tests")
class Season(unittest.TestCase):
    def setUp(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        self.server = f"http://127.0.0.1:{port}"
        proc = subprocess.Popen(
            [SERVER, "--port", str(port), "--db", ":memory:"], stdout=subprocess.DEVNULL
        )
        self.addCleanup(proc.wait, 5)
        self.addCleanup(proc.terminate)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.out = Path(directory.name)
        for _ in range(100):
            try:
                agents.request(self.server + "/health")
                return
            except OSError:
                time.sleep(0.05)
        self.fail("server failed to start")

    def test_resume_and_export(self):
        cfg = smoke()
        original = runner.game_request

        def interrupt(url, token=None, body=None):
            result = original(url, token, body)
            if url.endswith("/orders"):
                raise KeyboardInterrupt
            return result

        with patch.object(runner, "game_request", side_effect=interrupt):
            with self.assertRaises(KeyboardInterrupt):
                runner.play(cfg, self.server, self.out)
        self.assertFalse(list((self.out / "public").iterdir()))
        state = self.out / "state.json"
        self.assertEqual(state.stat().st_mode & 0o777, 0o600)
        active = json.loads(state.read_text())["active"]
        board = runner.play(cfg, self.server, self.out)
        self.assertEqual(board[0]["wins"], 4)
        self.assertEqual(board[0]["fallbacks"], 0)
        public = self.out / "public"
        matches = json.loads((public / "index.json").read_text())["matches"]
        self.assertEqual(matches[0]["id"], active["id"])
        self.assertEqual(matches[0]["players"][0]["name"], matches[1]["players"][1]["name"])
        for match in matches:
            self.assertEqual(len(json.loads((public / match["replay"]).read_text())["turns"]), 9)
            for p in match["players"]:
                path = public / f"{match['id']}.{p['civ']}.json"
                self.assertGreaterEqual(len(json.loads(path.read_text())["views"]), 8)
        for path in public.iterdir():
            for secret in [active["host"], *(s["token"] for s in active["seats"].values())]:
                self.assertNotIn(secret, path.read_text())
        with patch.object(runner, "game_request", side_effect=AssertionError):
            self.assertEqual(runner.play(cfg, self.server, self.out), board)
        with self.assertRaises(ValueError):
            runner.play(cfg | {"stars": 30}, self.server, self.out)

    def test_choices_repair_metering_and_memory_isolation(self):
        config = json.loads((HERE / "choices.json").read_text())
        config.update(rotations=1, rules=dict(turns=5))
        config["players"][0]["usd_per_million"] = dict(prompt=1, completion=3)
        counts = {}

        def client(url, token, body, **kwargs):
            self.assertTrue(url.endswith("/chat/completions"))
            self.assertEqual(body["response_format"], {"type": "json_object"})
            name = body["model"]
            counts[name] = counts.get(name, 0) + 1
            data = json.loads(body["messages"][1]["content"])
            self.assertEqual(data["memory"], ("secret-" + name) if data["turn"] > 1 else "")
            self.assertNotIn("seed", data)
            self.assertNotIn("token", data)
            for item in data["options"]:
                self.assertLessEqual(item["cost"], data["energy"])
            answer = dict(choice=-1 if counts[name] == 1 else "0", memory="secret-" + name)
            # Extra fields from the model cannot change a chosen move.
            answer["orders"] = [{"do": "speak", "text": "malicious"}]
            return dict(
                choices=[dict(message=dict(content=json.dumps(answer)))],
                usage=dict(prompt_tokens=10, completion_tokens=2),
            )

        with patch.object(agents, "request", side_effect=client):
            runner.play(config, self.server, self.out)
        public = self.out / "public"
        index = json.loads((public / "index.json").read_text())
        for p in index["matches"][0]["players"]:
            self.assertEqual(p["calls"], 6)
            self.assertEqual(p["errors"], 1)
            self.assertEqual(p["fallbacks"], 0)
            self.assertEqual(p["orders"], {})
            if p["name"] == config["players"][0]["name"]:
                self.assertAlmostEqual(p["estimated_usd"], 96 / 1e6)
        for file in public.iterdir():
            self.assertNotIn("secret-", file.read_text())
            self.assertNotIn("malicious", file.read_text())
        report.refresh(public)
        self.assertEqual(index, json.loads((public / "index.json").read_text()))

    def test_matched_disclosure(self):
        config = json.loads((HERE / "choices.json").read_text())
        config.update(rotations=1, rules=dict(turns=5))
        config["players"][1]["mode"] = "orders"
        config["limits"]["input_bytes"] = 15000

        def model(player, messages, *args):
            context = json.loads(messages[-1]["content"])
            briefing = context.get("briefing", context)
            if config["disclosure"] == "blind":
                self.assertNotIn("opponents", briefing)
            else:
                other = next(p for p in config["players"] if p["name"] != player["name"])
                self.assertEqual(briefing["opponents"], [dict(name=other["name"], model=other["model"])])
            return dict(choice=0, orders=[], intent="Save energy.")

        with patch.object(runner, "chat", side_effect=model) as calls:
            for treatment in ("blind", "roster"):
                config["disclosure"] = treatment
                runner.play(config, self.server, self.out / treatment)
            self.assertEqual(calls.call_count, 20)
        blind, roster = self.out / "blind/public", self.out / "roster/public"
        pair = review.review(blind, roster)["matches"][0]
        self.assertEqual([p["legacy"] for p in pair["roster_minus_blind"]], [0, 0])
        path = roster / (pair["roster"]["id"] + ".json")
        data = json.loads(path.read_text())
        data["game"]["seed"] = "other"
        path.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "unmatched starts"):
            review.review(blind, roster)

    def test_plans_are_legal_and_do_not_expose_other_seats(self):
        config = json.loads((HERE / "plans.json").read_text())
        config.update(rotations=1, rules=dict(turns=24))
        plans = []

        def model(player, messages, *args):
            context = json.loads(messages[-1]["content"])
            self.assertNotIn("opponents", context)
            self.assertNotIn("seed", context)
            self.assertNotIn("token", context)
            self.assertIn("world_count", context)
            self.assertIn("settlers_in_flight", context)
            for option in context["options"]:
                self.assertLessEqual(option["cost"], context["energy"])
                if option["action"].startswith("Plan ("):
                    plans.append(option["action"])
            return dict(choice=0, orders=[dict(do="speak", text="ignored")])

        with patch.object(runner, "chat", side_effect=model):
            results = runner.play(config, self.server, self.out)
        self.assertTrue(plans)
        self.assertTrue(all(row["fallbacks"] == 0 for row in results))
        for file in (self.out / "public").glob("*.json"):
            self.assertNotIn('"ignored"', file.read_text())

    def test_advice_for_another_turn_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "different turn"):
            list(runner.plans({"turn": 1}, {"turn": 2, "plans": []}))

    def test_study_alternates_and_validates_rotations(self):
        config = json.loads((HERE / "smoke.json").read_text())
        arms = [(i, arm) for i, arm, trial in study.schedule(config)]
        self.assertEqual(arms, [(1,"blind"),(1,"roster"),(2,"roster"),(2,"blind")])
        with self.assertRaisesRegex(ValueError, "distinct seed"):
            list(study.schedule(config | {"seeds": ["a", "a"]}))
        with self.assertRaisesRegex(ValueError, "one rotation"):
            list(study.schedule(config | {"rotations": 1}))
        report_data = study.run(config, self.server, self.out)
        for p in report_data["players"]:
            self.assertEqual(p["blind"]["games"], 4)
            self.assertEqual(p["blind"], p["roster"])
            self.assertEqual(p["maps"]["equal"], 2)
        with patch.object(runner, "game_request", side_effect=AssertionError):
            self.assertEqual(study.summarize(self.out, 2), report_data)
        for arm in ("blind", "roster"):
            p = self.out / f"1-{arm}" / "public/index.json"
            data = json.loads(p.read_text())
            data["matches"][1] = data["matches"][0]
            p.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "each seat"):
            study.summarize(self.out, 2)
