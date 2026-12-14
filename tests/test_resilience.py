import unittest

from app.resilience import CircuitBreaker, breaker_for

class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

class CircuitBreakerTest(unittest.TestCase):
    def setUp(self) -> None:
        self.clock = FakeClock()
        self.breaker = CircuitBreaker(failure_threshold=3, recovery_seconds=30, clock=self.clock)

    def test_opens_after_threshold_and_recovers(self) -> None:
        self.assertTrue(self.breaker.allow())
        self.breaker.record_failure()
        self.breaker.record_failure()
        self.assertTrue(self.breaker.allow(), "belum mencapai ambang")
        self.breaker.record_failure()
        self.assertEqual(self.breaker.snapshot()["state"], "open")
        self.assertFalse(self.breaker.allow())

        self.clock.now += 29
        self.assertFalse(self.breaker.allow())
        self.clock.now += 1
        self.assertEqual(self.breaker.snapshot()["state"], "half_open")
        self.assertTrue(self.breaker.allow(), "satu percobaan diizinkan setelah jeda")

    def test_success_closes_and_failure_reopens(self) -> None:
        for _ in range(3):
            self.breaker.record_failure()
        self.clock.now += 30
        self.assertTrue(self.breaker.allow())
        self.breaker.record_success()
        self.assertEqual(self.breaker.snapshot(), {"state": "closed", "failures": 0})
        self.assertTrue(self.breaker.allow())

        for _ in range(3):
            self.breaker.record_failure()
        self.assertFalse(self.breaker.allow())

    def test_upstreams_are_isolated(self) -> None:
        first = breaker_for("http://upstream-a.test/v1")
        second = breaker_for("http://upstream-b.test/v1")
        self.assertIs(first, breaker_for("http://upstream-a.test/v1"))
        self.assertIsNot(first, second)
        for _ in range(first.failure_threshold):
            first.record_failure()
        self.assertFalse(first.allow())
        self.assertTrue(second.allow())

if __name__ == "__main__":
    unittest.main()
