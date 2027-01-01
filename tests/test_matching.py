import pytest

from database.seed_supabase import ALL_PROJECTS
from scrapers.job_scraper import classify_category
from scrapers.nlp_processor import classify_news_item, extract_company_name, extract_investment_amount
from utils.company_matcher import COMPANY_ALIASES, match_company


@pytest.mark.parametrize("text, expected", [
    ("Mechanical engineer at Ferrotec, Kulim", "Ferrotec"),
    ("Mechanic wanted in Kulim", None),
    ("Hanic is hiring in Bayan Lepas", "Hanic"),
    ("Bitdeer jobs in Penang", "Bitdeer Technologies"),
    ("Monolithic Power Systems hiring", "Monolithic Power Systems (MPS)"),
    ("AT&S Kulim operator", "AT&S"),
    ("A pivotal role that sets the benchmark", None),
])
def test_match_company(text, expected):
    assert match_company(text) == expected


def test_match_company_uses_database_names():
    assert match_company("Boustead expands in Kulim", ["Boustead"]) == "Boustead"


def test_alias_names_are_the_database_names():
    assert set(COMPANY_ALIASES) == {p["name"] for p in ALL_PROJECTS}


@pytest.mark.parametrize("title, expected", [
    ("Production Operator", "Operator"),
    ("Production Supervisor", "Supervisor"),
    ("Engineering Manager", "Management"),
    ("Process Engineer", "Engineer"),
    ("Maintenance Technician", "Technician"),
    ("IT Support", "IT"),
    ("Join us and apply for it now", "Uncategorized"),
])
def test_classify_category(title, expected):
    assert classify_category(title) == expected


def test_category_comes_from_title_before_description():
    assert classify_category("Process Engineer", "You report to the manager") == "Engineer"


@pytest.mark.parametrize("text, expected", [
    ("Intel opens new factory in Penang", "Intel"),
    ("Boustead Holdings Opens New Plant In Kulim", "Boustead Holdings"),
    ("RM500 million investment by Infineon Technologies in Kulim", "Infineon Technologies"),
    ("Chief Minister opens new factory in Penang", None),
    ("firm opens new factory in penang", None),
    ("Investment from China grows in Kulim", None),
])
def test_extract_company_name(text, expected):
    assert extract_company_name(text) == expected


@pytest.mark.parametrize("text, expected", [
    ("USD 100 million plant", "USD 100 million"),
    ("US$2.5 billion plant", "USD 2.5 billion"),
    ("EUR 60 million plant", "EUR 60 million"),
    ("RM1.5bil plant", "RM 1.5 billion"),
    ("No amount here", None),
])
def test_extract_investment_amount(text, expected):
    assert extract_investment_amount(text) == expected


def test_penang_alone_does_not_guess_a_zone():
    assert classify_news_item({"title": "New plant in Penang"})["extracted_location"] == "Penang"
