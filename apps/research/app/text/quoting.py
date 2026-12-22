"""Which words of a comment or a post are its author's.

Reddit and Hacker News readers both quote by starting a line with ">", and a
complaint quoted to be answered is not the quoter's. A line that only has a ">"
somewhere in it ("rooms > $40") is their own and stays. Where the quote ends is
where the two differ, so each has its own function. Both take text whose entities
are already decoded.
"""

from __future__ import annotations


def without_quotes(text: str) -> str:
    """PURE. A Hacker News `text` without the lines that quote somebody.

    The quote is the line alone: a single line break separates paragraphs there.
    """
    return "\n".join(
        line for line in text.splitlines() if not line.lstrip().startswith(">")
    ).strip()


def without_reddit_quotes(text: str) -> str:
    """PURE. Reddit markdown `text` without what it quotes.

    A quoted paragraph goes on to the next blank line, on lines that carry ">" or
    not. The blank line stays, so the words before and after a quote do not run
    together. A spoiler (">!text!<") opens no quote: it is the author's own.
    """
    kept: list[str] = []
    quoting = False
    for line in text.splitlines():
        start = line.lstrip()
        if not start:
            quoting = False
        elif start.startswith(">") and not (start.startswith(">!") and "!<" in start):
            quoting = True
        if not quoting:
            kept.append(line)
    return "\n".join(kept).strip()
