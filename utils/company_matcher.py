"""Match free text to tracked companies, using whole words and the database names."""
import re
from typing import Iterable, Optional

# Database name -> names that appear in news and job ads.
# "Pivotal" and "Benchmark" alone are ordinary words, so they need a second word.
COMPANY_ALIASES = {
    "Novolyte": ["Novolyte"],
    "AIXTRON": ["AIXTRON"],
    "Medtronic": ["Medtronic"],
    "Ferrotec": ["Ferrotec"],
    "Ichia Technologies": ["Ichia"],
    "AT&S": ["AT&S", "AT & S"],
    "Hyundai Motor": ["Hyundai"],
    "Unigen": ["Unigen"],
    "Pivotal Systems": ["Pivotal Systems"],
    "UMediC Group Berhad": ["UMediC"],
    "Hotayi Electronic": ["Hotayi"],
    "Benchmark Precision Technologies": ["Benchmark Precision", "Benchmark Electronics"],
    "Chipbond Technology": ["Chipbond"],
    "AMD": ["AMD", "Advanced Micro Devices"],
    "Monolithic Power Systems (MPS)": ["Monolithic Power"],
    "Bitdeer Technologies": ["Bitdeer"],
    "congatec": ["congatec"],
    "V-Chip": ["V-Chip", "VChip"],
    "Hanic": ["Hanic"],
    "Penang ATE Campus": ["Penang ATE Campus"],
}


def _find(alias: str, text: str) -> int:
    """Position of alias as a whole word, or -1."""
    match = re.search(rf"(?<!\w){re.escape(alias)}(?!\w)", text, re.IGNORECASE)
    return match.start() if match else -1


def match_company(text: str, known_names: Iterable[str] = ()) -> Optional[str]:
    """Return the database name of the first tracked company mentioned in text.

    known_names adds companies that are in the database but have no alias entry.
    """
    aliases = dict(COMPANY_ALIASES)
    for name in known_names:
        aliases.setdefault(name, [name])

    best = None
    for name, options in aliases.items():
        for alias in options:
            position = _find(alias, text)
            if position >= 0 and (best is None or position < best[0]):
                best = (position, name)
    return best[1] if best else None
