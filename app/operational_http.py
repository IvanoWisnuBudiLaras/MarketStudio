"""Bounded HTTP behavior for operator-run diagnostic scripts."""

from urllib.request import HTTPRedirectHandler, Request, build_opener
from urllib.parse import urlsplit


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def open_without_redirect(request: Request, timeout: float):
    """Return a response or raise HTTPError on redirect; never forward credentials."""
    target = urlsplit(request.full_url)
    if target.scheme not in {"http", "https"} or not target.hostname or target.username is not None or target.password is not None:
        raise ValueError("HTTP target must have a host and contain no URL credentials")
    return build_opener(_NoRedirect()).open(request, timeout=timeout)
