"""Local HTTP server and file storage for the tracker."""

import json
import os
import tempfile
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from time import monotonic
from urllib.parse import unquote, urlparse

from tracker.access import AccessError
from tracker.cloud_http import CloudHandler, PARENT_ATTEMPTS, PARENT_ATTEMPT_WINDOW
from tracker.excel_report import workbook_bytes
from tracker.scoring import initial_state


ROOT = Path(__file__).resolve().parent
STORAGE = Path(os.environ.get('TAHFEEZ_DATA_DIR', str(ROOT))).resolve()
DATA = STORAGE / "بيانات_التقييم.json"
BOOK = STORAGE / "تقييم_الطلاب.xlsx"
LOCK = Lock()
PARENT_ATTEMPT_LOCK = Lock()
PARENT_ATTEMPTS_BY_ADDRESS = {}
STATIC_FILES = {
    "/": ("index.html", "text/html"),
    "/assets/student-history.js": ("assets/student-history.js", "text/javascript"),
    "/assets/reports.js": ("assets/reports.js", "text/javascript"),
    "/assets/app.js": ("assets/app.js", "text/javascript"),
    "/assets/recitation.js": ("assets/recitation.js", "text/javascript"),
    "/assets/ayahs.js": ("assets/ayahs.js", "text/javascript"),
    "/assets/styles.css": ("assets/styles.css", "text/css"),
    "/assets/theme.css": ("assets/theme.css", "text/css"),
    "/assets/theme.js": ("assets/theme.js", "text/javascript"),
    "/assets/android-release.json": ("assets/android-release.json", "application/json"),
}


def load():
    if not DATA.exists():
        return initial_state()
    with DATA.open("r", encoding="utf-8") as file:
        return json.load(file)


def atomic_write(path, content):
    """Replace one file only after its complete contents have been written."""
    fd, temporary = tempfile.mkstemp(prefix='.tahfeez-', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as file:
            file.write(content)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


class Handler(CloudHandler):
    require_password = False
    default_owner = "admin"

    def allow_parent_attempt(self):
        address = self.client_address[0]
        now = monotonic()
        with PARENT_ATTEMPT_LOCK:
            expired = [key for key, (expires, _) in PARENT_ATTEMPTS_BY_ADDRESS.items() if expires <= now]
            for key in expired:
                del PARENT_ATTEMPTS_BY_ADDRESS[key]
            expires, count = PARENT_ATTEMPTS_BY_ADDRESS.get(address, (now + PARENT_ATTEMPT_WINDOW, 0))
            if count >= PARENT_ATTEMPTS:
                return False
            PARENT_ATTEMPTS_BY_ADDRESS[address] = (expires, count + 1)
        return True

    def send_static_file(self, path):
        name, content_type = STATIC_FILES[path]
        body = (ROOT / name).read_bytes()
        if path == "/" and not os.environ.get("TAHFEEZ_PASSWORD"):
            body = body.replace(b"<body>", b"<body data-local-auto-login>", 1)
        self.send_response(200)
        self.send_header("Content-Type", f"{content_type}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if path == '/api/state':
            try:
                with LOCK:
                    data = self.visible_state(load())
                self.send_json(200, data)
            except (AccessError, OSError, ValueError) as error:
                self.send_error_json(error)
        elif path in STATIC_FILES:
            self.send_static_file(path)
        elif path in ('/تقييم_الطلاب.xlsx', '/api/download'):
            try:
                with LOCK:
                    body = self.create_download(load())
            except (AccessError, OSError, ValueError) as error:
                self.send_error_json(error)
                return
            self.send_workbook(body)
        else:
            self.send_error(404)

    def do_POST(self):
        if urlparse(self.path).path != '/api/action':
            self.send_error(404)
            return
        try:
            payload = self.read_action()
            if isinstance(payload, dict) and payload.get("action") == "parent_login":
                with LOCK:
                    state = load()
                return self.parent_login(state, payload, self.allow_parent_attempt)
            if isinstance(payload, dict) and payload.get("action") in ("preview_recitation", "suggest_assignment"):
                return self.preview(load(), payload)
            with LOCK:
                state = load()
                response = self.change_state(state, payload)
                atomic_write(BOOK, workbook_bytes(state))
                atomic_write(DATA, json.dumps(state, ensure_ascii=False, indent=2).encode('utf-8'))
            self.send_json(200, response)
        except (AccessError, ValueError) as error:
            self.send_error_json(error)
        except (OSError, KeyError, TypeError) as error:
            self.send_json(500, {'error': 'تعذر تحديث ملف Excel. أغلق الملف إذا كان مفتوحًا ثم أعد المحاولة.'})
            print('Save error:', error)


def main():
    host = os.environ.get('TAHFEEZ_HOST', '127.0.0.1')
    port = int(os.environ.get('PORT', '8765'))
    if host not in ('127.0.0.1', 'localhost', '::1') and not os.environ.get('TAHFEEZ_PASSWORD'):
        raise SystemExit('Set TAHFEEZ_PASSWORD before allowing remote access.')
    STORAGE.mkdir(parents=True, exist_ok=True)
    with LOCK:
        if not BOOK.exists():
            atomic_write(BOOK, workbook_bytes(load()))
    server = ThreadingHTTPServer((host, port), Handler)
    print(f'التطبيق يعمل على http://{host}:{port}')
    if host in ('127.0.0.1', 'localhost', '::1'):
        webbrowser.open(f'http://{host}:{port}')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
