//! SQLite storage. Every turn is written in one transaction, together with the state needed to continue from it.
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use rusqlite::{Connection, OptionalExtension, Row, params};
use std::{io::{Read, Write}, path::Path, sync::Mutex};

const VERSION: i64 = 1;
const SCHEMA: &str = "
CREATE TABLE games(id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, config TEXT NOT NULL, seed TEXT NOT NULL, state BLOB, turn INTEGER, deadline INTEGER,
  host_hash TEXT NOT NULL, spectator_hash TEXT, join_code TEXT, created INTEGER NOT NULL, started INTEGER, finished INTEGER, outcome TEXT);
CREATE INDEX games_by_status ON games(status, created);
CREATE TABLE seats(game TEXT NOT NULL, seat INTEGER NOT NULL, name TEXT NOT NULL, token_hash TEXT, style TEXT, civ INTEGER, PRIMARY KEY(game, seat)) WITHOUT ROWID;
CREATE TABLE turns(game TEXT NOT NULL, turn INTEGER NOT NULL, orders BLOB NOT NULL, record BLOB NOT NULL, PRIMARY KEY(game, turn)) WITHOUT ROWID;
CREATE TABLE views(game TEXT NOT NULL, civ INTEGER NOT NULL, turn INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(game, civ, turn)) WITHOUT ROWID;
CREATE TABLE pending(game TEXT NOT NULL, civ INTEGER NOT NULL, orders TEXT NOT NULL, PRIMARY KEY(game, civ)) WITHOUT ROWID;
";

pub struct Store(Mutex<Connection>);
type R<T> = rusqlite::Result<T>;

#[derive(Clone, Debug)]
pub struct GameRow {
    pub id: String,
    pub name: String,
    pub status: String,
    pub config: String,
    pub seed: String,
    pub turn: Option<u32>,
    pub deadline: Option<i64>,
    pub host_hash: String,
    pub spectator_hash: Option<String>,
    pub join_code: Option<String>,
    pub created: i64,
    pub started: Option<i64>,
    pub finished: Option<i64>,
    pub outcome: Option<String>,
}
#[derive(Clone, Debug)]
pub struct SeatRow {
    pub seat: u32,
    pub name: String,
    pub token_hash: Option<String>,
    pub style: Option<String>,
    pub civ: Option<usize>,
}
/// Everything one resolved turn changes.
pub struct TurnWrite {
    pub turn: u32,
    pub orders: Vec<u8>,
    pub record: Vec<u8>,
    pub views: Vec<(usize, Vec<u8>)>,
    pub state: Option<Vec<u8>>,
    pub deadline: Option<i64>,
    pub outcome: Option<(String, i64)>,
}

pub fn pack(data: &[u8]) -> Vec<u8> {
    let mut e = GzEncoder::new(Vec::new(), Compression::fast());
    e.write_all(data).expect("writing to memory");
    e.finish().expect("writing to memory")
}
pub fn unpack(data: &[u8]) -> std::io::Result<String> {
    let mut s = String::new();
    GzDecoder::new(data).read_to_string(&mut s)?;
    Ok(s)
}

const COLUMNS: &str = "id, name, status, config, seed, turn, deadline, host_hash, spectator_hash, join_code, created, started, finished, outcome";
fn game(r: &Row) -> R<GameRow> {
    Ok(GameRow { id: r.get(0)?, name: r.get(1)?, status: r.get(2)?, config: r.get(3)?, seed: r.get(4)?, turn: r.get(5)?, deadline: r.get(6)?, host_hash: r.get(7)?, spectator_hash: r.get(8)?, join_code: r.get(9)?, created: r.get(10)?, started: r.get(11)?, finished: r.get(12)?, outcome: r.get(13)? })
}

impl Store {
    pub fn open(path: &Path) -> Result<Store, String> {
        if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
            std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        }
        let go = || -> R<(Connection, i64)> {
            let c = Connection::open(path)?;
            c.pragma_update(None, "journal_mode", "WAL")?;
            c.pragma_update(None, "synchronous", "NORMAL")?;
            c.busy_timeout(std::time::Duration::from_secs(5))?;
            let mut v: i64 = c.pragma_query_value(None, "user_version", |r| r.get(0))?;
            if v == 0 {
                c.execute_batch(&format!("BEGIN; {SCHEMA} PRAGMA user_version = {VERSION}; COMMIT;"))?;
                v = VERSION;
            }
            Ok((c, v))
        };
        let (c, v) = go().map_err(|e| format!("cannot open the database {}: {e}", path.display()))?;
        if v != VERSION {
            return Err(format!("{} was written by another version of the game (schema {v}, this server needs {VERSION}). Use a different --db file.", path.display()));
        }
        Ok(Store(Mutex::new(c)))
    }
    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> R<T>) -> R<T> {
        f(&mut self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }

    pub fn create(&self, g: &GameRow) -> R<()> {
        self.with(|c| c.execute("INSERT INTO games(id,name,status,config,seed,host_hash,spectator_hash,join_code,created) VALUES(?,?,?,?,?,?,?,?,?)", params![g.id, g.name, g.status, g.config, g.seed, g.host_hash, g.spectator_hash, g.join_code, g.created]).map(|_| ()))
    }
    pub fn game(&self, id: &str) -> R<Option<GameRow>> {
        self.with(|c| c.query_row(&format!("SELECT {COLUMNS} FROM games WHERE id=?"), [id], game).optional())
    }
    pub fn seats(&self, id: &str) -> R<Vec<SeatRow>> {
        self.with(|c| c.prepare_cached("SELECT seat,name,token_hash,style,civ FROM seats WHERE game=? ORDER BY seat")?.query_map([id], |r| Ok(SeatRow { seat: r.get(0)?, name: r.get(1)?, token_hash: r.get(2)?, style: r.get(3)?, civ: r.get(4)? }))?.collect())
    }
    pub fn list(&self, status: Option<&str>, limit: u32, offset: u32) -> R<Vec<GameRow>> {
        self.with(|c| c.prepare_cached(&format!("SELECT {COLUMNS} FROM games WHERE join_code IS NULL AND status!='aborted' AND (?1 IS NULL OR status=?1) ORDER BY created DESC, id LIMIT ?2 OFFSET ?3"))?.query_map(params![status, limit, offset], game)?.collect())
    }
    pub fn with_status(&self, status: &str) -> R<Vec<String>> {
        self.with(|c| c.prepare("SELECT id FROM games WHERE status=?")?.query_map([status], |r| r.get(0))?.collect())
    }
    pub fn stale_lobbies(&self, before: i64) -> R<Vec<String>> {
        self.with(|c| c.prepare_cached("SELECT id FROM games WHERE status='lobby' AND created<?")?.query_map([before], |r| r.get(0))?.collect())
    }
    pub fn open_games(&self) -> R<u32> {
        self.with(|c| c.query_row("SELECT count(*) FROM games WHERE status IN ('lobby','active')", [], |r| r.get(0)))
    }
    pub fn sit(&self, id: &str, s: &SeatRow) -> R<()> {
        self.with(|c| c.execute("INSERT INTO seats(game,seat,name,token_hash,style,civ) VALUES(?,?,?,?,?,?)", params![id, s.seat, s.name, s.token_hash, s.style, s.civ]).map(|_| ()))
    }
    /// Start a match: seating, opening views and state, all or nothing.
    pub fn start(&self, id: &str, now: i64, seats: &[SeatRow], w: &TurnWrite) -> R<()> {
        self.with(|c| {
            let tx = c.transaction()?;
            tx.execute("DELETE FROM seats WHERE game=?", [id])?;
            for s in seats {
                tx.execute("INSERT INTO seats(game,seat,name,token_hash,style,civ) VALUES(?,?,?,?,?,?)", params![id, s.seat, s.name, s.token_hash, s.style, s.civ])?;
            }
            tx.execute("UPDATE games SET status='active', started=? WHERE id=?", params![now, id])?;
            Self::write_turn(&tx, id, w)?;
            tx.commit()
        })
    }
    pub fn save_turn(&self, id: &str, w: &TurnWrite) -> R<()> {
        self.with(|c| {
            let tx = c.transaction()?;
            Self::write_turn(&tx, id, w)?;
            tx.commit()
        })
    }
    /// `w.turn` is the turn that was resolved, or 0 for the opening. The views are for the turn after it.
    fn write_turn(tx: &Connection, id: &str, w: &TurnWrite) -> R<()> {
        tx.prepare_cached("INSERT INTO turns(game,turn,orders,record) VALUES(?,?,?,?)")?.execute(params![id, w.turn, w.orders, w.record])?;
        let mut put = tx.prepare_cached("INSERT INTO views(game,civ,turn,data) VALUES(?,?,?,?)")?;
        for (civ, v) in &w.views {
            put.execute(params![id, civ, w.turn + 1, v])?;
        }
        tx.execute("DELETE FROM pending WHERE game=?", [id])?;
        tx.execute("UPDATE games SET state=?, turn=?, deadline=? WHERE id=?", params![w.state, w.turn + 1, w.deadline, id])?;
        if let Some((o, now)) = &w.outcome {
            tx.execute("UPDATE games SET status='finished', outcome=?, finished=? WHERE id=?", params![o, now, id])?;
        }
        Ok(())
    }
    pub fn state(&self, id: &str) -> R<Option<Vec<u8>>> {
        self.with(|c| c.query_row("SELECT state FROM games WHERE id=?", [id], |r| r.get(0)))
    }
    pub fn set_deadline(&self, id: &str, at: Option<i64>) -> R<()> {
        self.with(|c| c.execute("UPDATE games SET deadline=? WHERE id=?", params![at, id]).map(|_| ()))
    }
    pub fn pend(&self, id: &str, civ: usize, orders: &str) -> R<()> {
        self.with(|c| c.prepare_cached("INSERT OR REPLACE INTO pending VALUES(?,?,?)")?.execute(params![id, civ, orders]).map(|_| ()))
    }
    pub fn pending(&self, id: &str) -> R<Vec<(usize, String)>> {
        self.with(|c| c.prepare("SELECT civ, orders FROM pending WHERE game=?")?.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
    }
    pub fn abort(&self, id: &str, now: i64) -> R<()> {
        self.with(|c| c.execute("UPDATE games SET status='aborted', finished=?, state=NULL, deadline=NULL WHERE id=?", params![now, id]).map(|_| ()))
    }
    pub fn view(&self, id: &str, civ: usize, turn: u32) -> R<Option<Vec<u8>>> {
        self.with(|c| c.prepare_cached("SELECT data FROM views WHERE game=? AND civ=? AND turn=?")?.query_row(params![id, civ, turn], |r| r.get(0)).optional())
    }
    pub fn views(&self, id: &str, civ: usize, since: u32, limit: u32) -> R<Vec<Vec<u8>>> {
        self.with(|c| c.prepare_cached("SELECT data FROM views WHERE game=? AND civ=? AND turn>=? ORDER BY turn LIMIT ?")?.query_map(params![id, civ, since, limit], |r| r.get(0))?.collect())
    }
    pub fn records(&self, id: &str, since: u32, limit: u32) -> R<Vec<Vec<u8>>> {
        self.with(|c| c.prepare_cached("SELECT record FROM turns WHERE game=? AND turn>=? ORDER BY turn LIMIT ?")?.query_map(params![id, since, limit], |r| r.get(0))?.collect())
    }
    pub fn ping(&self) -> R<()> {
        self.with(|c| c.query_row("SELECT 1", [], |_| Ok(())))
    }
}
