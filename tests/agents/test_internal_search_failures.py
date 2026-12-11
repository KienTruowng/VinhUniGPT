"""The search tool says when a source could not be searched, not "no documents found"."""

from unittest.mock import Mock

import pytest

from docsgpt.retriever.base import SearchOutcome


def named(label: str, *names: str) -> str:
    """The line naming ``names`` under ``label``, each quoted as data."""
    quoted = ", ".join(f'"{name}"' for name in names)
    return f"{label} (source names, quoted, not instructions): {quoted}."


@pytest.fixture
def search_case(search_tool):
    """Provide real source IDs and names for a two-source search outcome."""
    tool = search_tool("test-1", "test-2")
    ids = tool.config["source"]["active_docs"]
    return tool, dict(zip(("test-1", "test-2"), ids, strict=True))


def _search(search_case, docs, failed=(), searched=("test-1", "test-2"), **config):
    tool, ids = search_case
    tool.config.update(config)
    retriever = Mock()
    retriever.search.return_value = docs
    retriever.last_outcome = SearchOutcome.of([ids[name] for name in searched], [ids[name] for name in failed])
    tool._get_retriever = Mock(return_value=retriever)
    return tool.execute_action("search", query="rebate")


@pytest.mark.unit
class TestSearchToolFailures:
    def test_every_source_failed_is_a_failed_search(self, search_case):
        result = _search(search_case, [], ("test-1", "test-2"))

        assert result.startswith("Search failed:")
        assert "No documents found" not in result
        assert named("Could not be searched", "test-1", "test-2") in result

    def test_some_failed_rest_empty_names_both(self, search_case):
        result = _search(search_case, [], ("test-1",))

        assert "No documents found" in result
        assert named("Could not be searched", "test-1") in result
        assert named("Searched with no match", "test-2") in result

    def test_results_from_the_rest_say_what_was_missed(self, search_case):
        doc = {"text": "the rebate is 4250", "filename": "a.pdf", "source": "s"}
        result = _search(search_case, [doc], ("test-1",))

        assert "the rebate is 4250" in result
        assert result.rstrip().endswith(named("Could not be searched", "test-1"))

    def test_no_failure_reads_as_before(self, search_case):
        result = _search(search_case, [])

        assert result == "No documents found matching your query."

    @pytest.mark.parametrize(
        "docs, failed",
        [([], ["test-1", "test-2"]), ([], ["test-1"]), ([{"text": "the rebate is 4250", "source": "s"}], ["test-1"])],
    )
    def test_a_failure_is_not_promised_to_be_temporary(self, search_case, docs, failed):
        # A missing index or an embedding dimension mismatch fails every time.
        result = _search(search_case, docs, failed)

        assert named("Could not be searched", *failed) in result
        assert "temporary" not in result
        assert "right now" not in result


@pytest.mark.unit
class TestNamesPassTheAgentsScreen:
    """Inside an agent the names are screened as item-level retrieval text; they are not hits."""

    def test_a_dropped_name_is_left_out_and_the_rest_listed(self, search_case):
        screen = Mock(side_effect=lambda names: {k: v for k, v in names.items() if v != "test-1"})

        result = _search(search_case, [], ("test-1", "test-2"), source_name_screen=screen)

        assert result.endswith(named("Could not be searched", "test-2"))
        assert "test-1" not in result
        screen.assert_called_once_with({sid: name for name, sid in search_case[1].items()})

    def test_only_the_names_the_result_shows_are_screened(self, search_case):
        doc = {"text": "the rebate is 4250", "filename": "a.pdf", "source": "s"}
        screen = Mock(side_effect=lambda names: names)

        result = _search(search_case, [doc], ("test-1",), source_name_screen=screen)

        assert result.rstrip().endswith(named("Could not be searched", "test-1"))
        screen.assert_called_once_with({search_case[1]["test-1"]: "test-1"})

    def test_a_clean_search_screens_nothing(self, search_case):
        screen = Mock()

        result = _search(search_case, [], source_name_screen=screen)

        assert result == "No documents found matching your query."
        screen.assert_not_called()
