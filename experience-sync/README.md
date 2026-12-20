# experience-sync

Small sync server for the ION Experience (`ion-landing-page/experience/`, live at `demo.ion.id/experience`).
It holds one JSON state per room, so a TV and the phones or tablets driving it stay in step. Python standard library only.

| Call | Purpose |
|---|---|
| `GET  /api/state?room=R&rev=N` | long-poll: returns the state when its revision is not `N`, or after 20s |
| `POST /api/state?room=R` | patch the state |
| `POST /api/ping?room=R` | heartbeat from a screen (`{"role":"tv"\|"ctl","id":"..."}`), so setup can show who is connected |
| `GET  /api/info` | laptop use: the addresses a tablet can open |
| `GET  /healthz` | liveness |

Rooms are created on first use (`[A-Za-z0-9_-]{1,24}`), dropped after 12 hours untouched, and capped at 500.

State is in memory: run exactly one instance (the Cloud Run service pins min = max = 1).

## Run it on a laptop, offline

```
python experience-sync/server.py --static
```

`--static` also serves `ion-landing-page/experience` at `/experience/`. Then open
`http://localhost:8765/experience/display` on the TV and the tablet address it prints on the tablet.
On localhost or a private network the clients use one default room (`main`), so no code is needed.
