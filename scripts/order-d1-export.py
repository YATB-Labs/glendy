"""Order a Wrangler D1 dump for remote import with immediate foreign keys."""
import collections
import graphlib
import pathlib
import re
import sqlite3
import sys


def order_dump(source, destination):
    schema = []
    after_data = []
    rows = collections.defaultdict(list)
    pending = ""
    for line in source.open():
        pending += line
        if not sqlite3.complete_statement(pending):
            continue
        sql = re.sub(r"^(?:\s*--[^\n]*\n)*", "", pending).strip()
        pending = ""
        if re.match(r"CREATE (TABLE|UNIQUE INDEX)\b", sql, re.I):
            schema.append(sql)
        elif re.match(r"CREATE (INDEX|TRIGGER|VIEW)\b", sql, re.I):
            after_data.append(sql)
        elif re.match(r'PRAGMA defer_foreign_keys\b|DELETE FROM ["`]?sqlite_sequence\b', sql, re.I):
            continue
        else:
            match = re.match(r'INSERT INTO ["`]?([a-z0-9_]+)', sql, re.I)
            if not match:
                raise ValueError("Unsupported D1 export statement")
            rows[match[1]].append(sql)
    if pending.strip():
        raise ValueError("Incomplete D1 export statement")

    with sqlite3.connect(":memory:") as db:
        db.executescript("\n".join(schema))
        tables = [row[0] for row in db.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'"
        )]
        dependencies = {
            table: {row[2] for row in db.execute("SELECT * FROM pragma_foreign_key_list(?)", (table,))}
            for table in tables
        }

    sequences = rows.pop("sqlite_sequence", [])
    if set(rows) - set(tables):
        raise ValueError("D1 export references an unknown table")
    statements = schema + [
        sql for table in graphlib.TopologicalSorter(dependencies).static_order() for sql in rows[table]
    ]
    if sequences:
        statements += ["DELETE FROM sqlite_sequence;", *sequences]
    statements += after_data
    ordered = "\n".join(statements) + "\n"

    with sqlite3.connect(":memory:") as db:
        db.executescript("PRAGMA foreign_keys=ON;\nBEGIN;\n" + ordered + "COMMIT;")
        if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise ValueError("D1 export violates foreign keys")

    with destination.open("x") as out:
        out.write(ordered)


if __name__ == "__main__":
    try:
        order_dump(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
    except (OSError, IndexError, ValueError, sqlite3.Error, graphlib.CycleError) as exc:
        sys.exit(f"Could not order the D1 export ({type(exc).__name__}).")
