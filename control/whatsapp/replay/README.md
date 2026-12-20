# Replay harness for the Wassel line robot

`node control/whatsapp/replay/run.mjs [--root <checkout>] [--out <file.json>] [--only <text>] [--verbose]`

Replays whole orders (order, SMS code, profile, linking, live) against the real `line-orders` handler, robot, DuoPlus
client and device code, on a virtual clock and a local database with Control's real migrations. Free and offline: no
phone, company, AI or network is contacted. `--list runs` plays the four live runs of 16 Dec 2026 from their own recorded screens. The 60 orders, the newer list, the live
runs and the start screens of run 5 are also tests (`test/replay.node.mjs`). `--root` scores another checkout, so a fix has a before and an after.

Real parts: the robot's code; the screens marked recorded (`lineService/fixtures/recorded`); test.app's allowed state
changes (copied from its migration); the worker rules seen in the logs of 16 Dec 2026 (reused until half its life: 200 s of 400 s) and read in edge-runtime v1.79.2; the life is the robot's own WORKER_LIMIT_MS (900 s for line-orders in this code, was 400 s).

Invented parts: how long screens take, the order of rare screens, and every screen never seen live (code wrong, code
expired, PIN, banned, "Please wait", "isn't responding", the launcher). The AI is a stand-in that waits on an empty
screen and hands over on anything else. One phone action takes a fixed time (1.5, 3.4 or 5 s).

It cannot show: a new WhatsApp version or a screen nobody recorded, what WhatsApp decides about a number (SMS limits,
blocks), real network and phone delays, whether DuoPlus really types all characters, or the real gateway. A full score
means the robot handles the cases we thought of. Only live runs prove the rest.