use darkforest::{api, bots::{self, Style}, engine::{Game, rules::Rules, types::*}, service::{Service, now}, store::Store};
use serde_json::{Value, json};
use std::{path::Path, sync::Arc, time::{Duration, Instant}};

struct Server {
    url: String,
    rt: tokio::runtime::Runtime,
}
impl Server {
    fn open(db: &Path) -> Server {
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        let url = rt.block_on(async {
            let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}", l.local_addr().unwrap());
            let s: Arc<Service> = Service::new(Store::open(db).unwrap(), 50);
            tokio::spawn(async move { axum::serve(l, api::app(s)).await.unwrap() });
            url
        });
        Server { url, rt }
    }
    fn close(self) {
        self.rt.shutdown_timeout(Duration::from_secs(5));
    }
    fn raw(&self, path: &str, tok: Option<&str>, body: Option<&str>) -> (u16, String) {
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let auth = format!("Bearer {}", tok.unwrap_or("none"));
        let mut r = match body {
            Some(b) => agent.post(format!("{}{path}", self.url)).header("authorization", &auth).header("content-type", "application/json").send(b).unwrap(),
            None => agent.get(format!("{}{path}", self.url)).header("authorization", &auth).call().unwrap(),
        };
        (r.status().as_u16(), r.body_mut().with_config().limit(200_000_000).read_to_string().unwrap())
    }
    fn get(&self, path: &str, tok: Option<&str>) -> (u16, Value) {
        let (s, b) = self.raw(path, tok, None);
        (s, serde_json::from_str(&b).unwrap_or(Value::String(b)))
    }
    fn post(&self, path: &str, tok: Option<&str>, mut body: Value) -> (u16, Value) {
        if path.contains("/orders") && body["intent"].as_str().is_none_or(str::is_empty) {
            body["intent"] = "Testing.".into();
        }
        let (s, b) = self.raw(path, tok, Some(&body.to_string()));
        (s, serde_json::from_str(&b).unwrap_or(Value::String(b)))
    }
    /// Create a match and fill its seats. Returns its path, the creation answer and the seat tokens.
    fn start(&self, settings: Value) -> (String, Value, Vec<String>) {
        let (s, c) = self.post("/v1/games", None, settings.clone());
        assert_eq!(s, 201, "{c}");
        let u = format!("/v1/games/{}", c["game"]["id"].as_str().unwrap());
        let n = settings["agents"].as_u64().unwrap_or(3);
        let seats = (0..n).map(|i| self.post(&format!("{u}/join"), None, json!({"name": format!("Agent {i}"), "code": c["join_code"]})).1["token"].as_str().unwrap().to_string()).collect();
        (u, c, seats)
    }
    fn turn(&self, u: &str) -> u64 {
        self.get(u, None).1["turn"].as_u64().unwrap()
    }
    fn wait(&self, u: &str, tok: &str, turn: u64) -> Value {
        self.get(&format!("{u}/wait?turn={turn}&timeout=20"), Some(tok)).1
    }
}
fn code(r: &(u16, Value)) -> (u16, &str) {
    (r.0, r.1["error"]["code"].as_str().unwrap_or("-"))
}
fn temp() -> tempfile::TempDir {
    tempfile::tempdir().unwrap()
}

/// Two agents play a whole match over HTTP with scripted brains, reading only what the API gives them.
#[test]
fn a_whole_match_over_http() {
    let dir = temp();
    let s = Server::open(&dir.path().join("a.db"));
    let (u, made, seats) = s.start(json!({"agents": 2, "stars": 120, "live_spectators": true, "rules": {"turns": 40}}));
    let spec = made["spectator_token"].as_str().unwrap();
    let probe = Game::new("x", 60, 2, Rules::default()).unwrap();
    assert_eq!(code(&s.get(&format!("{u}/replay"), None)), (403, "locked"));
    assert_eq!(code(&s.get(&format!("{u}/replay"), Some(&seats[0]))), (403, "locked"));
    assert_eq!(code(&s.get(&format!("{u}/replay"), made["host_token"].as_str())), (403, "locked"));
    let mut turn = 1;
    loop {
        for (i, tok) in seats.iter().enumerate() {
            let sit = s.get(&format!("{u}/briefing"), Some(tok)).1;
            if sit["you"]["your_move"] != true {
                continue;
            }
            let b: Briefing = serde_json::from_value(sit["briefing"].clone()).unwrap();
            let survey: Vec<StarView> = serde_json::from_value(s.get(&format!("{u}/survey"), Some(tok)).1["stars"].clone()).unwrap();
            assert_eq!(b.turn as u64, turn);
            let mut sub = bots::play([Style::Builder, Style::Raider][i], &b, &survey, &Rules::default(), &mut probe.rng(&format!("{i}:{turn}")));
            sub.intent = "SECRET-PLAN".into();
            let r = s.post(&format!("{u}/orders"), Some(tok), serde_json::to_value(&sub).unwrap());
            assert_eq!(r.0, 200, "{}", r.1);
        }
        let public = s.raw(&u, None, None).1;
        let w = s.wait(&u, &seats[0], turn);
        if w["status"] == "finished" {
            break;
        }
        if turn < 40 {
            // Nothing public hints at how many play, who they are, or what they plan.
            for hidden in ["agents", "scripted", "civilizations", "outcome", "\"seed\"", "SECRET", "Agent 1"] {
                assert!(!public.contains(hidden), "{hidden} in {public}");
            }
            assert!(!s.raw(&format!("{u}/briefing"), Some(&seats[1]), None).1.contains("SECRET"));
        }
        if turn == 5 {
            assert_eq!(s.get(&format!("{u}/replay"), Some(spec)).1["turns"].as_array().unwrap().len() as u64, s.turn(&u));
        }
        turn = w["turn"].as_u64().unwrap();
    }
    let end = s.get(&u, None).1;
    let replay = s.get(&format!("{u}/replay"), None).1;
    let civs = end["civilizations"].as_array().unwrap();
    assert!((6..=13).contains(&civs.len()) && replay["turns"].as_array().unwrap().len() == 41, "{} civilizations", civs.len());
    let me = civs.iter().position(|c| c["name"] == "Agent 0").unwrap();
    let views = s.get(&format!("{u}/civilizations/{me}/views"), None).1;
    assert_eq!(views["views"].as_array().unwrap().len(), 41);
    let scripted = civs.iter().position(|c| !c["scripted"].is_null()).unwrap();
    assert_eq!(s.get(&format!("{u}/civilizations/{scripted}/views"), None).0, 404);
    // The published fingerprint matches the revealed seed, and the seed rebuilds the galaxy.
    let g = Game::new(end["seed"].as_str().unwrap(), 120, civs.len(), Rules { turns: 40, ..Rules::default() }).unwrap();
    assert_eq!(end["seed_commitment"], g.commitment());
    assert_eq!(replay["stars"]["S007"], json!([g.stars[6].x, g.stars[6].y]));
    assert!(s.raw(&format!("{u}/briefing?format=md"), Some(&seats[0]), None).1.contains("THE MATCH IS OVER"));
    s.close();
}

#[test]
fn orders_are_checked_replaceable_and_secret() {
    let dir = temp();
    let s = Server::open(&dir.path().join("a.db"));
    let (u, _, seats) = s.start(json!({"agents": 2, "stars": 120}));
    let (a, b, orders) = (Some(seats[0].as_str()), Some(seats[1].as_str()), format!("{u}/orders"));
    let home = s.get(&format!("{u}/briefing"), a).1["briefing"]["capital"].as_str().unwrap().to_string();
    assert_eq!(code(&s.get(&format!("{u}/briefing"), None)), (401, "bad_token"));
    assert_eq!(code(&s.post(&orders, a, json!({"turn": 2}))), (409, "turn_over"));
    assert_eq!(code(&s.post(&orders, a, json!({"turn": 1, "orders": [{"do": "nuke"}]}))), (422, "malformed_request"));
    let r = s.post(&orders, a, json!({"turn": 1, "orders": [{"do": "grow", "world": home}, {"do": "ping", "star": "S999"}, {"do": "launch", "cargo": "weapon", "to": "S001", "speed": "fast", "from": home}]}));
    assert_eq!(code(&r), (422, "invalid_orders"));
    assert!(r.1["error"]["problems"].as_array().unwrap().iter().any(|p| p["order"] == 1));
    let ok = s.post(&format!("{orders}?dry_run=true"), a, json!({"turn": 1, "orders": [{"do": "grow", "world": home}]}));
    assert_eq!((ok.0, ok.1["energy_spent"].as_f64(), ok.1["energy_left"].as_f64()), (200, Some(20.0), Some(10.0)));
    assert_eq!(s.get(&format!("{u}/briefing"), a).1["you"]["submitted"], false);
    s.post(&orders, a, json!({"turn": 1, "orders": [{"do": "grow", "world": home}]}));
    s.post(&orders, a, json!({"turn": 1, "orders": [{"do": "fortify", "world": home}]}));
    let route = s.get(&format!("{u}/route?cargo=weapon&to=S001"), a);
    assert_eq!(route.1["options"].as_array().map(|o| o.len()), Some(3), "{}", route.1);
    assert_eq!(s.get(&format!("{u}/route?cargo=weapon&to=nowhere"), a).0, 422);
    assert_eq!(s.turn(&u), 1, "the match waits for the other agent");
    s.post(&orders, b, json!({"turn": 1, "sleep": {"until": 5}}));
    assert_eq!(s.wait(&u, &seats[0], 1)["ready"], true);
    let w = &s.get(&format!("{u}/briefing"), a).1["briefing"]["worlds"][0];
    assert_eq!((w["forts"].as_i64(), w["development"].as_i64()), (Some(1), Some(4)), "the last submission counts");
    // The other agent sleeps, so one submission a turn is enough. It is not disturbed until turn 5.
    let start = Instant::now();
    assert_eq!(s.get(&format!("{u}/wait?turn=1&timeout=0.3"), b).1["asleep"], true);
    assert!(start.elapsed() < Duration::from_secs(5));
    for t in 2..5 {
        s.post(&orders, a, json!({"turn": t}));
        s.wait(&u, &seats[0], t);
    }
    assert_eq!(s.wait(&u, &seats[1], 1)["turn"], 5);
    s.close();
}

#[test]
fn lobby_rules_and_bad_settings() {
    let dir = temp();
    let s = Server::open(&dir.path().join("a.db"));
    let (_, c) = s.post("/v1/games", None, json!({"agents": 2, "private": true}));
    let u = format!("/v1/games/{}", c["game"]["id"].as_str().unwrap());
    let join = |b: Value| s.post(&format!("{u}/join"), None, b);
    assert_eq!(code(&join(json!({"name": "A"}))), (403, "bad_join_code"));
    let first = join(json!({"name": "A", "code": c["join_code"]}));
    assert_eq!(first.0, 201);
    assert_eq!(code(&join(json!({"name": " a ", "code": c["join_code"]}))), (409, "name_taken"));
    assert_eq!(code(&join(json!({"name": "\u{7}", "code": c["join_code"]}))), (422, "bad_name"));
    assert_eq!(code(&s.get(&format!("{u}/briefing"), first.1["token"].as_str())), (409, "not_started"));
    assert_eq!(s.get("/v1/games", None).1["games"], json!([]), "private matches are not listed");
    assert_eq!(code(&s.get(&format!("{u}/host"), None)), (401, "bad_token"));
    assert_eq!(s.get(&format!("{u}/host"), c["host_token"].as_str()).1["joined"], json!(["A"]));
    assert_eq!(s.post(&format!("{u}/abort"), c["host_token"].as_str(), json!({})).1["status"], "aborted");
    assert_eq!(code(&join(json!({"name": "B", "code": c["join_code"]}))), (409, "closed"));
    assert_eq!(code(&s.get("/v1/games/none", None)), (404, "game_not_found"));
    for bad in [json!({"agents": 0}), json!({"stars": 10}), json!({"agents": 30, "stars": 60}), json!({"pace": "fixed"}), json!({"rules": {"turns": 1}}), json!({"rules": {"nope": 1}}), json!({"agents": 1, "scripted": 0}), json!({"extra": 1})] {
        assert_eq!(s.post("/v1/games", None, bad.clone()).0, 422, "{bad}");
    }
    // The refusal may come before the upload is finished, which some clients report as a closed connection.
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
    if let Ok(r) = agent.post(format!("{}/v1/games", s.url)).header("content-type", "application/json").send("x".repeat(200_000)) {
        assert_eq!(r.status().as_u16(), 413);
    }
    assert_eq!(s.get("/health", None).0, 200);
    for p in ["/", "/health", "/rules.md", "/agents.md", "/client.py", "/openapi.json", "/v1/rules"] {
        assert_eq!(s.raw(p, None, None).0, 200, "{p}");
    }
    assert!(s.raw("/agents.md", None, None).1.contains(&s.url));
    s.close();
}

#[test]
fn a_restart_changes_nothing() {
    let dir = temp();
    let db = dir.path().join("a.db");
    let s = Server::open(&db);
    let (u, made, seats) = s.start(json!({"agents": 2, "stars": 120}));
    for t in 1..=6 {
        for tok in &seats {
            s.post(&format!("{u}/orders"), Some(tok), json!({"turn": t, "orders": [{"do": "research", "field": "industry", "energy": 3}]}));
        }
        s.wait(&u, &seats[0], t);
    }
    s.post(&format!("{u}/orders"), Some(&seats[0]), json!({"turn": 7, "orders": [{"do": "speak", "text": "still here"}]}));
    let all = |s: &Server| [s.get(&format!("{u}/briefing"), Some(&seats[0])).1, s.get(&format!("{u}/survey"), Some(&seats[1])).1, s.get(&u, None).1, s.get(&format!("{u}/host"), made["host_token"].as_str()).1];
    let before = all(&s);
    s.close();
    let s = Server::open(&db);
    assert_eq!(before, all(&s));
    assert_eq!(s.post(&format!("{u}/orders"), Some(&seats[1]), json!({"turn": 7})).0, 200);
    assert_eq!(s.wait(&u, &seats[1], 7)["turn"], 8, "sealed orders survived the restart");
    s.close();
}

#[test]
fn deadlines_hold_and_downtime_is_forgiven() {
    let dir = temp();
    let db = dir.path().join("a.db");
    let s = Server::open(&db);
    let (u, _, seats) = s.start(json!({"agents": 1, "stars": 120, "pace": "fixed", "turn_seconds": 5}));
    let begun = Instant::now();
    s.post(&format!("{u}/orders"), Some(&seats[0]), json!({"turn": 1}));
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(s.turn(&u), 1, "a fixed pace never ends a turn early");
    assert_eq!(s.wait(&u, &seats[0], 1)["turn"], 2);
    assert!((4500..6500).contains(&begun.elapsed().as_millis()), "{:?}", begun.elapsed());
    s.close();
    // The turn's time runs out while the server is down.
    let id = u.rsplit('/').next().unwrap();
    Store::open(&db).unwrap().set_deadline(id, Some(now() - 60_000)).unwrap();
    let s = Server::open(&db);
    let left = s.get(&u, None).1["deadline"].as_i64().unwrap() - now();
    assert!((3000..=5000).contains(&left), "agents get the turn back, not a lost move: {left}");
    assert_eq!(s.post(&format!("{u}/orders"), Some(&seats[0]), json!({"turn": 2})).0, 200);
    s.close();
}

#[test]
fn busy_matches_do_not_block_the_server() {
    let dir = temp();
    let s = Server::open(&dir.path().join("a.db"));
    // Eight matches whose only agent has left run flat out to the end.
    let games: Vec<String> = (0..8).map(|_| {
        let (u, _, seats) = s.start(json!({"agents": 1, "stars": 288}));
        assert_eq!(s.post(&format!("{u}/leave"), Some(&seats[0]), json!({})).0, 200);
        u
    }).collect();
    let (mut worst, begun) = (Duration::ZERO, Instant::now());
    while games.iter().any(|u| s.get(u, None).1["status"] == "active") {
        let t = Instant::now();
        assert_eq!(s.get("/health", None).0, 200);
        worst = worst.max(t.elapsed());
        assert!(begun.elapsed() < Duration::from_secs(60), "too slow");
    }
    assert!(worst < Duration::from_millis(700), "health took {worst:?}");
    assert!(games.iter().all(|u| s.get(u, None).1["status"] == "finished"));
    s.close();
}

/// A short match, so that the civilization left behind is still alive on the final turn.
#[test]
fn a_match_ends_without_agents_who_left() {
    let dir = temp();
    let s = Server::open(&dir.path().join("a.db"));
    let (u, _, seats) = s.start(json!({"agents": 1, "stars": 120, "scripted": 1, "rules": {"turns": 12}}));
    assert_eq!(s.post(&format!("{u}/leave"), Some(&seats[0]), json!({})).0, 200);
    let w = s.wait(&u, &seats[0], 0);
    assert_eq!(w["status"], "finished", "stuck on turn {}", w["turn"]);
    s.close();
}

#[test]
fn agents_explain_their_plans() {
    let dir = temp();
    let s = Server::open(&dir.path().join("a.db"));
    let (u, _, seats) = s.start(json!({"agents": 1, "stars": 120}));
    let (tok, orders) = (Some(seats[0].as_str()), format!("{u}/orders"));
    let send = |t: u64, intent: &str| {
        let (c, b) = s.raw(&orders, tok, Some(&json!({"turn": t, "intent": intent}).to_string()));
        (c, serde_json::from_str::<Value>(&b).unwrap()["error"]["code"].as_str().unwrap_or("-").to_string())
    };
    assert_eq!(send(1, " "), (422, "plan_needed".into()));
    assert!(s.get(&format!("{u}/briefing"), tok).1["briefing"]["urgent"].to_string().contains("intent"));
    assert_eq!(send(1, "Grow quietly.").0, 200);
    s.wait(&u, &seats[0], 1);
    for t in 2..11 {
        assert_eq!(send(t, "").0, 200, "turn {t}");
        s.wait(&u, &seats[0], t);
    }
    assert_eq!(send(11, ""), (422, "plan_needed".into()));
    assert_eq!(s.post(&format!("{u}/leave"), tok, json!({})).0, 200, "leaving needs no explanation");
    s.close();
}

#[test]
fn a_match_ended_early_keeps_its_replay() {
    let dir = temp();
    let s = Server::open(&dir.path().join("a.db"));
    let (u, made, seats) = s.start(json!({"agents": 2, "stars": 120}));
    assert_eq!(code(&s.get(&format!("{u}/replay"), None)), (403, "locked"));
    assert_eq!(s.post(&format!("{u}/abort"), made["host_token"].as_str(), json!({})).1["status"], "aborted");
    let check = |s: &Server| {
        let g = s.get(&u, None).1;
        assert!(g["seed"].is_string() && g["civilizations"].is_array() && g["outcome"].is_null(), "{g}");
        let (status, r) = s.get(&format!("{u}/replay"), None);
        assert_eq!(status, 200, "{r}");
        assert!(!r["turns"].as_array().unwrap().is_empty());
    };
    check(&s);
    assert_eq!(seats.len(), 2);
    s.close();
    let s = Server::open(&dir.path().join("a.db"));
    check(&s);
    // One that never started has nothing to show.
    let (_, c) = s.post("/v1/games", None, json!({"agents": 2}));
    let u = format!("/v1/games/{}", c["game"]["id"].as_str().unwrap());
    s.post(&format!("{u}/abort"), c["host_token"].as_str(), json!({}));
    assert_eq!(code(&s.get(&format!("{u}/replay"), None)), (403, "locked"));
    s.close();
}

#[test]
fn mirrored_matches_keep_the_same_draw_but_not_credentials() {
    let dir = temp();
    let s = Server::open(&dir.path().join("mirror.db"));
    let settings = json!({"agents": 2, "private": true, "live_spectators": true, "seed": "pair 1"});
    let (a, first, seats) = s.start(settings.clone());
    let (b, second, other) = s.start(settings);
    assert_ne!(seats, other);
    assert_ne!(first["host_token"], second["host_token"]);
    assert_ne!(first["spectator_token"], second["spectator_token"]);
    let opening = |u: &str, made: &Value| {
        let (status, replay) = s.get(&format!("{u}/replay"), made["spectator_token"].as_str());
        assert_eq!(status, 200);
        assert!(replay["turns"][0]["worlds"].is_object());
        assert!(replay["game"]["seed"].is_null());
        (replay["civilizations"].clone(), replay["stars"].clone(), replay["turns"][0].clone())
    };
    assert_eq!(opening(&a, &first), opening(&b, &second));
    s.close();
}

#[test]
fn advice_is_read_only_and_reproducible_from_the_requesting_seat() {
    use rand::SeedableRng;
    let dir = temp();
    let s = Server::open(&dir.path().join("advice.db"));
    let (u, made, seats) = s.start(json!({"agents": 2, "stars": 60, "scripted": 2, "live_spectators": true}));
    let url = format!("{u}/advice");
    for token in [None, made["host_token"].as_str(), made["spectator_token"].as_str()] {
        assert!([401,403].contains(&s.get(&url, token).0));
    }
    for token in seats.iter().map(|s| Some(s.as_str())) {
        let (status, result) = s.get(&url, token);
        assert_eq!(status, 200);
        assert_eq!(result["turn"], 1);
        assert_eq!(result["plans"].as_array().unwrap().len(), 6);
        let b: Briefing = serde_json::from_value(s.get(&format!("{u}/briefing"), token).1["briefing"].clone()).unwrap();
        let stars: Vec<StarView> = serde_json::from_value(s.get(&format!("{u}/survey"), token).1["stars"].clone()).unwrap();
        for (i, style) in Style::ALL.into_iter().enumerate() {
            let mut rng = rand_chacha::ChaCha8Rng::seed_from_u64(1);
            let plan = bots::play(style, &b, &stars, &Rules::default(), &mut rng);
            assert_eq!(result["plans"][i], json!({"style":style, "orders":plan.orders}));
            assert_eq!(s.post(&format!("{u}/orders?dry_run=true"), token, json!(plan)).0, 200);
        }
        assert_eq!(s.get(&url, token).1, result);
        assert_eq!(s.get(&format!("{u}/briefing"), token).1["you"]["submitted"], false);
    }
    s.close();
}
