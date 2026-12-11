"""PostgreSQL-backed fixtures shared by the agent search tests."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

import pytest
from sqlalchemy import Connection

from docsgpt.agents.tools.internal_search import InternalSearchTool
from docsgpt.api.user.resource_access import run_reader
from docsgpt.connectors import attribution
from docsgpt.core.settings import settings
from docsgpt.storage.db import session
from docsgpt.storage.db.repositories.sources import SourcesRepository
from docsgpt.storage.db.repositories.users import UsersRepository
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository


@pytest.fixture
def search_tool(pg_conn: Connection, monkeypatch: pytest.MonkeyPatch) -> Iterator[Callable[..., InternalSearchTool]]:
    """Build tools over owned PostgreSQL sources in the signed-in reader's workspace."""
    reader = "search-fixture-staff"
    UsersRepository(pg_conn).upsert(reader)
    VinhGPTACLRepository(pg_conn).set_manual_role(reader, "staff")
    sources = SourcesRepository(pg_conn)

    @contextmanager
    def database() -> Iterator[Connection]:
        yield pg_conn

    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(session, "db_readonly", database)
    monkeypatch.setattr(attribution, "db_readonly", database)

    def create(
        *names: str,
        directory_structure: dict | None = None,
        retrieval: dict | None = None,
        **config: Any,
    ) -> InternalSearchTool:
        ids = [
            str(sources.create(name, user_id=reader, directory_structure=directory_structure)["id"])
            for name in (names or ("search fixture",))
        ]
        return InternalSearchTool({
            "source": {"active_docs": ids},
            "sources": [{"id": sid, "owner_id": reader, "retrieval": retrieval or {}} for sid in ids],
            "decoded_token": {"sub": reader},
            "retriever_name": "classic",
            "chunks": 2,
            **config,
        })

    with run_reader(reader):
        yield create
