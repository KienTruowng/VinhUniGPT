"""Check the locked campus network from inside its API or worker container."""

import argparse
import errno
import json
import os
import socket
import ssl
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, build_opener


GOOGLE_HOST = "generativelanguage.googleapis.com"
GOOGLE_GATEWAY = "172.30.109.2"


def check_gemini_gateway() -> None:
    """Verify real TLS and reject wrong SNI and plaintext without sending credentials."""
    if socket.gethostbyname(GOOGLE_HOST) != GOOGLE_GATEWAY:
        raise RuntimeError("Gemini did not resolve to the campus gateway")
    with socket.create_connection((GOOGLE_HOST, 443), timeout=10) as raw:
        with ssl.create_default_context().wrap_socket(raw, server_hostname=GOOGLE_HOST):
            pass

    # Disable certificate checks on the negative probe so a wrong certificate cannot pass it.
    probe = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    probe.check_hostname = False
    probe.verify_mode = ssl.CERT_NONE
    try:
        with socket.create_connection((GOOGLE_HOST, 443), timeout=10) as raw:
            with probe.wrap_socket(raw, server_hostname="example.com"):
                raise RuntimeError("Gemini gateway accepted a different TLS SNI")
    except (ssl.SSLEOFError, ConnectionResetError):
        pass

    try:
        with socket.create_connection((GOOGLE_HOST, 443), timeout=10) as raw:
            raw.sendall(f"GET / HTTP/1.1\r\nHost: {GOOGLE_HOST}\r\n\r\n".encode("ascii"))
            if raw.recv(1) != b"":
                raise RuntimeError("Gemini gateway accepted plaintext")
    except ConnectionResetError:
        pass
    print("PASS Gemini TLS hostname verified, wrong SNI and plaintext rejected")


def main() -> None:
    """Verify the application routes, fixed dependencies and inference path without sending a prompt."""
    from docsgpt.core.settings import settings

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gemini", action="store_true", help="Verify the explicit backend Gemini egress window")
    args = parser.parse_args()
    approved = os.getenv("VINHGPT_GEMINI_EGRESS_APPROVED", "false").lower() not in {"", "0", "false", "no", "off"}
    if args.gemini != approved or args.gemini != bool(getattr(settings, "GOOGLE_API_KEY", None)):
        raise RuntimeError("Google credentials or egress approval do not match the expected deployment mode")
    if os.getenv("GEMINI_API_KEY") or any((
        settings.TRACES_ENABLED, settings.TRACES_CAPTURE_CONTENT, settings.TRACES_OTEL_EXPORT,
    )) or os.getenv("OTEL_SDK_DISABLED", "false").lower() != "true":
        raise RuntimeError("Unexpected alternate Gemini credential or trace export configuration")
    if any(line.split()[1] == "00000000" for line in Path("/proc/net/route").read_text().splitlines()[1:]):
        raise RuntimeError("Unexpected default IPv4 route")
    for address in ("192.0.2.1", "2001:db8::1"):
        try:
            with socket.create_connection((address, 443), timeout=1):
                raise RuntimeError("Unexpected route to a documentation address")
        except OSError as exc:
            if exc.errno not in {errno.ENETUNREACH, errno.EAFNOSUPPORT, errno.EADDRNOTAVAIL}:
                raise
    try:
        socket.getaddrinfo("example.com", 443)
    except socket.gaierror:
        pass
    else:
        raise RuntimeError("External DNS resolution succeeded")
    for host, port in (("postgres", 5432), ("redis", 6379), ("host.docker.internal", 11434)):
        if socket.gethostbyname(host) != "172.30.108.2":
            raise RuntimeError(f"{host} did not resolve to the campus gateway")
        with socket.create_connection((host, port), timeout=3):
            pass
    client = build_opener(ProxyHandler({}))
    local_model = (settings.LLM_NAME or "").split(",", 1)[0].strip()
    with client.open("http://host.docker.internal:11434/v1/models", timeout=5) as response:
        if not local_model or local_model not in {model["id"] for model in json.load(response)["data"]}:
            raise RuntimeError("The configured local model is missing")
    try:
        with client.open("http://host.docker.internal:11434/api/version", timeout=3):
            raise RuntimeError("Unexpected Ollama endpoint accessible")
    except HTTPError as exc:
        if exc.code != 403:
            raise
    if args.gemini:
        check_gemini_gateway()
    else:
        try:
            socket.getaddrinfo(GOOGLE_HOST, 443)
        except socket.gaierror:
            pass
        else:
            raise RuntimeError("Gemini resolved while campus egress was locked")
    print("PASS campus routing, DNS, database, queue, local inference and expected Gemini mode")


if __name__ == "__main__":
    main()
