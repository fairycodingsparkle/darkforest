"""Shapes of everything a player may submit. Also the source of the API's published JSON schema."""
from typing import Annotated, Literal, Optional, Union
from pydantic import BaseModel, ConfigDict, Field

Star = Annotated[str, Field(pattern=r"^S\d{2}$", examples=["S07"])]
Text = Annotated[str, Field(min_length=1, max_length=600)]
Signed = Annotated[str, Field(max_length=40)]
Tech = Literal["weapons", "shields", "sensors", "stealth", "drive", "industry"]


class Base(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FromStar(Base):
    origin: Optional[Star] = Field(None, description="Which of your stars acts. Default: the nearest one to the target.")


class Research(Base):
    """Fund a technology."""
    type: Literal["research"]
    field: Tech
    energy: int = Field(ge=1, le=100000, strict=True)


class Colonize(FromStar):
    """Send a colony ship."""
    type: Literal["colonize"]
    star: Star


class Redirect(Base):
    """Send one of your colony ships in flight to a different star."""
    type: Literal["redirect"]
    flight: str = Field(max_length=12, description="The ship's id, from in_flight in your briefing.")
    star: Star


class Scrub(Base):
    """Remove a decoy that someone has placed on a star you hold."""
    type: Literal["scrub"]
    star: Star


class Fortify(Base):
    """Add one fortification to a star you hold, effective at once."""
    type: Literal["fortify"]
    star: Star


class Relocate(Base):
    """Make a colony your capital after losing the old one."""
    type: Literal["relocate"]
    star: Star


class Listen(Base):
    """Halve the noise on a star's next reading. Silent."""
    type: Literal["listen"]
    star: Star


class Scan(FromStar):
    """Active scan at light speed. Certain, but the target notices."""
    type: Literal["scan"]
    star: Star


class Probe(FromStar):
    """Slow, quiet spy probe that reports from its target for several turns."""
    type: Literal["probe"]
    star: Star


class Decoy(FromStar):
    """Make a star look active for several turns."""
    type: Literal["decoy"]
    star: Star


class Strike(FromStar):
    """Relativistic weapon: arrives with light, launch is visible to everyone."""
    type: Literal["strike"]
    star: Star


class Missile(FromStar):
    """Slow weapon: almost silent launch, but may be tracked on the way."""
    type: Literal["missile"]
    star: Star


class Broadcast(FromStar):
    """Tell the galaxy, and its hunters, that a star is inhabited."""
    type: Literal["broadcast"]
    star: Star


class Deadman(Base):
    """Stars to broadcast automatically if your capital is destroyed. Replaces any earlier list."""
    type: Literal["deadman"]
    targets: list[Star] = Field(min_length=1, max_length=3)


class Beam(FromStar):
    """Private message to whoever lives at a star, optionally with energy or certified intelligence."""
    type: Literal["beam"]
    star: Star
    text: Text
    signed: Signed = "unsigned"
    energy: int = Field(0, ge=0, le=100000, strict=True, description="Energy to send along. Part of it is lost in transit.")
    relay: Optional[Star] = Field(None, description="Send through an expendable relay at this star. Slower, but the bearing points to the relay and not to you.")
    intel: list[Star] = Field(default_factory=list, max_length=5,
                              description="Stars from your dossier to share. The game certifies these facts as genuine.")


class Hail(FromStar):
    """Message to everyone."""
    type: Literal["hail"]
    text: Text
    signed: Signed = "unsigned"


class Accord(Base):
    """Offer or withdraw an accord. Only matters when the game's victory mode is 'accord'."""
    type: Literal["accord"]
    partner: str = Field(max_length=20)
    active: bool = True


Order = Annotated[Union[Research, Colonize, Redirect, Scrub, Fortify, Relocate, Listen, Scan, Probe, Decoy, Strike, Missile, Broadcast,
                        Deadman, Beam, Hail, Accord], Field(discriminator="type")]


class Submission(Base):
    """One civilization's complete orders for one turn."""
    turn: int = Field(ge=1, strict=True)
    posture: Literal["normal", "dark"] = "normal"
    intent: str = Field("", max_length=4000, description="Private reasoning. Rivals never see it; it appears in the replay.")
    orders: list[Order] = Field(default_factory=list, max_length=30)
