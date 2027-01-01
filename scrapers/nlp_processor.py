"""NLP processor: auto-detect new companies and classify news relevance."""
from typing import List, Dict, Optional, Tuple
import re

LOCATION_PATTERNS = [
    (r"Kulim\s+Hi[-\s]?Tech\s+Park", "Kulim"),
    (r"\bKHTP\b", "Kulim"),
    (r"\bKulim\b", "Kulim"),
    (r"Batu\s+Kawan", "Batu Kawan"),
    (r"\bBKIP\b", "Batu Kawan"),
    (r"\bValdor\b", "Batu Kawan"),
    (r"Bayan\s+Lepas", "Bayan Lepas"),
    (r"GBS\s+by\s+the\s+Sea", "Bayan Lepas"),
    # State only: the sub-zone is unknown, so do not guess one.
    (r"\bPenang\b", "Penang"),
]

# Company names keep their capital letters. Only the verbs ignore case.
_NAME = r"([A-Z][\w&.\-]*(?:\s+[A-Z][\w&.\-]*){0,4})"
_SITE = r"(?:plant|facility|factory|manufacturing|production)"
NEW_COMPANY_PATTERNS = [
    (_NAME + r"\s+(?i:breaks\s+ground|groundbreaking|inaugurates"
             r"|(?:opens|announces|announced|launches|to\s+build|to\s+open)\s+(?:an?\s+|its\s+)?(?:new\s+|first\s+|second\s+)?"
     + _SITE + r")\b", "company_first"),
    (r"(?i:investment\s+(?:by|from))\s+" + _NAME, "investment_by"),
]

# Words that show the match is a place, an official or a news source, not a company.
SKIP_WORDS = {
    "minister", "ministry", "government", "govt", "state", "federal", "council", "pm", "anwar",
    "mida", "investpenang", "nst", "fmt", "bernama", "reuters",
}
SKIP_NAMES = {
    "penang", "malaysia", "kedah", "kulim", "batu kawan", "bayan lepas", "the edge", "the star",
    "china", "japan", "germany", "singapore", "taiwan", "korea", "south korea", "us", "usa", "europe",
}

_UNITS = {"m": "million", "mil": "million", "million": "million",
          "b": "billion", "bn": "billion", "bil": "billion", "billion": "billion"}
_CURRENCIES = {"RM": "RM", "MYR": "RM", "USD": "USD", "US$": "USD", "EUR": "EUR", "€": "EUR"}


def extract_location(text: str) -> Optional[str]:
    for pattern, location in LOCATION_PATTERNS:
        if re.search(pattern, text, re.IGNORECASE):
            return location
    return None

def extract_company_name(text: str) -> Optional[str]:
    """Find a company name in text. The text must keep its original capital letters."""
    for pattern, tag in NEW_COMPANY_PATTERNS:
        for match in re.finditer(pattern, text):
            name = match.group(1).strip(" .-")
            lowered = name.lower()
            if (len(name) > 2 and lowered not in SKIP_NAMES and not lowered.startswith("the ")
                    and not SKIP_WORDS & set(lowered.split())):
                return name
    return None

def extract_investment_amount(text: str) -> Optional[str]:
    match = re.search(
        r"(?<!\w)(RM|MYR|USD|US\$|EUR|€)\s*([0-9][0-9,.]*)\s*(million|billion|mil|bil|bn|m|b)\b",
        text, re.IGNORECASE)
    if not match:
        return None
    currency, amount, unit = match.groups()
    return f"{_CURRENCIES[currency.upper()]} {amount} {_UNITS[unit.lower()]}"

def extract_jobs_number(text: str) -> Optional[int]:
    patterns = [
        r"([0-9,]+)\s*(?:new\s+)?(?:high[-\s]?value|high[-\s]?skilled|skilled)?\s*jobs",
        r"employ(?:s|ment|ees)?\s+(?:of\s+)?(?:over\s+)?([0-9,]+)",
        r"creating\s+(?:about\s+)?(?:over\s+)?([0-9,]+)\s+jobs",
    ]
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            try:
                return int(match.group(1).replace(",", ""))
            except ValueError:
                pass
    return None

def classify_news_item(item: Dict) -> Dict:
    # raw_text is lower case, so use it only when there is no title or body.
    text = f"{item.get('title', '')}. {item.get('body', '')}".strip(". ") or item.get("raw_text", "")

    item["extracted_location"] = extract_location(text)
    item["extracted_company"] = extract_company_name(text)
    item["extracted_investment"] = extract_investment_amount(text)
    item["extracted_jobs"] = extract_jobs_number(text)

    is_new = bool(item["extracted_company"])
    item["is_new_company"] = is_new
    item["needs_review"] = is_new

    return item
