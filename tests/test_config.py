import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parent.parent


@pytest.mark.parametrize("path", sorted((ROOT / ".github/workflows").glob("*.yml")), ids=lambda p: p.name)
def test_workflow_files_are_valid(path):
    assert yaml.safe_load(path.read_text(encoding="utf-8"))["jobs"]


@pytest.mark.parametrize("name", ["schema.sql", "migrations/001_fix_public_functions.sql"])
def test_public_functions_name_the_schema_of_each_table(name):
    sql = (ROOT / "database" / name).read_text(encoding="utf-8")
    bodies = re.findall(r"SET search_path = ''\s*AS \$\$(.*?)\$\$", sql, re.DOTALL)
    assert len(bodies) == 4
    for body in bodies:
        tables = re.findall(r"\b(?:FROM|JOIN|UPDATE)\s+([\w.]+)", body)
        assert tables and all(t.startswith("public.") for t in tables)
