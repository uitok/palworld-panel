
import tempfile
from pathlib import Path
from unittest import TestCase


def temporary_database(test: TestCase) -> Path:
    with tempfile.NamedTemporaryFile(suffix=".sqlite3", delete=False) as file:
        path = Path(file.name)
    test.addCleanup(path.unlink, missing_ok=True)
    return path
