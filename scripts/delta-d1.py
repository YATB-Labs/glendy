"""Compare private D1 exports and prepare a transaction containing only changed rows."""
import hashlib
import json
import pathlib
import sqlite3
import sys
from graphlib import CycleError, TopologicalSorter

from importlib import import_module

order_dump = import_module("order-d1-export").order_dump


def identifier(value):
    return '"' + value.replace('"', '""') + '"'


def literal(value):
    if isinstance(value, str):
        return "CAST(X'" + value.encode().hex() + "' AS TEXT)"
    if isinstance(value, bytes):
        return "X'" + value.hex() + "'"
    if value is None:
        return "NULL"
    if isinstance(value, float) and abs(value) == float("inf"):
        return "-9e999" if value < 0 else "9e999"
    return repr(value)


def load(path, ordered_path):
    order_dump(path, ordered_path)
    db = sqlite3.connect(":memory:")
    db.executescript("PRAGMA foreign_keys=ON;\n" + ordered_path.read_text())
    return db


def schema(db):
    return db.execute("""
        SELECT type, name, sql FROM sqlite_schema
        WHERE name NOT GLOB 'sqlite_*' AND name <> '_cf_KV' ORDER BY type, name
    """).fetchall()


def signatures(db, tables):
    result = {}
    for table in tables:
        # Sort typed SQLite row hashes to ignore physical row order.
        rows = sorted(hashlib.sha256(repr(row).encode()).digest()
                      for row in db.execute(f"SELECT * FROM {identifier(table)}"))
        result[table] = {"rows": len(rows), "sha256": hashlib.sha256(b"".join(rows)).hexdigest()}
    return result


def rows_by_key(db, table, key_indices):
    result = {}
    for row in db.execute(f"SELECT * FROM {identifier(table)}"):
        key = tuple(row[index] for index in key_indices)
        if None in key or key in result:
            raise ValueError("D1 table does not have unique non-null primary keys")
        result[key] = row
    return result


def diff(source_path, target_path, output):
    source = load(source_path, output.with_name("source-ordered.sql"))
    target = load(target_path, output.with_name("target-ordered.sql"))
    source_schema = schema(source)
    if source_schema != schema(target):
        raise ValueError("D1 schemas differ. Reconcile schema before applying delta")
    tables = [name for kind, name, _ in source_schema if kind == "table"]
    if source.execute("SELECT 1 FROM sqlite_schema WHERE name='sqlite_sequence'").fetchone():
        tables.append("sqlite_sequence")
    before = signatures(target, tables)
    expected = signatures(source, tables)
    changed = [table for table in tables if before[table] != expected[table]]
    triggers = [(name, sql) for kind, name, sql in source_schema if kind == "trigger"]
    dependencies = {
        table: {row[2] for row in source.execute("SELECT * FROM pragma_foreign_key_list(?)", (table,))}
        for table in tables
    }

    order = list(TopologicalSorter(dependencies).static_order())
    deletes, writes = {}, {}
    counts = {}
    for table in changed:
        info = source.execute("SELECT name, pk FROM pragma_table_info(?)", (table,)).fetchall()
        keys = [index for _, index in sorted((pk, index) for index, (_, pk) in enumerate(info) if pk)]
        if table == "sqlite_sequence":
            keys = [0]
        if not keys:
            raise ValueError("Changed D1 table has no primary key")
        name = identifier(table)
        columns = [identifier(column) for column, _ in info]
        want, have = (rows_by_key(db, table, keys) for db in (source, target))

        def where(key):
            return " AND ".join(f"{columns[index]}={literal(value)}" for index, value in zip(keys, key))

        removed = sorted(have.keys() - want.keys(), key=repr)
        inserted = sorted(want.keys() - have.keys(), key=repr)
        updated = sorted((key for key in want.keys() & have.keys() if repr(want[key]) != repr(have[key])), key=repr)
        deletes[table] = [f"DELETE FROM {name} WHERE {where(key)};" for key in removed]
        writes[table] = [
            f"UPDATE {name} SET "
            + ",".join(f"{column}={literal(value)}" for column, value, old in zip(columns, want[key], have[key]) if repr(value) != repr(old))
            + f" WHERE {where(key)};"
            for key in updated
        ]
        writes[table] += [
            f"INSERT INTO {name} ({','.join(columns)}) VALUES ({','.join(map(literal, want[key]))});"
            for key in inserted
        ]
        counts[table] = {"insert": len(inserted), "update": len(updated), "delete": len(removed)}

    if changed:
        start = ["PRAGMA defer_foreign_keys=ON;", *(f"DROP TRIGGER {identifier(name)};" for name, _ in triggers)]
        write_rows = [sql for table in order if table != "sqlite_sequence" for sql in writes.get(table, ())]
        delete_rows = [sql for table in reversed(order) if table != "sqlite_sequence" for sql in deletes.get(table, ())]
        end = [*deletes.get("sqlite_sequence", ()), *writes.get("sqlite_sequence", ()),
               *(sql.rstrip(";") + ";" for _, sql in triggers)]

        # Move child references before deleting parents. Try deletions first if a unique key needs freeing.
        for first, second in [(write_rows, delete_rows), (delete_rows, write_rows)]:
            patch = "\n".join(start + first + second + end) + "\n"
            with sqlite3.connect(":memory:") as trial:
                target.backup(trial)
                try:
                    trial.executescript("PRAGMA foreign_keys=ON;\nBEGIN;\n" + patch + "COMMIT;")
                except sqlite3.IntegrityError:
                    continue
                if schema(trial) != source_schema or signatures(trial, tables) != expected:
                    continue
                if trial.execute("PRAGMA foreign_key_check").fetchone() is not None:
                    continue
            with output.open("x") as file:
                file.write(patch)
            break
        else:
            raise ValueError("D1 delta does not reproduce the source snapshot")

    print(json.dumps({
        "d1": {table: {"source": expected[table], "target": before[table]} for table in tables},
        "matchingTables": len(tables) - len(changed), "comparedTables": len(tables), "changes": counts,
    }, indent=2))


if __name__ == "__main__":
    try:
        diff(*(pathlib.Path(arg) for arg in sys.argv[1:]))
    except (OSError, TypeError, ValueError, sqlite3.Error, CycleError) as exc:
        sys.exit(f"D1 comparison failed ({type(exc).__name__}).")
