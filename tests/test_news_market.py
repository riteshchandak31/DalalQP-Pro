import json

from backend.agents.news import NewsReader, adjustment, sentiment
from backend.engine import momentum
from backend.trade import metrics

from .helpers import make_desk, step


def reader(rows):
    news = NewsReader(lambda symbol: rows)
    news._download("AAA")
    return news


def test_word_list_scores_headlines():
    assert sentiment("Profit beats estimates, shares surge") == 1
    assert sentiment("Regulator opens fraud probe") == -1
    assert sentiment("Board meets on Tuesday") == 0


def test_news_never_comes_from_the_future():
    rows = [(1000, "Profit surge", "x"), (5000, "Fraud probe", "x")]
    out = reader(rows).read("AAA", 2000)
    assert [h["title"] for h in out["headlines"]] == ["Profit surge"] and out["sentiment"] == 1


def test_old_news_and_no_news_have_no_effect():
    assert reader([(1000, "Profit surge", "x")]).read("AAA", 1000 + 73 * 3600)["sentiment"] == 0
    assert NewsReader().read("AAA", 2000)["source"] == "NONE"


def test_demo_headlines_are_labelled():
    out = NewsReader().read("AAA", 2000, demo=True)
    assert out["source"] == "DEMO" and "(demo)" in out["headlines"][0]["title"]


def test_weight_follows_the_side():
    assert adjustment(1.0, "LONG", 10) == 10
    assert adjustment(1.0, "SHORT", 10) == -10
    assert adjustment(-0.5, "SHORT", 10) == 5


def test_news_changes_the_score_of_a_real_setup():
    plain = make_desk()
    step(plain, 4, 15)
    base = plain.db.trades()[0]
    desk = make_desk()
    desk.news = NewsReader()
    desk.news.read = lambda symbol, t, demo=False: {"symbol": symbol, "sentiment": -0.5, "headlines": [], "source": "YAHOO"}
    step(desk, 4, 15)
    worse = desk.db.trades()
    if worse:
        assert worse[0].score == base.score - 5 and json.loads(worse[0].setup)["news_points"] == -5
    else:
        assert any("News" in why for why in desk.vetoes.values())


def test_demo_strategy_trades_often_and_stays_out_of_real_results():
    desk = make_desk()
    desk.db.put("strategy", "momentum")
    desk.db.put("auto", True)
    for n in range(7, 40):
        step(desk, n, n)
    trades = desk.db.trades()
    assert trades and all(t.fixture for t in trades)
    assert metrics.summarise(trades, 100000)["trades"] == 0
