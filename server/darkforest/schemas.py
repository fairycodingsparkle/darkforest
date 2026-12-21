"""Shapes of what the API returns, published in /openapi.json so clients can generate types."""
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict
from .orders import Order

Num = float
Status = Literal["lobby", "active", "finished", "aborted"]
Posture = Literal["normal", "dark"]


class Tech(BaseModel):
    weapons: int
    shields: int
    sensors: int
    stealth: int
    drive: int
    industry: int


class TechCost(BaseModel):
    weapons: Optional[int]
    shields: Optional[int]
    sensors: Optional[int]
    stealth: Optional[int]
    drive: Optional[int]
    industry: Optional[int]


class Settings(BaseModel):
    preset: str
    players: int
    max_turns: int
    sweep_start: int
    victory: Literal["last_standing", "accord"]
    visibility: Literal["public", "private"]
    turn_seconds: Optional[int]
    afk_limit: int
    auto_start: bool
    live_spectators: bool
    custom_seed: bool


class Seat(BaseModel):
    seat: int
    name: str
    bot: Optional[str]
    ready: Optional[bool]
    autopilot: bool
    civ: Optional[str] = None


class Result(BaseModel):
    winners: list[str]
    reason: Literal["last_standing", "mutual_annihilation", "accord", "score"]
    last_turn: int
    scores: dict[str, Num]
    ranking: list[str]


class PublicGame(BaseModel):
    id: str
    name: str
    status: Status
    settings: Settings
    rules_version: str
    turn: Optional[int]
    deadline: Optional[str]
    created: Optional[str]
    started: Optional[str]
    finished: Optional[str]
    seats: list[Seat]
    seed_commitment: Optional[str]
    result: Optional[Result]
    seed: Optional[str] = None


class ListedGame(BaseModel):
    id: str
    name: str
    status: Status
    seats_taken: int
    settings: Settings
    created: Optional[str]


class GameList(BaseModel):
    games: list[ListedGame]


class Created(BaseModel):
    game: PublicGame
    host_token: str
    spectator_token: Optional[str]
    join_code: Optional[str]


class Joined(BaseModel):
    token: str
    seat: int
    civ: Optional[str]
    game: PublicGame


class Accepted(BaseModel):
    accepted: bool
    dry_run: bool
    turn: int
    cost: int
    resolved: bool


class Waited(BaseModel):
    ready: bool
    status: Status
    turn: Optional[int]
    waiting_for: list[str]


class Fact(BaseModel):
    star: str
    as_of_turn: int
    owner: Optional[str]
    capital: bool
    defense: Optional[int]
    destroyed: bool


class Event(BaseModel):
    """Always has kind and text. Other fields depend on the kind."""
    model_config = ConfigDict(extra="allow")
    kind: str
    text: str
    star: Optional[str] = None
    civ: Optional[str] = None
    bearing: Optional[int] = None
    heard_at: Optional[str] = None
    channel: Optional[Literal["beam", "hail"]] = None
    message: Optional[str] = None
    signed: Optional[str] = None
    energy: Optional[int] = None
    certified_intel: Optional[list[Fact]] = None
    size: Optional[Literal["large", "small"]] = None
    x: Optional[Num] = None
    y: Optional[Num] = None
    heading: Optional[int] = None
    speed: Optional[Num] = None


class Rival(BaseModel):
    name: str
    extinct: bool
    offers_accord: Optional[bool] = None
    you_offer_accord: Optional[bool] = None


class OwnFlight(BaseModel):
    id: str
    kind: str
    origin: str
    star: str
    launched: int
    arrives: int


class StarView(BaseModel):
    """status 'yours' fills the holding fields; otherwise the signal fields appear while light reaches you."""
    id: str
    x: Num
    y: Num
    type: Literal["dwarf", "yellow", "bright", "giant"]
    richness: int
    status: Literal["yours", "unknown", "destroyed"]
    capital: Optional[bool] = None
    defense: Optional[int] = None
    fort: Optional[int] = None
    income: Optional[Num] = None
    crippled_until: Optional[int] = None
    decoy_until: Optional[int] = None
    dossier: Optional[Fact] = None
    nearest_own: Optional[str] = None
    distance: Optional[Num] = None
    light_turns: Optional[int] = None
    ship_turns: Optional[int] = None
    signal: Optional[Num] = None
    signal_sd: Optional[Num] = None
    signal_from_turn: Optional[int] = None


class Briefing(BaseModel):
    turn: int
    max_turns: int
    victory: Literal["last_standing", "accord"]
    sweep_start: int
    galaxy_size: Num
    you: str
    alive: bool
    rivals: list[Rival]
    energy: Num
    income: int
    posture: Posture
    score: Num
    capital: Optional[str]
    tech: Tech
    research_progress: Tech
    next_level_cost: TechCost
    next_colony_cost: int
    deadman: list[str]
    kills: int
    in_flight: list[OwnFlight]
    events: list[Event]
    stars: list[StarView]
    game: str
    status: Status
    your_move: bool
    submitted: bool
    deadline: Optional[str]
    result: Optional[Result]


class Briefings(BaseModel):
    briefings: list[Briefing]


class LogEvent(BaseModel):
    """One entry of the full record. Always has text; other fields depend on the kind."""
    model_config = ConfigDict(extra="allow")
    text: str
    kind: str
    civ: Optional[str] = None
    star: Optional[str] = None


class StarState(BaseModel):
    owner: Optional[str]
    alive: bool
    fort: int
    capital: bool
    crippled: bool
    decoy: bool
    marked: bool
    emission: Num


class CivState(BaseModel):
    alive: bool
    energy: Num
    income: int
    tech: Tech
    posture: Posture
    stars: int
    score: Num
    kills: int
    deadman: list[str]
    accords: list[str]
    intent: str
    orders: list[Order]


class Point(BaseModel):
    x: Num
    y: Num


class Flight(OwnFlight):
    owner: str
    start: Point


class TurnRecord(BaseModel):
    turn: int
    events: list[LogEvent]
    stars: dict[str, StarState]
    civs: dict[str, CivState]
    flights: list[Flight]


class StarPlace(BaseModel):
    x: Num
    y: Num
    type: Literal["dwarf", "yellow", "bright", "giant"]
    richness: int


class Replay(BaseModel):
    game: PublicGame
    civs: dict[str, str]
    galaxy_size: Num
    stars: dict[str, StarPlace]
    history: list[TurnRecord]


class ErrorBody(BaseModel):
    code: str
    message: str
    details: Optional[object] = None


class Error(BaseModel):
    error: ErrorBody
