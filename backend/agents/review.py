"""The Second Opinion: an optional DeepSeek second opinion, with a rule-based fallback labelled RULES.

It can only approve or reject. Entry, stop, targets and quantity never come from the model.
"""
from __future__ import annotations

import json
import logging
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

log = logging.getLogger("dalal.review")


class Review(BaseModel):
    decision: Literal["APPROVE", "REJECT"]
    reasons: list[str] = Field(default_factory=list, max_length=8)
    main_risk: str = ""
    plain_english: str = ""


PROMPT = """You are a cautious second-opinion reviewer for an intraday price-action setup on an Indian stock.
You receive computed facts only. You cannot change the entry, stop, targets or quantity.
Reply with a single json object and nothing else, exactly in this shape (example json):
{"decision": "APPROVE", "reasons": ["trend and structure agree"], "main_risk": "the index is weakening", "plain_english": "One or two plain sentences."}
decision must be "APPROVE" or "REJECT"."""


def rules_review(facts: dict) -> dict:
    """Deterministic review used when no AI is configured or the AI fails."""
    worries = []
    if facts.get("stop_distance_pct", 0) > 1.2:
        worries.append(f"wide stop ({facts['stop_distance_pct']:.2f}%)")
    if facts.get("relative_volume", 1) < 0.7:
        worries.append(f"thin relative volume ({facts['relative_volume']:.2f}x)")
    nifty = facts.get("nifty_change_pct") or 0
    if (facts.get("side") == "LONG" and nifty < -0.7) or (facts.get("side") == "SHORT" and nifty > 0.7):
        worries.append(f"Nifty 50 is moving hard the other way ({nifty:+.2f}%)")
    good = [f"setup score {facts.get('score')}", f"level: {facts.get('level')}"]
    return {
        "decision": "REJECT" if worries else "APPROVE",
        "reasons": worries or good,
        "main_risk": worries[0] if worries else "A second sweep can take the stop before the move resumes.",
        "plain_english": ("Rule check says pass: " + "; ".join(worries) + ".") if worries
        else "Rule check found nothing against this setup. It can still lose.",
        "source": "RULES",
    }


class Reviewer:
    def __init__(self, db, env=lambda: {}, client_factory=None, timeout: float = 8.0, use_ai: bool = True):
        self.db = db
        self.env = env
        self.client_factory = client_factory
        self.timeout = timeout
        self.use_ai = use_ai

    def _client(self, env: dict):
        if self.client_factory:
            return self.client_factory(env)
        from openai import OpenAI

        return OpenAI(api_key=env["DEEPSEEK_API_KEY"], base_url=env.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com",
                      timeout=self.timeout, max_retries=0)

    def _ask(self, env: dict, facts: dict) -> Review:
        response = self._client(env).chat.completions.create(
            model=env.get("DEEPSEEK_MODEL") or "deepseek-flash",
            messages=[{"role": "system", "content": PROMPT},
                      {"role": "user", "content": "Facts as json:\n" + json.dumps(facts, sort_keys=True)}],
            response_format={"type": "json_object"},
            extra_body={"thinking": {"type": "disabled"}},
            max_tokens=400,
            temperature=0.2,
        )
        content = (response.choices[0].message.content or "").strip()
        if not content:
            raise ValueError("empty response")
        return Review.model_validate_json(content)

    def review(self, key: str, facts: dict) -> dict:
        env = self.env()
        if not self.use_ai or not env.get("DEEPSEEK_API_KEY"):
            return rules_review(facts)
        cached = self.db.get(f"review:{key}")
        if cached:
            return cached
        error = ""
        for attempt in (1, 2):
            try:
                out = self._ask(env, facts).model_dump() | {"source": "AI"}
                self.db.put(f"review:{key}", out)
                return out
            except (ValidationError, ValueError) as exc:
                error = "invalid reply"
                log.warning("AI review attempt %d: %s", attempt, type(exc).__name__)
            except Exception as exc:  # timeout, rate limit, auth, network
                error = type(exc).__name__
                log.warning("AI review attempt %d failed: %s", attempt, error)
        out = rules_review(facts) | {"ai_error": error}
        self.db.put(f"review:{key}", out)
        return out
