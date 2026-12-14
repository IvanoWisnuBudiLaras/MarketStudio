"""In-process circuit breaker for upstream AI providers.

Menjaga proses API/worker tidak terus menembak provider yang sedang mati.
Per-upstream (dikunci URL target), thread-safe, tanpa dependency eksternal.
"""

import threading
import time
from typing import Callable

DEFAULT_FAILURE_THRESHOLD = 5
DEFAULT_RECOVERY_SECONDS = 30.0
MAX_TRACKED_UPSTREAMS = 32

class CircuitBreaker:
    """Tertutup -> terbuka setelah N kegagalan; terbuka -> uji lagi setelah jeda."""

    def __init__(
        self,
        *,
        failure_threshold: int = DEFAULT_FAILURE_THRESHOLD,
        recovery_seconds: float = DEFAULT_RECOVERY_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.failure_threshold = failure_threshold
        self.recovery_seconds = recovery_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._failures = 0
        self._opened_at: float | None = None

    def allow(self) -> bool:
        with self._lock:
            if self._opened_at is None:
                return True
            return self._clock() - self._opened_at >= self.recovery_seconds

    def record_success(self) -> None:
        with self._lock:
            self._failures = 0
            self._opened_at = None

    def record_failure(self) -> None:
        with self._lock:
            self._failures += 1
            if self._opened_at is not None or self._failures >= self.failure_threshold:
                self._opened_at = self._clock()

    def snapshot(self) -> dict:
        with self._lock:
            if self._opened_at is None:
                state = "closed"
            elif self._clock() - self._opened_at < self.recovery_seconds:
                state = "open"
            else:
                state = "half_open"
            return {"state": state, "failures": self._failures}

_BREAKERS: dict[str, CircuitBreaker] = {}
_BREAKERS_LOCK = threading.Lock()

def breaker_for(upstream: str) -> CircuitBreaker:
    with _BREAKERS_LOCK:
        breaker = _BREAKERS.get(upstream)
        if breaker is None:
            if len(_BREAKERS) >= MAX_TRACKED_UPSTREAMS:
                # ponytail: buang semua bila penuh; upstream nyata sedikit.
                _BREAKERS.clear()
            breaker = _BREAKERS[upstream] = CircuitBreaker()
        return breaker
