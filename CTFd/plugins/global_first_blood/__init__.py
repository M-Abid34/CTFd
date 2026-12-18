"""
Global First Blood plugin for CTFd 3.8.x.

Tracks 1st / 2nd / 3rd blood for every challenge type (standard, dynamic,
container, ...) and optionally awards configurable bonus points per placement.
Top 3 bloods are returned in challenge API responses for challenge cards and
per-account blood counts are returned in scoreboard API responses.
"""
import json
import re
from collections import defaultdict
from datetime import datetime

from flask import current_app, request
from sqlalchemy import inspect, text

from CTFd.cache import clear_challenges, clear_standings
from CTFd.models import Awards, Challenges, Solves, Teams, Users, db
from CTFd.utils import get_config
from CTFd.utils.modes import generate_account_url, get_model
from CTFd.utils.plugins import register_stylesheet

BONUS_FIELDS = (
    "first_blood_bonus_1",
    "first_blood_bonus_2",
    "first_blood_bonus_3",
)
PLACE_LABELS = {1: "1st", 2: "2nd", 3: "3rd"}
PLACE_MEDALS = {1: "🥇", 2: "🥈", 3: "🥉"}
PLACE_ICONS = {1: "medal-1st", 2: "medal-2nd", 3: "medal-3rd"}
PLACE_KEYS = {1: "first", 2: "second", 3: "third"}


class FirstBlood(db.Model):
    __tablename__ = "gfb_bloods"

    id = db.Column(db.Integer, primary_key=True)
    challenge_id = db.Column(
        db.Integer,
        db.ForeignKey("challenges.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    solve_id = db.Column(
        db.Integer,
        db.ForeignKey("solves.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = db.Column(db.Integer, nullable=True)
    team_id = db.Column(db.Integer, nullable=True)
    account_id = db.Column(db.Integer, nullable=False, index=True)
    place = db.Column(db.Integer, nullable=False)
    bonus = db.Column(db.Integer, nullable=False, default=0)
    award_id = db.Column(
        db.Integer,
        db.ForeignKey("awards.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    __table_args__ = (
        db.UniqueConstraint("challenge_id", "place", name="uq_gfb_challenge_place"),
        db.UniqueConstraint("challenge_id", "solve_id", name="uq_gfb_challenge_solve"),
    )


class FirstBloodAward(Awards):
    __tablename__ = "gfb_awards"
    __mapper_args__ = {"polymorphic_identity": "first_blood"}

    id = db.Column(
        db.Integer,
        db.ForeignKey("awards.id", ondelete="CASCADE"),
        primary_key=True,
    )
    # Deliberately no FK constraint: the award row must survive a challenge
    # deletion long enough for the plugin's after-request cleanup to remove it.
    challenge_id = db.Column(db.Integer, nullable=True, index=True)


def ensure_schema():
    """Add the bonus columns to an existing challenges table if missing."""
    inspector = inspect(db.engine)
    if "challenges" not in inspector.get_table_names():
        return
    existing = {column["name"] for column in inspector.get_columns("challenges")}
    missing = [field for field in BONUS_FIELDS if field not in existing]
    if not missing:
        return
    for field in missing:
        db.session.execute(
            text(f"ALTER TABLE challenges ADD COLUMN {field} INTEGER DEFAULT 0")
        )
    db.session.commit()


def _mode():
    return get_config("user_mode") or "users"


def _challenge_bonus(challenge, place):
    field = f"first_blood_bonus_{place}"
    try:
        value = int(getattr(challenge, field, 0) or 0)
    except (TypeError, ValueError):
        value = 0
    return max(0, value)


def _solve_account_id(solve, mode):
    return solve.team_id if mode == "teams" else solve.user_id


def _valid_solves_for_challenge(challenge_id):
    model = get_model()
    return (
        Solves.query.join(model, Solves.account_id == model.id)
        .filter(
            Solves.challenge_id == challenge_id,
            model.hidden == False,  # noqa: E712
            model.banned == False,  # noqa: E712
        )
        .order_by(Solves.id.asc())
        .all()
    )


def _delete_awards_for_challenge(challenge_id):
    awards = FirstBloodAward.query.filter_by(challenge_id=challenge_id).all()
    for award in awards:
        db.session.delete(award)


def recalculate_challenge(challenge, commit=True):
    """Rebuild the top-3 bloods and optional bonus awards for one challenge."""
    if challenge is None:
        return
    mode = _mode()

    _delete_awards_for_challenge(challenge.id)
    for blood in FirstBlood.query.filter_by(challenge_id=challenge.id).all():
        db.session.delete(blood)
    db.session.flush()

    valid_solves = _valid_solves_for_challenge(challenge.id)
    for place, solve in enumerate(valid_solves[:3], start=1):
        bonus = _challenge_bonus(challenge, place)
        account_id = _solve_account_id(solve, mode)
        award_id = None
        if bonus > 0:
            label = PLACE_LABELS[place]
            award = FirstBloodAward(
                challenge_id=challenge.id,
                user_id=solve.user_id,
                team_id=solve.team_id,
                name=f"{label} blood for {challenge.name}",
                description=f"Bonus points for being the {label} to solve the challenge",
                category="First Blood",
                date=solve.date,
                value=bonus,
                icon=PLACE_ICONS[place],
            )
            db.session.add(award)
            db.session.flush()
            award_id = award.id

        db.session.add(
            FirstBlood(
                challenge_id=challenge.id,
                solve_id=solve.id,
                user_id=solve.user_id,
                team_id=solve.team_id,
                account_id=account_id,
                place=place,
                bonus=bonus,
                award_id=award_id,
            )
        )

    if commit:
        db.session.commit()


def cleanup_orphan_awards():
    """Remove first-blood awards whose challenge no longer exists."""
    challenge_ids = {c.id for c in Challenges.query.with_entities(Challenges.id).all()}
    changed = False
    for award in FirstBloodAward.query.all():
        if award.challenge_id not in challenge_ids:
            db.session.delete(award)
            changed = True
    if changed:
        db.session.commit()


def recalculate_all_challenges():
    challenges = Challenges.query.order_by(Challenges.id.asc()).all()
    for challenge in challenges:
        recalculate_challenge(challenge, commit=False)
    db.session.commit()
    cleanup_orphan_awards()


def _account_names(account_ids):
    mode = _mode()
    model = Users if mode == "users" else Teams
    ids = {int(i) for i in account_ids if i is not None}
    if not ids:
        return {}
    rows = model.query.filter(model.id.in_(ids)).all()
    return {row.id: row.name for row in rows}


def _account_url(account_id):
    try:
        return generate_account_url(account_id=account_id)
    except Exception:
        return "#"


def _first_bloods_for_challenge_ids(challenge_ids):
    challenge_ids = [int(cid) for cid in challenge_ids]
    if not challenge_ids:
        return {}
    bloods = (
        FirstBlood.query.filter(FirstBlood.challenge_id.in_(challenge_ids))
        .order_by(FirstBlood.challenge_id.asc(), FirstBlood.place.asc())
        .all()
    )
    names = _account_names([blood.account_id for blood in bloods])
    grouped = defaultdict(list)
    for blood in bloods:
        grouped[blood.challenge_id].append(
            {
                "place": blood.place,
                "label": PLACE_LABELS.get(blood.place, f"{blood.place}th"),
                "medal": PLACE_MEDALS.get(blood.place, "🩸"),
                "account_id": blood.account_id,
                "name": names.get(blood.account_id, "Unknown"),
                "account_url": _account_url(blood.account_id),
                "bonus": blood.bonus,
            }
        )
    return grouped


def _scoreboard_counts():
    rows = (
        db.session.query(
            FirstBlood.account_id,
            FirstBlood.place,
            db.func.count(FirstBlood.id),
        )
        .group_by(FirstBlood.account_id, FirstBlood.place)
        .all()
    )
    counts = {}
    for account_id, place, count in rows:
        entry = counts.setdefault(
            account_id,
            {"total": 0, "first": 0, "second": 0, "third": 0, "summary": ""},
        )
        entry["total"] += int(count)
        key = PLACE_KEYS.get(place)
        if key:
            entry[key] = int(count)
    for entry in counts.values():
        parts = []
        if entry["first"]:
            parts.append(f"1st × {entry['first']}")
        if entry["second"]:
            parts.append(f"2nd × {entry['second']}")
        if entry["third"]:
            parts.append(f"3rd × {entry['third']}")
        entry["summary"] = " · ".join(parts)
    return counts


def _replace_json(response, payload):
    response.set_data(json.dumps(payload, ensure_ascii=False))
    response.mimetype = "application/json"
    return response


def _handle_after_request(response):
    path = request.path
    method = request.method

    # 1. A correct flag attempt can come from any challenge type.
    if method == "POST" and path.rstrip("/") == "/api/v1/challenges/attempt":
        if response.is_json:
            payload = response.get_json(silent=True) or {}
            data = payload.get("data") if isinstance(payload, dict) else None
            if (
                isinstance(payload, dict)
                and payload.get("success")
                and isinstance(data, dict)
                and data.get("status") == "correct"
            ):
                request_data = request.get_json(silent=True) or request.form or {}
                challenge_id = request_data.get("challenge_id")
                if challenge_id is not None:
                    challenge = Challenges.query.filter_by(
                        id=int(challenge_id)
                    ).first()
                    if challenge is not None:
                        recalculate_challenge(challenge)
                        clear_standings()
                        clear_challenges()

    # 2. Admin challenge edits recalculate bloods; deletes clean up awards.
    match = re.match(r"^/api/v1/challenges/(\d+)$", path.rstrip("/"))
    if match and response.status_code == 200:
        challenge_id = int(match.group(1))
        if method == "PATCH":
            challenge = Challenges.query.filter_by(id=challenge_id).first()
            if challenge is not None:
                recalculate_challenge(challenge)
                clear_standings()
                clear_challenges()
        elif method == "DELETE":
            _delete_awards_for_challenge(challenge_id)
            db.session.commit()
            clear_standings()
            clear_challenges()

    # 3. Hiding/banning/deleting a user or team shifts placements.
    if (
        method in ("PATCH", "PUT", "DELETE")
        and re.match(r"^/api/v1/(users|teams)/\d+$", path.rstrip("/"))
        and response.status_code == 200
    ):
        recalculate_all_challenges()
        clear_standings()
        clear_challenges()

    # 4. Enrich read-only API responses consumed by the theme.
    if method == "GET" and response.is_json and response.status_code == 200:
        clean_path = path.rstrip("/")
        if clean_path == "/api/v1/challenges":
            payload = response.get_json(silent=True)
            if (
                isinstance(payload, dict)
                and payload.get("success")
                and isinstance(payload.get("data"), list)
            ):
                challenge_ids = [
                    entry["id"]
                    for entry in payload["data"]
                    if isinstance(entry, dict)
                    and isinstance(entry.get("id"), int)
                    and entry.get("type") != "hidden"
                ]
                bloods = _first_bloods_for_challenge_ids(challenge_ids)
                for entry in payload["data"]:
                    if isinstance(entry, dict) and isinstance(entry.get("id"), int):
                        entry["first_bloods"] = bloods.get(entry["id"], [])
                _replace_json(response, payload)

        elif re.match(r"^/api/v1/challenges/\d+$", clean_path):
            payload = response.get_json(silent=True)
            if (
                isinstance(payload, dict)
                and payload.get("success")
                and isinstance(payload.get("data"), dict)
                and isinstance(payload["data"].get("id"), int)
            ):
                cid = payload["data"]["id"]
                payload["data"]["first_bloods"] = _first_bloods_for_challenge_ids(
                    [cid]
                ).get(cid, [])
                _replace_json(response, payload)

        elif clean_path == "/api/v1/scoreboard":
            payload = response.get_json(silent=True)
            if (
                isinstance(payload, dict)
                and payload.get("success")
                and isinstance(payload.get("data"), list)
            ):
                counts = _scoreboard_counts()
                empty = {
                    "total": 0,
                    "first": 0,
                    "second": 0,
                    "third": 0,
                    "summary": "",
                }
                for entry in payload["data"]:
                    if isinstance(entry, dict):
                        entry["first_bloods"] = counts.get(
                            entry.get("account_id"), dict(empty)
                        )
                _replace_json(response, payload)

    return response


def load(app):
    ensure_schema()
    app.db.create_all()
    register_stylesheet("/plugins/global_first_blood/assets/frontend.css")

    @app.after_request
    def global_first_blood_after_request(response):
        try:
            return _handle_after_request(response)
        except Exception:
            db.session.rollback()
            current_app.logger.exception("global_first_blood after_request failed")
            return response

    try:
        recalculate_all_challenges()
    except Exception:
        db.session.rollback()
        current_app.logger.exception("global_first_blood initial recalculation failed")

    current_app.logger.info("Global First Blood plugin loaded")
