"""HTTP server for MarketStudio Issue #5 runnable baseline."""

from __future__ import annotations

import json
import os
import re
import uuid
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from app.ai_review import is_public_mode
from app.db import (
    DEFAULT_DB_PATH,
    DatabaseConfig,
    init_db,
    resolve_db_config,
)
from app.domain import DomainError, is_transaction_write_permitted
from app.image_9router import generate_9router_image, list_image_models
from app.service import BaselineService

WEB_INDEX_PATH = Path(__file__).resolve().parent / "web" / "index.html"
BRAND_ASSETS_PATH = WEB_INDEX_PATH.parents[2] / "assets" / "branding"
BRAND_ASSETS = {
    "/brand/lockup.png": BRAND_ASSETS_PATH / "marketstudio-lockup.png",
    "/brand/mark.png": BRAND_ASSETS_PATH / "marketstudio-mark.png",
    "/brand/logo.png": BRAND_ASSETS_PATH / "logo-reference.png",
}
_RE_OFFERINGS = re.compile(r"^/v1/workspaces/([^/]+)/offerings$")
_RE_OFFERING_DETAIL = re.compile(r"^/v1/workspaces/([^/]+)/offerings/([^/]+)$")
_RE_OFFERING_ARCHIVE = re.compile(r"^/v1/workspaces/([^/]+)/offerings/([^/]+)/archive$")
_RE_OFFERING_UNARCHIVE = re.compile(r"^/v1/workspaces/([^/]+)/offerings/([^/]+)/unarchive$")
_RE_OFFERING_PRICING = re.compile(r"^/v1/workspaces/([^/]+)/offerings/([^/]+)/pricing$")
_RE_OFFERING_PRICING_DECISIONS = re.compile(r"^/v1/workspaces/([^/]+)/offerings/([^/]+)/pricing-decisions$")
_RE_PURCHASES = re.compile(r"^/v1/workspaces/([^/]+)/purchases$")
_RE_SALES = re.compile(r"^/v1/workspaces/([^/]+)/sales$")
_RE_SIMULATIONS = re.compile(r"^/v1/workspaces/([^/]+)/simulations$")
_RE_BENCHMARK_SNAPSHOTS = re.compile(r"^/v1/workspaces/([^/]+)/price-benchmarks/snapshots$")
_RE_BENCHMARK_COMPARE = re.compile(r"^/v1/workspaces/([^/]+)/price-benchmarks/compare$")
_RE_REPORT_DAILY = re.compile(r"^/v1/workspaces/([^/]+)/reports/daily$")
_RE_AI_REVIEW_CONFIG = re.compile(r"^/v1/workspaces/([^/]+)/ai-review/config$")
_RE_AI_REVIEW_DAILY = re.compile(r"^/v1/workspaces/([^/]+)/reports/daily/ai-review$")
_RE_IMAGES_GENERATIONS = re.compile(r"^/v1/workspaces/([^/]+)/images/generations$")
_RE_CREATIVE_ASSETS = re.compile(r"^/v1/workspaces/([^/]+)/creative-assets$")
_RE_CREATIVE_IMAGE = re.compile(r"^/v1/workspaces/([^/]+)/creative-images/(img_[0-9a-f]{32})/(generate|cancel)$")
_RE_CREATIVE_DRAFTS = re.compile(r"^/v1/workspaces/([^/]+)/creative-drafts$")
_RE_CREATIVE_DRAFT_SAMPLE = re.compile(r"^/v1/workspaces/([^/]+)/creative-drafts/sample$")
_RE_CREATIVE_CAPTION = re.compile(r"^/v1/workspaces/([^/]+)/creative-drafts/caption$")
_RE_CREATIVE_DRAFT_DETAIL = re.compile(r"^/v1/workspaces/([^/]+)/creative-drafts/([^/]+)$")
_RE_CREATIVE_DRAFT_PREVIEW = re.compile(r"^/v1/workspaces/([^/]+)/creative-drafts/([^/]+)/preview$")
_RE_CREATIVE_DRAFT_EXPORT = re.compile(r"^/v1/workspaces/([^/]+)/creative-drafts/([^/]+)/export$")

_RE_CATALOG = re.compile(r"^/v1/workspaces/([^/]+)/catalog$")
_RE_CATALOG_ACTION = re.compile(r"^/v1/workspaces/([^/]+)/catalog/(preview|publish|unpublish)$")
_RE_PUBLIC_CATALOG = re.compile(r"^/katalog/([A-Za-z0-9_-]{32})$")


class BaselineHTTPHandler(BaseHTTPRequestHandler):
    """HTTP handler serving the single browser entry point and /v1 JSON API."""

    service: BaselineService  # injected on server class

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        # Keep test output clean; server logs can be enabled via env if needed.
        if (getattr(self.server, "quiet_logs", False)
                or os.environ.get("MARKETSTUDIO_QUIET_LOGS") == "1"
                or getattr(self, "path", "").startswith("/katalog/")):
            return
        super().log_message(format, *args)

    def _send_json(self, status_code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        path = urlparse(self.path).path
        if (_RE_CATALOG.fullmatch(path) or _RE_CATALOG_ACTION.fullmatch(path)
                or _RE_CREATIVE_IMAGE.fullmatch(path) or _RE_CREATIVE_ASSETS.fullmatch(path)
                or _RE_CREATIVE_DRAFT_DETAIL.fullmatch(path) or _RE_CREATIVE_DRAFTS.fullmatch(path)
                or _RE_CREATIVE_DRAFT_PREVIEW.fullmatch(path)
                or _RE_IMAGES_GENERATIONS.fullmatch(path) or path == "/v1/models/image"):
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_binary(
        self,
        status_code: int,
        body: bytes,
        content_type: str,
        filename: str,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        safe_name = re.sub(r"[^A-Za-z0-9_.-]+", "-", filename).strip("-.") or "poster"
        self.send_response(status_code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Disposition", f'attachment; filename="{safe_name}"')
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                clean_val = re.sub(r"[^ -~]", " ", str(v)).strip()
                self.send_header(k, clean_val)
        self.end_headers()
        self.wfile.write(body)

    def _send_error_envelope(self, err: DomainError, request_id: str) -> None:
        self._send_json(
            err.status_code,
            {
                "code": err.code,
                "message": err.message,
                "field_errors": err.field_errors,
                "request_id": request_id,
            },
        )

    def _read_json_body(self) -> dict[str, Any]:
        raw_len = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_len)
        except ValueError as exc:
            raise DomainError(400, "invalid_content_length", "Content-Length tidak valid.") from exc
        if length < 0 or length > 1048576:
            raise DomainError(400, "invalid_content_length", "Content-Length di luar batas (0..1MB).")
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            text = raw.decode("utf-8")
            data = json.loads(text)
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise DomainError(422, "invalid_json", f"Body UTF-8/JSON tidak valid: {exc}") from exc
        if not isinstance(data, dict):
            raise DomainError(422, "invalid_json", "Body JSON harus berupa object.")
        return data

    def _require_actor(self) -> str:
        auth = self.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.startswith("Bearer ") else self.headers.get("X-Session-Token")
        return self.service.resolve_session(token)

    def _serve_public_catalog(self, path: str, *, head_only: bool = False) -> None:
        match = _RE_PUBLIC_CATALOG.fullmatch(path)
        page = self.service.get_public_catalog(match[1]) if match else None
        body = (page or "Katalog tidak ditemukan.").encode("utf-8")
        self.send_response(200 if page else 404)
        self.send_header("Content-Type", "text/html; charset=utf-8" if page else "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def do_HEAD(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path.startswith("/katalog/"):
            self._serve_public_catalog(path, head_only=True)
        else:
            self.send_error(405)

    def do_GET(self) -> None:  # noqa: N802
        request_id = f"req_{uuid.uuid4().hex[:10]}"
        path = urlparse(self.path).path

        try:
            if path.startswith("/katalog/"):
                self._serve_public_catalog(path)
                return

            if catalog := _RE_CATALOG.fullmatch(path):
                item = self.service.get_catalog(catalog[1], self._require_actor())
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            if path in ("/", "/index.html") or path in BRAND_ASSETS:
                asset = BRAND_ASSETS.get(path)
                body = (asset or WEB_INDEX_PATH).read_bytes()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/png" if asset else "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if path == "/health":
                self._send_json(
                    200,
                    {
                        "status": "ok",
                        "service": "marketstudio-baseline",
                        "db_backend": self.service.backend,
                    },
                )
                return

            if path == "/v1/workspaces":
                actor_id = self._require_actor()
                items = self.service.list_workspaces(actor_id)
                self._send_json(200, {"items": items, "request_id": request_id})
                return

            if path == "/v1/models/image":
                self._require_actor()
                if is_public_mode():
                    raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
                self._send_json(200, {**list_image_models(), "request_id": request_id})
                return

            m_list = _RE_OFFERINGS.match(path)
            if m_list:
                actor_id = self._require_actor()
                ws_id = m_list.group(1)
                qs = parse_qs(urlparse(self.path).query)
                status_filter = qs.get("status", [None])[0]
                items = self.service.list_offerings(ws_id, actor_id, status=status_filter)
                self._send_json(200, {"items": items, "request_id": request_id})
                return

            m_decisions = _RE_OFFERING_PRICING_DECISIONS.match(path)
            if m_decisions:
                actor_id = self._require_actor()
                ws_id, off_id = m_decisions.group(1), m_decisions.group(2)
                items = self.service.list_pricing_decisions(ws_id, off_id, actor_id)
                self._send_json(200, {"items": items, "request_id": request_id})
                return

            m_detail = _RE_OFFERING_DETAIL.match(path)
            if m_detail:
                actor_id = self._require_actor()
                ws_id, off_id = m_detail.group(1), m_detail.group(2)
                item = self.service.get_offering(ws_id, off_id, actor_id)
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_report = _RE_REPORT_DAILY.match(path)
            if m_report:
                actor_id = self._require_actor()
                ws_id = m_report.group(1)
                qs = parse_qs(urlparse(self.path).query)
                date_str = qs.get("date", [None])[0]
                report = self.service.get_daily_report(ws_id, actor_id, date_str=date_str)
                self._send_json(200, {"report": report, "request_id": request_id})
                return

            m_bench_snaps = _RE_BENCHMARK_SNAPSHOTS.match(path)
            if m_bench_snaps:
                actor_id = self._require_actor()
                ws_id = m_bench_snaps.group(1)
                items = self.service.list_benchmark_snapshots(ws_id, actor_id=actor_id)
                self._send_json(200, {"items": items, "request_id": request_id})
                return

            m_ai_cfg = _RE_AI_REVIEW_CONFIG.match(path)
            if m_ai_cfg:
                actor_id = self._require_actor()
                if is_public_mode():
                    raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
                ws_id = m_ai_cfg.group(1)
                self.service.require_workspace_capability(ws_id, actor_id, "ai.review")
                item = self.service.get_ai_review_config(ws_id, actor_id=actor_id)
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_cre_assets = _RE_CREATIVE_ASSETS.match(path)
            if m_cre_assets:
                actor_id = self._require_actor()
                ws_id = m_cre_assets.group(1)
                items = self.service.list_creative_assets(ws_id, actor_id=actor_id)
                self._send_json(200, {"items": items, "request_id": request_id})
                return

            m_cre_drafts = _RE_CREATIVE_DRAFTS.match(path)
            if m_cre_drafts:
                actor_id = self._require_actor()
                ws_id = m_cre_drafts.group(1)
                items = self.service.list_poster_drafts(ws_id, actor_id=actor_id)
                self._send_json(200, {"items": items, "request_id": request_id})
                return

            m_cre_detail = _RE_CREATIVE_DRAFT_DETAIL.match(path)
            if m_cre_detail:
                actor_id = self._require_actor()
                ws_id, draft_id = m_cre_detail.group(1), m_cre_detail.group(2)
                item = self.service.get_poster_draft(ws_id, draft_id, actor_id=actor_id)
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            self._send_error_envelope(DomainError(404, "not_found", "Endpoint tidak ditemukan."), request_id)
        except DomainError as err:
            self._send_error_envelope(err, request_id)

    def do_POST(self) -> None:  # noqa: N802
        request_id = f"req_{uuid.uuid4().hex[:10]}"
        path = urlparse(self.path).path
        idem_key = self.headers.get("Idempotency-Key")

        try:
            if path.startswith("/v1/workspaces"):
                self.service.require_available_for_write()
            if catalog := _RE_CATALOG_ACTION.fullmatch(path):
                workspace_id, action = catalog.groups()
                actor = self._require_actor()
                body = self._read_json_body()
                if action == "preview":
                    item = self.service.preview_catalog(workspace_id, actor, body)
                elif action == "publish":
                    item = self.service.publish_catalog(workspace_id, actor, body.get("version_id"))
                else:
                    item = self.service.unpublish_catalog(workspace_id, actor, body.get("token"))
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            if path == "/v1/sessions":
                body = self._read_json_body()
                session = self.service.create_session(
                    body.get("actor_id", ""),
                    body.get("passcode", ""),
                )
                self._send_json(201, {"item": session, "request_id": request_id})
                return

            if path == "/v1/workspaces":
                actor_id = self._require_actor()
                body = self._read_json_body()
                status, item = self.service.create_workspace(body, idempotency_key=idem_key, actor=actor_id)
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            if path == "/v1/workspaces/demo":
                actor_id = self._require_actor()
                body = self._read_json_body()
                scenario_slug = body.get("scenario_slug", "warung_bakso_sembako_v1")
                if not isinstance(scenario_slug, str):
                    raise DomainError(
                        422,
                        "validation_error",
                        "scenario_slug harus berupa string.",
                        {"scenario_slug": "Harus berupa string."},
                    )
                status, item = self.service.bootstrap_demo_workspace(
                    actor_id=actor_id,
                    scenario_slug=scenario_slug.strip() or "warung_bakso_sembako_v1",
                )
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_list = _RE_OFFERINGS.match(path)
            if m_list:
                actor_id = self._require_actor()
                ws_id = m_list.group(1)
                body = self._read_json_body()
                status, item = self.service.create_offering(
                    ws_id,
                    actor_id=actor_id,
                    payload=body,
                    idempotency_key=idem_key,
                    actor=actor_id,
                )
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_archive = _RE_OFFERING_ARCHIVE.match(path)
            if m_archive:
                actor_id = self._require_actor()
                ws_id, off_id = m_archive.group(1), m_archive.group(2)
                item = self.service.archive_offering(ws_id, off_id, actor_id, actor=actor_id, reason=self._read_json_body().get("reason"))
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_unarchive = _RE_OFFERING_UNARCHIVE.match(path)
            if m_unarchive:
                actor_id = self._require_actor()
                ws_id, off_id = m_unarchive.group(1), m_unarchive.group(2)
                item = self.service.unarchive_offering(ws_id, off_id, actor_id, actor=actor_id, reason=self._read_json_body().get("reason"))
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_pricing = _RE_OFFERING_PRICING.match(path) or _RE_OFFERING_PRICING_DECISIONS.match(path)
            if m_pricing:
                actor_id = self._require_actor()
                ws_id, off_id = m_pricing.group(1), m_pricing.group(2)
                body = self._read_json_body()
                status, item = self.service.save_pricing_decision(
                    ws_id,
                    off_id,
                    actor_id=actor_id,
                    payload=body,
                    idempotency_key=idem_key,
                    actor=actor_id,
                )
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_pur = _RE_PURCHASES.match(path)
            if m_pur:
                actor_id = self._require_actor()
                ws_id = m_pur.group(1)
                body = self._read_json_body()
                status, item = self.service.create_purchase(
                    ws_id,
                    actor_id=actor_id,
                    payload=body,
                    idempotency_key=idem_key,
                    actor=actor_id,
                )
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_sale = _RE_SALES.match(path)
            if m_sale:
                actor_id = self._require_actor()
                ws_id = m_sale.group(1)
                body = self._read_json_body()
                status, item = self.service.create_sale(
                    ws_id,
                    actor_id=actor_id,
                    payload=body,
                    idempotency_key=idem_key,
                    actor=actor_id,
                )
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_sim = _RE_SIMULATIONS.match(path)
            if m_sim:
                actor_id = self._require_actor()
                ws_id = m_sim.group(1)
                body = self._read_json_body()
                item = self.service.simulate_price(ws_id, actor_id=actor_id, payload=body)
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_bench_cmp = _RE_BENCHMARK_COMPARE.match(path)
            if m_bench_cmp:
                actor_id = self._require_actor()
                ws_id = m_bench_cmp.group(1)
                body = self._read_json_body()
                item = self.service.compare_price_benchmark(ws_id, actor_id=actor_id, payload=body)
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_ai_rev = _RE_AI_REVIEW_DAILY.match(path)
            if m_ai_rev:
                actor_id = self._require_actor()
                if is_public_mode():
                    raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
                ws_id = m_ai_rev.group(1)
                self.service.require_workspace_capability(ws_id, actor_id, "ai.review")
                body = self._read_json_body()
                item = self.service.run_daily_ai_review(ws_id, actor_id=actor_id, payload=body)
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_img_gen = _RE_IMAGES_GENERATIONS.match(path)
            if m_img_gen:
                actor_id = self._require_actor()
                if is_public_mode():
                    raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
                ws_id = m_img_gen.group(1)
                with self.service._tx() as conn:
                    role = self.service._assert_workspace_access(conn, ws_id, actor_id)
                if not is_transaction_write_permitted(role):
                    raise DomainError(403, "forbidden", "Akses ditolak: role ini tidak memiliki izin untuk mencatat perubahan.")
                self.service.require_workspace_capability(ws_id, actor_id, "creative.read")
                self.service.require_workspace_capability(ws_id, actor_id, "creative.write")
                self.service.require_workspace_capability(ws_id, actor_id, "creative.generate")
                body = self._read_json_body()
                quota_reservation = self.service.reserve_ai_quota(ws_id, actor_id, "image")
                try:
                    item = generate_9router_image(body)
                except BaseException:
                    self.service.settle_ai_quota(quota_reservation, "refunded")
                    raise
                self.service.settle_ai_quota(quota_reservation, "committed")
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_image = _RE_CREATIVE_IMAGE.match(path)
            if m_image:
                actor_id = self._require_actor()
                ws_id, asset_id, action = m_image.groups()
                self.service.require_poster_access(ws_id, actor_id)
                if action == "cancel":
                    self.service.cancel_creative_image(ws_id, actor_id, asset_id)
                    self._send_json(200, {"request_id": request_id})
                else:
                    if is_public_mode():
                        raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
                    self.service.require_workspace_capability(ws_id, actor_id, "creative.generate")
                    item = self.service.generate_creative_image(ws_id, actor_id, asset_id, self._read_json_body())
                    self._send_json(201, {"item": item, "request_id": request_id})
                return

            m_cre_caption = _RE_CREATIVE_CAPTION.match(path)
            if m_cre_caption:
                actor_id = self._require_actor()
                ws_id = m_cre_caption.group(1)
                self.service.require_poster_access(ws_id, actor_id)
                body = self._read_json_body()
                if is_public_mode() and body.get("mode", "ai") != "manual":
                    raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
                if body.get("mode", "ai") != "manual":
                    self.service.require_workspace_capability(ws_id, actor_id, "creative.generate")
                status, item = self.service.create_caption_draft(ws_id, actor_id, body, idem_key)
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_cre_sample = _RE_CREATIVE_DRAFT_SAMPLE.match(path)
            if m_cre_sample:
                actor_id = self._require_actor()
                ws_id = m_cre_sample.group(1)
                status, item = self.service.create_sample_poster_draft(
                    ws_id,
                    actor_id=actor_id,
                    idempotency_key=idem_key,
                )
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_cre_drafts = _RE_CREATIVE_DRAFTS.match(path)
            if m_cre_drafts:
                actor_id = self._require_actor()
                ws_id = m_cre_drafts.group(1)
                self.service.require_poster_access(ws_id, actor_id)
                body = self._read_json_body()
                status, item = self.service.create_poster_draft(
                    ws_id,
                    actor_id=actor_id,
                    payload=body,
                    idempotency_key=idem_key,
                    actor=actor_id,
                )
                self._send_json(status, {"item": item, "request_id": request_id})
                return

            m_cre_preview = _RE_CREATIVE_DRAFT_PREVIEW.match(path)
            if m_cre_preview:
                actor_id = self._require_actor()
                ws_id, draft_id = m_cre_preview.groups()
                self.service.get_poster_draft(ws_id, draft_id, actor_id)
                body = self._read_json_body()
                item = self.service.preview_poster_draft(
                    ws_id,
                    draft_id,
                    actor_id=actor_id,
                    payload=body,
                )
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            m_cre_export = _RE_CREATIVE_DRAFT_EXPORT.match(path)
            if m_cre_export:
                actor_id = self._require_actor()
                ws_id, draft_id = m_cre_export.groups()
                self.service.get_poster_draft(ws_id, draft_id, actor_id)
                body = self._read_json_body()
                result = self.service.export_poster_draft(
                    ws_id,
                    draft_id,
                    actor_id=actor_id,
                    payload=body,
                )
                draft = result["draft"]
                asset = result["asset"]
                self._send_binary(
                    200,
                    result["content_bytes"],
                    result["content_type"],
                    result["filename"],
                    extra_headers={
                        "X-Draft-Id": str(draft["draft_id"]),
                        "X-Draft-Version": str(draft["version"]),
                        "X-Draft-Revision-Hash": str(draft["revision_hash"]),
                        "X-Draft-Status": str(draft["status"]),
                        "X-Export-Format": str(result["format"]),
                        "X-Export-Sha256": str(result["sha256"]),
                        "X-Asset-Id": str(asset["asset_id"]),
                        "X-Asset-Source": str(asset["asset_source"]),
                        "X-Asset-License": str(asset["asset_license"]),
                    },
                )
                return

            self._send_error_envelope(DomainError(404, "not_found", "Endpoint tidak ditemukan."), request_id)
        except DomainError as err:
            self._send_error_envelope(err, request_id)

    def do_PATCH(self) -> None:  # noqa: N802
        request_id = f"req_{uuid.uuid4().hex[:10]}"
        path = urlparse(self.path).path

        try:
            if path.startswith("/v1/workspaces/"):
                self.service.require_available_for_write()
            m_cre_detail = _RE_CREATIVE_DRAFT_DETAIL.match(path)
            if m_cre_detail:
                actor_id = self._require_actor()
                ws_id, draft_id = m_cre_detail.groups()
                self.service.get_poster_draft(ws_id, draft_id, actor_id)
                body = self._read_json_body()
                item = self.service.update_poster_draft(
                    ws_id,
                    draft_id,
                    actor_id=actor_id,
                    payload=body,
                )
                self._send_json(200, {"item": item, "request_id": request_id})
                return

            self._send_error_envelope(DomainError(404, "not_found", "Endpoint tidak ditemukan."), request_id)
        except DomainError as err:
            self._send_error_envelope(err, request_id)


class MarketStudioHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer that cleanly closes owned database pool resources on shutdown."""

    def __init__(
        self,
        server_address: tuple[str, int],
        RequestHandlerClass: type[BaselineHTTPHandler],
        service: BaselineService,
        *,
        quiet_logs: bool = False,
    ) -> None:
        self.service = service
        self.quiet_logs = quiet_logs
        super().__init__(server_address, RequestHandlerClass)

    def server_close(self) -> None:
        try:
            self.service.close()
        finally:
            super().server_close()


def create_server(
    host: str = "127.0.0.1",
    port: int = 8000,
    db_path: str | DatabaseConfig | None = None,
    *,
    database_url: str | None = None,
    backend: str | None = None,
    auto_migrate: bool | None = None,
    use_pool: bool = True,
    creative_assets_dir: str | Path | None = None,
    quiet_logs: bool = False,
) -> MarketStudioHTTPServer:
    """Create configured ThreadingHTTPServer for MarketStudio baseline."""
    config = resolve_db_config(db_path=db_path, database_url=database_url, backend=backend)
    init_db(config, auto_migrate=auto_migrate)

    service = BaselineService(config, creative_assets_dir=creative_assets_dir)
    if use_pool:
        service.open_postgres_pool()

    class _Handler(BaselineHTTPHandler):
        pass

    _Handler.service = service
    return MarketStudioHTTPServer((host, port), _Handler, service=service, quiet_logs=quiet_logs)


def main() -> None:
    host = os.environ.get("MARKETSTUDIO_HOST", "127.0.0.1")
    port = int(os.environ.get("MARKETSTUDIO_PORT", "8000"))
    config = resolve_db_config()
    server = create_server(host=host, port=port, db_path=config)
    print(
        f"MarketStudio baseline running at http://{host}:{port} "
        f"(backend: {config.backend}, db: {config.display_target})"
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
