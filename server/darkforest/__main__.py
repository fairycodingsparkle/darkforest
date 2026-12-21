import argparse
import os


def main():
    p = argparse.ArgumentParser(prog="darkforest", description="Run the Dark Forest game server.")
    p.add_argument("--host", default="127.0.0.1", help="0.0.0.0 lets other machines connect")
    p.add_argument("--port", type=int, default=8700)
    p.add_argument("--db", help="database file (default: ~/.local/share/darkforest/server.db)")
    a = p.parse_args()
    if a.db:
        os.environ["DARKFOREST_DB"] = a.db
    import uvicorn
    # One process only: games live in its memory, with the database as the durable record.
    uvicorn.run("darkforest.app:create_app", factory=True, host=a.host, port=a.port, workers=1, access_log=False, timeout_graceful_shutdown=3)


if __name__ == "__main__":
    main()
