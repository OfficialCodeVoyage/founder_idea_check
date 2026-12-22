"""Which words of a comment or a post are its author's."""

from __future__ import annotations


def without_quotes(text: str) -> str:
    """PURE. `text` (entities already decoded) without the lines that quote somebody.

    Reddit and Hacker News readers both quote by starting a line with ">", and a
    complaint quoted to be answered is not the quoter's. A line that only has a
    ">" somewhere in it ("rooms > $40") is their own and stays.
    """
    return "\n".join(
        line for line in text.splitlines() if not line.lstrip().startswith(">")
    ).strip()
