"""Run this local study planner with Python 3.10 or newer."""
import argparse
import json
import sqlite3
from contextlib import closing
from datetime import date, timedelta
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SCHEMA = """
CREATE TABLE IF NOT EXISTS exams (
    id INTEGER PRIMARY KEY,
    course TEXT NOT NULL,
    title TEXT NOT NULL,
    exam_date TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY,
    exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    study_date TEXT NOT NULL,
    minutes INTEGER NOT NULL CHECK (minutes BETWEEN 5 AND 480),
    priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
    done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
);
"""
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/planner.js": ("planner.js", "text/javascript; charset=utf-8"),
}


def connect(path):
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def required_text(data, key, label, limit):
    value = data.get(key)
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit:
        raise ValueError(f"{label} must be between 1 and {limit} characters.")
    return value.strip()


def required_date(data, key, label):
    try:
        value = data.get(key)
        parsed = date.fromisoformat(value)
        if parsed.isoformat() == value:
            return value
    except (TypeError, ValueError):
        pass
    raise ValueError(f"Enter a valid {label}.")


def exam_values(data):
    return (
        required_text(data, "course", "Course code", 16).upper(),
        required_text(data, "title", "Exam name", 80),
        required_date(data, "exam_date", "exam date"),
    )


def task_values(db, data):
    exam_id = data.get("exam_id")
    if type(exam_id) is not int or not 1 <= exam_id <= 2**63 - 1 or not db.execute(
        "SELECT id FROM exams WHERE id = ?", (exam_id,)
    ).fetchone():
        raise ValueError("Choose an existing exam.")
    minutes = data.get("minutes")
    if type(minutes) is not int or not 5 <= minutes <= 480:
        raise ValueError("Study time must be a whole number between 5 and 480 minutes.")
    priority = data.get("priority")
    if priority not in ("high", "medium", "low"):
        raise ValueError("Choose a priority.")
    return (
        exam_id, required_text(data, "title", "Task name", 100),
        required_date(data, "study_date", "study date"), minutes, priority,
    )


def add_examples(db, today):
    if today > date.max - timedelta(days=16):
        raise ValueError("Choose a date earlier than the end of year 9999.")
    db.execute("BEGIN IMMEDIATE")
    if db.execute("SELECT 1 FROM exams LIMIT 1").fetchone():
        raise ValueError("Sample data is available when your planner has no exams.")
    examples = [
        ("CPS305", "Programming Paradigms Final", 8, [
            ("Trace recursion and list functions", 0, 45, "high", 0),
            ("Review arrays and hash tables", 1, 30, "medium", 1),
            ("Practice writing recursive functions", 3, 50, "high", 0),
        ]),
        ("CPS393", "C Programming Final", 11, [
            ("Practice pointers and memory allocation", 0, 60, "high", 0),
            ("Review linked list operations", 2, 40, "medium", 0),
        ]),
        ("FNN111", "Nutrition for Your Health Final", 16, [
            ("Review macronutrient notes", 2, 25, "low", 1),
            ("Redo practice quiz questions", 4, 30, "medium", 0),
        ]),
    ]
    for course, title, days_until, tasks in examples:
        exam_id = db.execute(
            "INSERT INTO exams (course, title, exam_date) VALUES (?, ?, ?)",
            (course, title, (today + timedelta(days=days_until)).isoformat()),
        ).lastrowid
        db.executemany(
            """INSERT INTO tasks (exam_id, title, study_date, minutes, priority, done)
               VALUES (?, ?, ?, ?, ?, ?)""",
            [(exam_id, task, (today + timedelta(days=days)).isoformat(), minutes, priority, done)
             for task, days, minutes, priority, done in tasks],
        )


def update(db, method, path, data):
    if method == "POST":
        if path == "/api/exams":
            db.execute("INSERT INTO exams (course, title, exam_date) VALUES (?, ?, ?)", exam_values(data))
        elif path == "/api/tasks":
            db.execute(
                "INSERT INTO tasks (exam_id, title, study_date, minutes, priority) VALUES (?, ?, ?, ?, ?)",
                task_values(db, data),
            )
        elif path == "/api/examples":
            add_examples(db, date.fromisoformat(required_date(data, "today", "date")))
        else:
            raise LookupError
        return

    parts = path.split("/")
    if len(parts) != 4 or parts[2] not in ("exams", "tasks"):
        raise LookupError
    table = parts[2]
    try:
        item_id = int(parts[3])
        if not 1 <= item_id <= 2**63 - 1:
            raise LookupError
    except ValueError:
        raise LookupError from None

    if method == "DELETE":
        cursor = db.execute(f"DELETE FROM {table} WHERE id = ?", (item_id,))
    elif method == "PATCH" and table == "exams":
        cursor = db.execute(
            "UPDATE exams SET course = ?, title = ?, exam_date = ? WHERE id = ?",
            (*exam_values(data), item_id),
        )
    elif method == "PATCH" and set(data) == {"done"}:
        if type(data["done"]) is not bool:
            raise ValueError("Task status must be complete or incomplete.")
        cursor = db.execute("UPDATE tasks SET done = ? WHERE id = ?", (data["done"], item_id))
    else:
        cursor = db.execute(
            """UPDATE tasks SET exam_id = ?, title = ?, study_date = ?, minutes = ?, priority = ?
               WHERE id = ?""",
            (*task_values(db, data), item_id),
        )
    if cursor.rowcount == 0:
        raise LookupError


class PlannerHandler(BaseHTTPRequestHandler):
    def send_content(self, status, body, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, payload):
        self.send_content(status, json.dumps(payload).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        if self.path in ASSETS:
            filename, mime = ASSETS[self.path]
            self.send_content(HTTPStatus.OK, (ROOT / "static" / filename).read_bytes(), mime)
        elif self.path == "/api/planner":
            with closing(connect(self.server.database)) as db, db:
                db.execute("BEGIN")
                exams = db.execute("SELECT * FROM exams ORDER BY exam_date, id")
                tasks = db.execute("SELECT * FROM tasks ORDER BY study_date, id")
                self.send_json(HTTPStatus.OK, {
                    "exams": [dict(exam) for exam in exams],
                    "tasks": [dict(task) for task in tasks],
                })
        else:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Page not found."})

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("Send the request as JSON.")
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 16_384:
            raise ValueError("Request size is invalid.")
        try:
            data = json.loads(self.rfile.read(length))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("Request data is invalid.") from None
        if not isinstance(data, dict):
            raise ValueError("Request data must be a JSON object.")
        return data

    def mutate(self):
        try:
            data = self.read_json()
            with closing(connect(self.server.database)) as db, db:
                update(db, self.command, self.path, data)
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except LookupError:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "This item no longer exists."})
        except sqlite3.IntegrityError:
            self.send_json(HTTPStatus.CONFLICT, {"error": "The exam or task changed. Refresh and try again."})
        except sqlite3.OperationalError:
            self.send_json(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "The database is temporarily unavailable."})
        else:
            self.send_json(HTTPStatus.OK, {"ok": True})

    do_POST = mutate
    do_PATCH = mutate
    do_DELETE = mutate


def main():
    parser = argparse.ArgumentParser(description="Run your local exam study planner.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--database", type=Path, default=ROOT / "planner.db")
    args = parser.parse_args()
    with closing(connect(args.database)) as db, db:
        db.executescript(SCHEMA)
    with ThreadingHTTPServer(("127.0.0.1", args.port), PlannerHandler) as server:
        server.database = args.database
        print(f"Study Planner is running at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
