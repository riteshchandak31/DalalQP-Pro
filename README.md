# Dalal Pilot '92

A local web app that scans Nifty 50, 100 or 500, picks the 5 strongest and 5 weakest stocks, looks for one price-action setup on them, and draws the entry, stop and targets. You approve each trade, or switch on automation. It trades on paper unless you deliberately open every live lock.

> **Educational software. Not investment advice. Trading can lose money.**
>
> In the replay sample available while this was built, the strategy **lost money after costs**.

![The Ring](screenshots/04-ring-1920x1080.png)

## Set it up in 3 steps

### Windows
1. Install [Python 3.11 or newer](https://www.python.org/downloads/) (tick **Add python.exe to PATH**) and [Node.js 22 LTS](https://nodejs.org/).
2. Open the project folder, click the address bar, type `powershell` and press Enter.
3. Type `python run.py`

### macOS
1. Install [Python 3.11 or newer](https://www.python.org/downloads/) and [Node.js 22 LTS](https://nodejs.org/).
2. Open Terminal, type `cd ` (with a space), drag the project folder onto the window and press Enter.
3. Type `python3 run.py`

The first start installs what it needs and downloads price data, so it takes a few minutes and needs the internet. Your browser then opens. Press **Ctrl+C** in the terminal to stop.

No keys are needed. Without them you get replay of real past sessions, today's delayed prices and paper trading.

## Replay
The bar at the bottom picks a past session and plays it candle by candle. **Next setup** jumps to the next complete setup. Replay sessions are at least 30 days old.

Every screen says what you are looking at: **REPLAY**, **DELAYED**, **LIVE** or **SYNTHETIC**, with the time in IST. SYNTHETIC means there was no internet and no saved data: the prices are made up and never count in your results.

## The desk
Eight steps run left to right above the river, and each lights up only when it has really acted:

Price Feed → Stock Picker → News Reader → Chart Marker → Setup Hunter → Second Opinion → Risk Guard → **You** → Order Desk

Only Second Opinion can use AI. The others follow written rules.

## News
The News Reader scores recent Yahoo headlines with a word list and adds or takes up to 10 points from a setup's score (**Settings → News weight**). Headlines newer than the time on screen are ignored. Yahoo only serves recent news, so replays of older sessions usually have none. Backtests of the 1992 Sweep do not use news.

## Strategies and demo trades
**Strategies** lets you choose what the desk follows, and shows each strategy's profits and losses.
- **The 1992 Sweep:** the real rules. It trades rarely.
- **Demo Momentum:** a dummy strategy that trades often, for demonstrations. It may show made-up headlines marked "(demo)". Its trades are labelled **DEMO**, can never reach a broker, and are left out of your results. In testing it **lost money**, mostly to costs.

To watch trades happen: choose Demo Momentum, switch automation on, and press **Play**.

## Approval
A complete setup appears as a trade slip with quantity, entry, stop, targets, money at risk, costs and a countdown. **Approve** places a paper order. **Tear up** discards it. If you do nothing, it expires.

A slip is not a fill: the order fills only if price later trades through the entry.

## Automation
Click **Manual** in the top bar and confirm. Setups scoring 75 or more are then placed without a click, within your risk limits. A visible **AUTO** lamp stays on. It switches itself off after the Closing Bell, the daily loss limit, a data failure or a restart.

## The Closing Bell (kill switch)
Press and hold it. It cancels resting orders, closes open positions and blocks new ones until you hold it again to release it.

## The books
- **Khata:** your results after all costs, open positions, history, trade replays and CSV export.
- **Records:** backtests on the saved sessions. Fewer than 100 trades is too few to judge anything.
- **Chart Room:** the setup drawn on the chart, and **Why no trade?**
- **Settings:** universe, data source, strategy and risk numbers.

The rules are in [docs/STRATEGY.md](docs/STRATEGY.md).

## Getting keys (optional)
Enter keys on the **Trunk Call** screen. They are saved to the `.env` file on your computer. Never share that file.

### Angel One (live prices and real orders)
1. You need an Angel One account.
2. Sign in to [SmartAPI](https://smartapi.angelbroking.com/) and create an app to get an **API key**. It asks for your static IP.
3. Open **Enable TOTP** on the same site and copy the **secret text** shown with the QR code.
4. Enter the API key, client code, PIN and TOTP secret, press **Save**, then **Test connection**.

Angel changes its site from time to time; follow their current instructions if a link has moved.

### DeepSeek (AI second opinion)
1. Create a key at [platform.deepseek.com](https://platform.deepseek.com/api_keys). It is a paid service, at low cost.
2. Enter it, press **Save**, then **Test connection**.

The AI can only approve or reject a setup the rules found. It cannot change prices or quantity. Without a key, written rules give the second opinion, labelled **RULES**.

## Live trading
**The Angel One connection has only been tested against a stand-in, never a real account.** Treat live mode as untested: watch your broker's own app, and start with one share.

Real orders need all of these, shown on the Trunk Call screen:
1. `LIVE_TRADING_ENABLED=true` in `.env`
2. A passed broker test, with the data source set to Live
3. 20 closed paper trades, and you have opened your net results
4. Your static IP confirmed with the broker
5. **I UNDERSTAND THE RISK** typed in this session

Then choose **BROKER (real money)**. The frame turns red. Automation in live mode asks for a second confirmation. After a restart you are back on paper.

Check the rules that apply to you for API and algorithmic trading with your broker before using it.

## Keyboard
`1` to `8` rooms · `Space` play/pause · `→` step · `J` next setup · `R` recording mode · `M` sound · `T` tour · `Ctrl/Cmd + K` commands · `?` all shortcuts

## Common problems
| Problem | What to do |
|---|---|
| `python` is not recognised | Reinstall Python with **Add to PATH** ticked, or try `py run.py` |
| Python or Node version too old | Install the versions above |
| Install fails | Check your internet, delete the `.venv` folder and `frontend/node_modules`, run again |
| `Already running at ...` | A copy is running. Open that address, or stop it with Ctrl+C first |
| SYNTHETIC banner | No market data could be downloaded. Connect to the internet and restart |
| No trade all day | Normal. Open **Why no trade?** |
| Nifty 100 or 500 is greyed out | Still downloading. Wait a few minutes |
| Broker test fails | Check the four values and that your computer's clock is correct (TOTP depends on it) |
| Want to start over | Stop the app and delete `dalal.db`. This erases your paper history |

## For developers
```
.venv/Scripts/python -m pytest          # backend tests (macOS: .venv/bin/python)
cd frontend
npx tsc --noEmit -p . && npm test       # type check and unit tests
npx playwright install chromium         # once
npx playwright test                     # browser tests; starts its own copy of the app
SHOTS=1 npx playwright test screens     # retake screenshots
```
To add another broker see [docs/ADDING_A_BROKER.md](docs/ADDING_A_BROKER.md). Choices made while building are in [DECISIONS.md](DECISIONS.md).

Made by Sumedh Kumar · SUMEDHHKUMAR.ai
