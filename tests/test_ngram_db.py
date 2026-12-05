from contextlib import closing
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("ngram_db", Path(__file__).resolve().parents[1] / "tools/ngram_db.py")
model = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model)


class DatabaseToolsTest(unittest.TestCase):
    def test_empty_placeholder_and_append_preserve_a_when_adding_b(self):
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            dbpath = directory / "vocabulary.db"
            model.prepare(output=dbpath)
            with closing(sqlite3.connect(dbpath)) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM unigrams").fetchone()[0], 0)
            corpus = directory / "sentences.txt"
            corpus.write_text("A ăn cơm.\n", encoding="utf-8")
            model.append_corpus(dbpath, corpus, 2)
            # Keep/rename first backup before the next intentional update.
            dbpath.with_name("vocabulary.before-update.db").rename(directory / "backup-first.db")
            corpus.write_text("B uống nước.\n", encoding="utf-8")
            model.append_corpus(dbpath, corpus, 3)
            packaged = directory / "packaged.db"
            model.prepare(dbpath, packaged)
            with closing(sqlite3.connect(packaged)) as db:
                self.assertEqual(db.execute("SELECT count FROM unigrams WHERE word='a'").fetchone()[0], 2)
                self.assertEqual(db.execute("SELECT count FROM unigrams WHERE word='b'").fetchone()[0], 3)
                self.assertEqual(db.execute("SELECT total FROM context_bigrams WHERE w1='b'").fetchone()[0], 3)
                self.assertEqual(db.execute("SELECT total FROM model_stats").fetchone()[0], 15)
            manifest = json.loads((directory / "model.json").read_text())
            self.assertEqual(manifest["sha256"], model.digest(packaged))

    def test_bad_source_does_not_replace_packaged_database(self):
        with tempfile.TemporaryDirectory() as directory:
            directory = Path(directory)
            output = directory / "good.db"
            model.prepare(output=output)
            previous = output.read_bytes()
            bad = directory / "bad.db"
            bad.write_bytes(b"not sqlite")
            with self.assertRaises(sqlite3.DatabaseError):
                model.prepare(bad, output)
            self.assertEqual(output.read_bytes(), previous)


if __name__ == "__main__":
    unittest.main()
