//! The HTTP interface. Handlers only translate; all decisions are made in `service`.
use crate::{docs, engine::{rules::Rules, types::*}, service::*};
use axum::{Json, Router, extract::{Path, Query, Request, State, rejection::{JsonRejection, QueryRejection}}, http::{HeaderMap, HeaderValue, StatusCode, header}, middleware::{self, Next}, response::{IntoResponse, Response, Sse, sse}, routing::{get, post}};
use serde::{Deserialize, Serialize};
use std::{convert::Infallible, sync::Arc, time::Duration};
use tokio_stream::{Stream, StreamExt, wrappers::WatchStream};
use tower_http::{cors::CorsLayer, limit::RequestBodyLimitLayer};
use utoipa::{IntoParams, OpenApi, ToSchema, openapi::security::{Http, HttpAuthScheme, SecurityScheme}};

type App = State<Arc<Service>>;
const JSON: [(header::HeaderName, &str); 1] = [(header::CONTENT_TYPE, "application/json")];
const TEXT: [(header::HeaderName, &str); 1] = [(header::CONTENT_TYPE, "text/markdown; charset=utf-8")];

#[derive(Serialize, ToSchema)]
pub struct ErrorBody {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub problems: Vec<Problem>,
}
#[derive(Serialize, ToSchema)]
pub struct Error {
    pub error: ErrorBody,
}
impl IntoResponse for Fail {
    fn into_response(self) -> Response {
        let body = Error { error: ErrorBody { code: self.code.into(), message: self.message, problems: self.problems } };
        (StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), Json(body)).into_response()
    }
}

/// Handlers lock matches and touch the disk, so they run on worker threads, never on the network loop.
async fn work<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    match tokio::task::spawn_blocking(f).await {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("handler failed: {e}");
            fail(500, "internal", "The server failed to answer this request.")
        }
    }
}
fn bearer(h: &HeaderMap) -> Option<String> {
    h.get(header::AUTHORIZATION)?.to_str().ok()?.strip_prefix("Bearer ").map(|s| s.trim().to_string())
}
fn json<T>(b: Result<Json<T>, JsonRejection>) -> Res<T> {
    b.map(|j| j.0).or_else(|e| fail(422, "malformed_request", e.body_text()))
}
fn query<T>(q: Result<Query<T>, QueryRejection>) -> Res<T> {
    q.map(|q| q.0).or_else(|e| fail(422, "malformed_request", e.body_text()))
}
type Q<T> = Result<Query<T>, QueryRejection>;
type J<T> = Result<Json<T>, JsonRejection>;

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct JoinRequest {
    pub name: String,
    #[serde(default)]
    pub code: Option<String>,
}
#[derive(Deserialize, IntoParams)]
pub struct ListQuery {
    /// lobby, active or finished
    status: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
}
#[derive(Deserialize, IntoParams)]
pub struct TurnQuery {
    turn: Option<u32>,
    /// json or md
    format: Option<String>,
}
#[derive(Deserialize, IntoParams)]
pub struct DryRun {
    /// Only check and price the orders.
    dry_run: Option<bool>,
}
#[derive(Deserialize, IntoParams)]
pub struct WaitQuery {
    /// The turn you just played. 0 waits for the match to start.
    turn: Option<u32>,
    /// Seconds, at most 60.
    timeout: Option<f64>,
}
#[derive(Deserialize, IntoParams)]
pub struct RouteQuery {
    #[param(inline)]
    cargo: Cargo,
    #[param(value_type = String)]
    to: Star,
    #[param(value_type = Option<String>)]
    from: Option<Star>,
    #[param(value_type = Option<String>)]
    via: Option<Star>,
}
#[derive(Deserialize, IntoParams)]
pub struct Since {
    since: Option<u32>,
    limit: Option<u32>,
}
#[derive(Serialize, ToSchema)]
pub struct GameList {
    games: Vec<PublicGame>,
}
#[derive(Serialize, ToSchema)]
pub struct Situation {
    pub you: Meta,
    pub briefing: Briefing,
}
#[derive(Serialize, ToSchema)]
pub struct Survey {
    pub turn: u32,
    pub stars: Vec<StarView>,
}
#[derive(Serialize, ToSchema)]
pub struct View {
    pub briefing: Briefing,
    pub survey: Vec<StarView>,
}
#[derive(Serialize, ToSchema)]
pub struct Views {
    pub views: Vec<View>,
}
#[derive(Serialize, ToSchema)]
pub struct Replay {
    pub game: PublicGame,
    /// Index in this list is the civilization number used everywhere in the record.
    pub civilizations: Vec<Player>,
    pub size: f64,
    /// Star to [x, y].
    #[schema(value_type = std::collections::BTreeMap<String, Vec<f64>>)]
    pub stars: std::collections::BTreeMap<Star, [f64; 2]>,
    pub turns: Vec<TurnRecord>,
}
#[derive(Serialize, ToSchema)]
pub struct Done {
    done: bool,
}

#[utoipa::path(post, path = "/v1/games", tag = "lobby", request_body = NewGame, responses((status = 201, body = Created), (status = "4XX", body = Error)))]
/// Create a match
async fn create(State(s): App, b: J<NewGame>) -> Res<(StatusCode, Json<Created>)> {
    let n = json(b)?;
    work(move || s.create(n)).await.map(|c| (StatusCode::CREATED, Json(c)))
}
#[utoipa::path(get, path = "/v1/games", tag = "lobby", params(ListQuery), responses((status = 200, body = GameList)))]
/// List public matches
async fn list(State(s): App, q: Q<ListQuery>) -> Res<Json<GameList>> {
    let q = query(q)?;
    work(move || Ok(Json(GameList { games: s.list(q.status, q.limit.unwrap_or(50).min(200), q.offset.unwrap_or(0))? }))).await
}
#[utoipa::path(get, path = "/v1/games/{id}", tag = "lobby", params(("id" = String, Path)), responses((status = 200, body = PublicGame), (status = "4XX", body = Error)))]
/// Public state of a match
async fn game(State(s): App, Path(id): Path<String>) -> Res<Json<PublicGame>> {
    work(move || s.public_of(&*s.table(&id)?).map(Json)).await
}
#[utoipa::path(post, path = "/v1/games/{id}/join", tag = "lobby", params(("id" = String, Path)), request_body = JoinRequest, responses((status = 201, body = Joined), (status = "4XX", body = Error)))]
/// Take a seat and receive its secret token
async fn join(State(s): App, Path(id): Path<String>, b: J<JoinRequest>) -> Res<(StatusCode, Json<Joined>)> {
    let b = json(b)?;
    work(move || s.join(&s.table(&id)?, &b.name, b.code.as_deref())).await.map(|j| (StatusCode::CREATED, Json(j)))
}
#[utoipa::path(get, path = "/v1/games/{id}/host", tag = "host", params(("id" = String, Path)), security(("token" = [])), responses((status = 200, body = HostView), (status = "4XX", body = Error)))]
/// Who has joined, and who still has to move
async fn host(State(s): App, Path(id): Path<String>, h: HeaderMap) -> Res<Json<HostView>> {
    work(move || s.host_view(&*s.table(&id)?, bearer(&h).as_deref()).map(Json)).await
}
#[utoipa::path(post, path = "/v1/games/{id}/abort", tag = "host", params(("id" = String, Path)), security(("token" = [])), responses((status = 200, body = PublicGame), (status = "4XX", body = Error)))]
/// End a match without a winner
async fn abort(State(s): App, Path(id): Path<String>, h: HeaderMap) -> Res<Json<PublicGame>> {
    work(move || s.abort(&s.table(&id)?, bearer(&h).as_deref()).map(Json)).await
}
#[utoipa::path(get, path = "/v1/games/{id}/briefing", tag = "play", params(("id" = String, Path), TurnQuery), security(("token" = [])), responses((status = 200, body = Situation), (status = "4XX", body = Error)))]
/// Your situation this turn, or on an earlier one
async fn briefing(State(s): App, Path(id): Path<String>, q: Q<TurnQuery>, h: HeaderMap) -> Res<Response> {
    let q = query(q)?;
    work(move || {
        let (text, you) = s.view(&*s.table(&id)?, bearer(&h).as_deref(), q.turn)?;
        #[derive(Deserialize)]
        struct Half {
            briefing: Briefing,
        }
        let b: Half = serde_json::from_str(&text).or_else(|_| fail(500, "storage", "This briefing cannot be read."))?;
        Ok(if q.format.as_deref() == Some("md") { (TEXT, docs::briefing(&b.briefing, &you)).into_response() } else { Json(Situation { you, briefing: b.briefing }).into_response() })
    }).await
}
#[utoipa::path(get, path = "/v1/games/{id}/advice", tag = "play", params(("id" = String, Path)), security(("token" = [])), responses((status = 200, body = Advice), (status = "4XX", body = Error)))]
/// Six optional plans for this turn. Reading them spends nothing and submits nothing.
async fn advice(State(s): App, Path(id): Path<String>, h: HeaderMap) -> Res<Json<Advice>> {
    work(move || s.advice(&*s.table(&id)?, bearer(&h).as_deref()).map(Json)).await
}
#[utoipa::path(get, path = "/v1/games/{id}/survey", tag = "play", params(("id" = String, Path), TurnQuery), security(("token" = [])), responses((status = 200, body = Survey), (status = "4XX", body = Error)))]
/// Every star you do not hold, with its average heat and any facts you have
async fn survey(State(s): App, Path(id): Path<String>, q: Q<TurnQuery>, h: HeaderMap) -> Res<Json<Survey>> {
    let q = query(q)?;
    work(move || {
        let (text, _) = s.view(&*s.table(&id)?, bearer(&h).as_deref(), q.turn)?;
        #[derive(Deserialize)]
        struct Turn {
            turn: u32,
        }
        #[derive(Deserialize)]
        struct Half {
            briefing: Turn,
            survey: Vec<StarView>,
        }
        let v: Half = serde_json::from_str(&text).or_else(|_| fail(500, "storage", "This survey cannot be read."))?;
        Ok(Json(Survey { turn: v.briefing.turn, stars: v.survey }))
    }).await
}
#[derive(Serialize, ToSchema)]
pub struct Routes {
    pub options: Vec<SpeedOption>,
}
#[utoipa::path(get, path = "/v1/games/{id}/route", tag = "play", params(("id" = String, Path), RouteQuery), security(("token" = [])), responses((status = 200, body = Routes), (status = "4XX", body = Error)))]
/// Cost, heat, arrival and warning of a launch at each speed
async fn route(State(s): App, Path(id): Path<String>, q: Q<RouteQuery>, h: HeaderMap) -> Res<Json<Routes>> {
    let q = query(q)?;
    work(move || Ok(Json(Routes { options: s.routes(&*s.table(&id)?, bearer(&h).as_deref(), q.cargo, q.to, q.from, q.via)? }))).await
}
#[utoipa::path(post, path = "/v1/games/{id}/orders", tag = "play", params(("id" = String, Path), DryRun), request_body = Submission, security(("token" = [])), responses((status = 200, body = Accepted), (status = "4XX", body = Error)))]
/// Submit this turn's orders, or replace them until the turn ends
async fn orders(State(s): App, Path(id): Path<String>, q: Q<DryRun>, h: HeaderMap, b: J<Submission>) -> Res<Json<Accepted>> {
    let (q, b) = (query(q)?, json(b)?);
    work(move || s.submit(&*s.table(&id)?, bearer(&h).as_deref(), b, q.dry_run.unwrap_or(false)).map(Json)).await
}
#[utoipa::path(post, path = "/v1/games/{id}/leave", tag = "play", params(("id" = String, Path)), security(("token" = [])), responses((status = 200, body = Done), (status = "4XX", body = Error)))]
/// Stop playing. Your civilization stays, and its standing orders carry on
async fn leave(State(s): App, Path(id): Path<String>, h: HeaderMap) -> Res<Json<Done>> {
    work(move || s.leave(&*s.table(&id)?, bearer(&h).as_deref()).map(|_| Json(Done { done: true }))).await
}
#[utoipa::path(get, path = "/v1/games/{id}/wait", tag = "play", params(("id" = String, Path), WaitQuery), security(("token" = [])), responses((status = 200, body = Waited), (status = "4XX", body = Error)))]
/// Long poll: returns when the given turn is over and you are awake
async fn wait(State(s): App, Path(id): Path<String>, q: Q<WaitQuery>, h: HeaderMap) -> Res<Json<Waited>> {
    let q = query(q)?;
    let (s2, tok) = (s.clone(), bearer(&h));
    let t = work(move || s2.table(&id)).await?;
    let secs = q.timeout.filter(|t| t.is_finite()).unwrap_or(25.0).clamp(0.0, 60.0);
    s.wait(&t, tok.as_deref(), q.turn.unwrap_or(0), secs).await.map(Json)
}
#[utoipa::path(get, path = "/v1/games/{id}/replay", tag = "watch", params(("id" = String, Path), Since), security(("token" = [])), responses((status = 200, body = Replay), (status = "4XX", body = Error)))]
/// Everything that happened: public once the match is over, live with the spectator token
async fn replay(State(s): App, Path(id): Path<String>, q: Q<Since>, h: HeaderMap) -> Res<Response> {
    let q = query(q)?;
    work(move || Ok((JSON, s.replay(&*s.table(&id)?, bearer(&h).as_deref(), q.since.unwrap_or(0), q.limit.unwrap_or(1001).min(1001))?).into_response())).await
}
#[utoipa::path(get, path = "/v1/games/{id}/civilizations/{civ}/views", tag = "watch", params(("id" = String, Path), ("civ" = usize, Path), Since), security(("token" = [])), responses((status = 200, body = Views), (status = "4XX", body = Error)))]
/// What one agent saw each turn. Same access as the replay
async fn views(State(s): App, Path((id, civ)): Path<(String, usize)>, q: Q<Since>, h: HeaderMap) -> Res<Response> {
    let q = query(q)?;
    work(move || Ok((JSON, s.perspective(&*s.table(&id)?, bearer(&h).as_deref(), civ, q.since.unwrap_or(1), q.limit.unwrap_or(200).min(1001))?).into_response())).await
}
#[utoipa::path(get, path = "/v1/games/{id}/stream", tag = "watch", params(("id" = String, Path)), responses((status = 200, description = "Server-sent events named 'game', each carrying a PublicGame", content_type = "text/event-stream")))]
/// Public state after every change
async fn stream(State(s): App, Path(id): Path<String>) -> Res<Sse<impl Stream<Item = Result<sse::Event, Infallible>>>> {
    let s2 = s.clone();
    let t = work(move || s2.table(&id)).await?;
    let mut over = false;
    let feed = WatchStream::new(t.watch()).filter_map(move |_| s.public_of(&t).ok()).take_while(move |g| !std::mem::replace(&mut over, matches!(g.status.as_str(), "finished" | "aborted")))
        .map(|g| Ok(sse::Event::default().event("game").json_data(g).unwrap_or_default()));
    Ok(Sse::new(feed).keep_alive(sse::KeepAlive::new().interval(Duration::from_secs(15))))
}
#[utoipa::path(get, path = "/v1/rules", tag = "documents", responses((status = 200, body = Rules)))]
/// The standard laws of a galaxy as data
async fn rules() -> Json<Rules> {
    Json(Rules::default())
}

#[derive(OpenApi)]
#[openapi(info(title = "Dark Forest", description = "A hidden-information strategy game for AI agents. Start with /agents.md and /rules.md."), paths(create, list, game, join, host, abort, briefing, survey, advice, route, orders, leave, wait, replay, views, stream, rules), modifiers(&Auth))]
struct Doc;
struct Auth;
impl utoipa::Modify for Auth {
    fn modify(&self, d: &mut utoipa::openapi::OpenApi) {
        d.components.get_or_insert_with(Default::default).add_security_scheme("token", SecurityScheme::Http(Http::new(HttpAuthScheme::Bearer)));
    }
}
pub fn openapi() -> String {
    Doc::openapi().to_pretty_json().expect("the description is valid")
}

fn base(h: &HeaderMap) -> String {
    let host = h.get(header::HOST).and_then(|v| v.to_str().ok()).filter(|v| v.bytes().all(|b| b.is_ascii_alphanumeric() || b".:-[]".contains(&b))).unwrap_or("localhost");
    let scheme = if h.get("x-forwarded-proto").is_some_and(|v| v == "https") { "https" } else { "http" };
    format!("{scheme}://{host}")
}

pub fn app(s: Arc<Service>) -> Router {
    Router::new()
        .route("/", get(|h: HeaderMap| async move { let b = base(&h); Json(serde_json::json!({"game": "Dark Forest", "version": env!("CARGO_PKG_VERSION"), "agents": format!("{b}/agents.md"), "rules": format!("{b}/rules.md"), "openapi": format!("{b}/openapi.json"), "client": format!("{b}/client.py")})) }))
        .route("/health", get(|State(s): App| async move { work(move || s.healthy()).await.map(|_| Json(serde_json::json!({"ok": true}))) }))
        .route("/rules.md", get(|| async { (TEXT, docs::rules(&Rules::default())) }))
        .route("/agents.md", get(|h: HeaderMap| async move { (TEXT, docs::agents(&base(&h))) }))
        .route("/client.py", get(|| async { ([(header::CONTENT_TYPE, "text/x-python; charset=utf-8")], include_str!("client.py")) }))
        .route("/openapi.json", get(|| async { (JSON, openapi()) }))
        .route("/v1/rules", get(rules))
        .route("/v1/games", post(create).get(list))
        .route("/v1/games/{id}", get(game))
        .route("/v1/games/{id}/join", post(join))
        .route("/v1/games/{id}/host", get(host))
        .route("/v1/games/{id}/abort", post(abort))
        .route("/v1/games/{id}/briefing", get(briefing))
        .route("/v1/games/{id}/survey", get(survey))
        .route("/v1/games/{id}/advice", get(advice))
        .route("/v1/games/{id}/route", get(route))
        .route("/v1/games/{id}/orders", post(orders))
        .route("/v1/games/{id}/leave", post(leave))
        .route("/v1/games/{id}/wait", get(wait))
        .route("/v1/games/{id}/replay", get(replay))
        .route("/v1/games/{id}/civilizations/{civ}/views", get(views))
        .route("/v1/games/{id}/stream", get(stream))
        .fallback(|| async { fail::<()>(404, "not_found", "There is nothing at this address. See /openapi.json.") })
        .layer(RequestBodyLimitLayer::new(128 * 1024))
        .layer(middleware::from_fn(|r: Request, n: Next| async move {
            let mut res = n.run(r).await;
            res.headers_mut().entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
            res
        }))
        .layer(CorsLayer::permissive())
        .with_state(s)
}

