"""Disk-backed model preparation/update tool. Python 3.10+, standard library only."""
import argparse
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "models" / "vi_ngram.db"


@contextlib.contextmanager
def connect(*args, **kwargs):
    """Commit/rollback like sqlite3's own context manager, but also CLOSE the connection.

    sqlite3's context manager never closes. On Windows the open handle then blocks
    os.replace / unlink / rename of the database file (WinError 32).
    """
    connection = sqlite3.connect(*args, **kwargs)
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def tables(db):
    return {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def validate(db, allow_empty=False):
    names = tables(db)
    for table, columns in (("unigrams", "word,count"), ("bigrams", "w1,w2,count")):
        db.execute(f"SELECT {columns} FROM {table} LIMIT 0")
    if "trigrams" in names:
        db.execute("SELECT w1,w2,w3,count FROM trigrams LIMIT 0")
    for table in ("unigrams", "bigrams", "trigrams"):
        if table not in names:
            continue
        if db.execute(f"SELECT 1 FROM {table} WHERE typeof(count)!='integer' OR count<=0 LIMIT 1").fetchone():
            raise ValueError(f"{table}: count must be a positive integer")
        columns = ["word"] if table == "unigrams" else (["w1", "w2"] if table == "bigrams" else ["w1", "w2", "w3"])
        bad = " OR ".join(f"{c} IS NULL OR typeof({c})!='text' OR length(trim({c}))=0" for c in columns)
        if db.execute(f"SELECT 1 FROM {table} WHERE {bad} LIMIT 1").fetchone():
            raise ValueError(f"{table}: blank/invalid token")
        group = ",".join(columns)
        if db.execute(f"SELECT 1 FROM {table} GROUP BY {group} HAVING COUNT(*)>1 LIMIT 1").fetchone():
            raise ValueError(f"{table}: duplicate keys")
    total, vocab = db.execute("SELECT COALESCE(SUM(count),0),COUNT(*) FROM unigrams").fetchone()
    if not allow_empty and not vocab:
        raise ValueError("Database contains no language data")
    return total, vocab


def derived(db):
    total, vocab = validate(db, allow_empty=True)
    def ensure_index(table, columns):
        # WITHOUT ROWID primary keys in the supplied DB are already indexed.
        for index in db.execute(f"PRAGMA index_list({table})").fetchall():
            indexed = [row[2] for row in db.execute(f'PRAGMA index_info("{index[1]}")')]
            if indexed == columns and index[2]:
                return
        db.execute(f"CREATE UNIQUE INDEX ss_{table} ON {table}({','.join(columns)})")
    ensure_index("unigrams", ["word"])
    ensure_index("bigrams", ["w1", "w2"])
    db.execute("DROP TABLE IF EXISTS context_bigrams")
    db.execute("CREATE TABLE context_bigrams(w1 TEXT PRIMARY KEY,total INTEGER NOT NULL) WITHOUT ROWID")
    db.execute("INSERT INTO context_bigrams SELECT w1,SUM(count) FROM bigrams GROUP BY w1")
    if "trigrams" in tables(db):
        ensure_index("trigrams", ["w1", "w2", "w3"])
        db.execute("DROP TABLE IF EXISTS context_trigrams")
        db.execute("CREATE TABLE context_trigrams(w1 TEXT,w2 TEXT,total INTEGER NOT NULL,PRIMARY KEY(w1,w2)) WITHOUT ROWID")
        db.execute("INSERT INTO context_trigrams SELECT w1,w2,SUM(count) FROM trigrams GROUP BY w1,w2")
    db.execute("DROP TABLE IF EXISTS model_stats")
    db.execute("CREATE TABLE model_stats(id INTEGER PRIMARY KEY,total INTEGER,vocab INTEGER)")
    db.execute("INSERT INTO model_stats VALUES(1,?,?)", (total, vocab))
    db.execute("PRAGMA user_version=1")
    return total, vocab


def digest(path):
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def prepare(source=None, output=OUTPUT):
    output = Path(output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    handle, temp = tempfile.mkstemp(suffix=".db", dir=output.parent)
    os.close(handle)
    temp = Path(temp)
    try:
        with connect(temp) as target:
            target.execute("PRAGMA temp_store=FILE")
            target.execute("PRAGMA cache_size=-8192")
            if source:
                source = Path(source).resolve()
                if not source.is_file():
                    raise ValueError(f"Missing source: {source}")
                with connect(source.as_uri() + "?mode=ro", uri=True) as original:
                    validate(original)
                    original.backup(target, pages=256)
            else:
                target.execute("CREATE TABLE unigrams(word TEXT PRIMARY KEY,count INTEGER NOT NULL) WITHOUT ROWID")
                target.execute("CREATE TABLE bigrams(w1 TEXT,w2 TEXT,count INTEGER NOT NULL,PRIMARY KEY(w1,w2)) WITHOUT ROWID")
                target.execute("CREATE TABLE trigrams(w1 TEXT,w2 TEXT,w3 TEXT,count INTEGER NOT NULL,PRIMARY KEY(w1,w2,w3)) WITHOUT ROWID")
            total, vocab = derived(target)
            if target.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise ValueError("SQLite quick_check failed")
        revision = digest(temp)
        manifest = {"sha256": revision, "total": total, "vocab": vocab, "bytes": temp.stat().st_size}
        os.replace(temp, output)
        metadata = output.with_name("model.json")
        pending = metadata.with_suffix(".json.tmp")
        pending.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(pending, metadata)
        print(f"Prepared {output}: {vocab} unigrams; sha256={revision}")
    finally:
        temp.unlink(missing_ok=True)


def append_corpus(path, corpus, weight):
    if weight < 1:
        raise ValueError("Weight must be positive")
    path = Path(path).resolve()
    if not path.is_file():
        raise ValueError("Database does not exist")
    # Snapshot before changes. Rollback protects writes; backup protects user mistakes.
    backup = path.with_name(path.stem + ".before-update.db")
    if backup.exists():
        raise ValueError(f"Backup exists: {backup}. Move it before another update.")
    with connect(path) as db:
        validate(db, allow_empty=True)
        with connect(backup) as saved:
            db.backup(saved, pages=256)
        with db:
            names = tables(db)
            with Path(corpus).open(encoding="utf-8-sig") as text:
                for line in text:
                    for sentence in re.split(r"[.!?;\r\n…]+", line):
                        tokens = re.findall(r"[^\W\d_]+", unicodedata.normalize("NFC", sentence).lower())
                        for order, table in enumerate(("unigrams", "bigrams", "trigrams"), 1):
                            if table not in names:
                                continue
                            columns = ["word"] if order == 1 else [f"w{i}" for i in range(1, order + 1)]
                            cols = ",".join(columns)
                            marks = ",".join("?" for _ in range(order + 1))
                            sql = f"INSERT INTO {table}({cols},count) VALUES({marks}) ON CONFLICT({cols}) DO UPDATE SET count=count+excluded.count"
                            db.executemany(sql, ((*tokens[i:i + order], weight) for i in range(len(tokens) - order + 1)))
            derived(db)
    print(f"Updated {path}. Backup: {backup}. Run model:import before rebuilding APK.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    init = sub.add_parser("init", help="Create schema-only placeholder, never invented data")
    init.add_argument("--output", type=Path, default=OUTPUT)
    prep = sub.add_parser("prepare")
    prep.add_argument("source", type=Path)
    prep.add_argument("--output", type=Path, default=OUTPUT)
    update = sub.add_parser("append")
    update.add_argument("--db", required=True, type=Path)
    update.add_argument("--text", required=True, type=Path)
    update.add_argument("--weight", type=int, default=1)
    args = parser.parse_args()
    if args.command == "init":
        if args.output.exists():
            raise SystemExit("Refusing to replace existing DB. Move it first.")
        prepare(output=args.output)
    elif args.command == "prepare":
        prepare(args.source, args.output)
    else:
        append_corpus(args.db, args.text, args.weight)


if __name__ == "__main__":
    main()