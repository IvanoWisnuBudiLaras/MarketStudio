"""Proses worker mandiri: antrean durable, scheduler, dan shutdown yang rapi.

Dijalankan terpisah dari API (contoh: `python -m app.worker`) sehingga pekerjaan
tidak bergantung pada lifecycle request serverless.
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import threading

from app import jobs
from app.db import resolve_db_config
from app.service import BaselineService

_LOGGER = logging.getLogger("marketstudio.worker")


def build_service() -> BaselineService:
    config = resolve_db_config()
    service = BaselineService(config)
    service.open_postgres_pool()
    return service


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="MarketStudio job worker dan scheduler")
    parser.add_argument("--concurrency", type=int, default=int(os.environ.get("MARKETSTUDIO_WORKER_CONCURRENCY", "2")))
    parser.add_argument("--poll-interval", type=float, default=float(os.environ.get("MARKETSTUDIO_WORKER_POLL", "1.0")))
    parser.add_argument("--with-scheduler", action="store_true", default=os.environ.get("MARKETSTUDIO_WORKER_SCHEDULER", "1") == "1")
    parser.add_argument("--no-scheduler", dest="with_scheduler", action="store_false")
    parser.add_argument("--drain-timeout", type=float, default=float(os.environ.get("MARKETSTUDIO_WORKER_DRAIN_TIMEOUT", "20")))
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    service = build_service()
    jobs.register_default_schedules(service)

    worker = jobs.JobWorker(service, concurrency=args.concurrency, poll_interval=args.poll_interval)
    scheduler = jobs.JobScheduler(service, poll_interval=5.0) if args.with_scheduler else None
    stop = threading.Event()

    def _request_stop(signum, frame):  # noqa: ARG001 - signature dari signal
        _LOGGER.info("Sinyal %s diterima, berhenti dengan rapi", signum)
        stop.set()

    signal.signal(signal.SIGTERM, _request_stop)
    signal.signal(signal.SIGINT, _request_stop)

    worker.start()
    if scheduler is not None:
        scheduler.start()
    _LOGGER.info(
        "Worker %s jalan (concurrency=%s, scheduler=%s)",
        worker.worker_id, args.concurrency, scheduler is not None,
    )
    stop.wait()
    if scheduler is not None:
        scheduler.stop()
    # Pekerjaan yang sedang berjalan diberi waktu selesai; sisanya dipulihkan lewat lease.
    worker.stop(timeout=args.drain_timeout)
    service.close()
    _LOGGER.info("Worker berhenti")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
