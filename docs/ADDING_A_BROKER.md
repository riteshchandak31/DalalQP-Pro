# Adding a broker

Order code talks to one interface, `BrokerAdapter` in [backend/trade/broker.py](../backend/trade/broker.py). The Angel One version is [backend/trade/angel_broker.py](../backend/trade/angel_broker.py); use it as the worked example.

## Methods to write
| Method | Must do |
|---|---|
| `connect()` | Log in |
| `test()` | Return `(ok, message)` without placing anything |
| `funds()` | Available cash in paise |
| `place(req)` | Send a LIMIT or stop-limit order, tagged with `req.tag` |
| `modify(tag, qty, price_paise, trigger_paise)` | Change a resting order |
| `cancel(tag)` | Cancel it |
| `orders()` | The broker's order book, keyed by your tag |
| `positions()` | Net quantity per symbol |
| `close(req, ref_paise)` | Exit now with a marketable limit order |

Money is in integer paise everywhere.

## Rules you must keep
1. **Idempotent on the tag.** Calling `place` twice with one tag must not create two orders. If a request times out, read the order book before sending again.
2. **The broker's record wins.** Never assume a fill. Report `UNKNOWN` when you do not know.
3. **Locks.** Any order that increases exposure must be refused unless every live lock is open. Exits must always be allowed.
4. **No market orders.**
5. **Rate limits.** Follow the broker's published limits.
6. **Secrets.** Read keys from the backend `.env`, never log them, and check what the broker's SDK logs by itself.

## Wiring it in
1. Add its keys to `.env.example` and to the connections endpoints in [backend/main.py](../backend/main.py).
2. Build it in [backend/runtime.py](../backend/runtime.py) where the Angel adapter is built.
3. Add a market data provider (`MarketDataProvider` in [backend/data/base.py](../backend/data/base.py)) if the broker supplies prices.
4. Copy [tests/test_angel.py](../tests/test_angel.py) and [tests/fakes.py](../tests/fakes.py) and make the same tests pass against a fake of the new SDK.
5. Try it with one share before trusting it.
