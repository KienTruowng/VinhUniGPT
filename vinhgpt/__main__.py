"""Run the VinhGPT CLI through the existing command handlers."""

from collections.abc import Sequence

from docsgpt.cli import main as _main


def main(argv: Sequence[str] | None = None) -> int:
    """Dispatch the VinhGPT command line."""
    return _main(argv, prog="vinhgpt")


if __name__ == "__main__":
    raise SystemExit(main())
