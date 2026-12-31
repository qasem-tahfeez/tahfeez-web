"""HTTP and permission checks shared by the local and Vercel servers."""

import json
import os
import re

from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, quote, urlsplit

from .reports import build_report, report_excel
from .access import (AccessError, apply_access_action, authenticate, parent_access_enabled,
                     parent_student_view, public_state, reports_allowed, select_circle)
from .excel_report import monthly_workbook_bytes, requested_month, requested_week, student_workbook_bytes, workbook_bytes
from .student_profiles import read_profile
from .monthly_messages import monthly_messages, recitation_preview
from .mobile_sync import sync_action
from .recitation_suggestions import suggest_assignment
from .scoring import find_student
from .student_progress import student_history


MAX_ACTION_BYTES = 512 * 1024
PARENT_ATTEMPTS = 10
PARENT_ATTEMPT_WINDOW = 60


API_METHODS = {"/api/state": "GET", "/api/action": "POST", "/api/download": "GET"}
WEB_REQUEST_HEADERS = ("Authorization", "Content-Type", "X-Tahfeez-Login", "X-Tahfeez-Circle")
LOOPBACK_ORIGIN = re.compile(r"https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?")


def allowed_web_origin(origin):
    if not origin:
        return None
    configured = os.environ.get("TAHFEEZ_WEB_ORIGINS", "")
    if LOOPBACK_ORIGIN.fullmatch(origin) or origin in {item.strip() for item in configured.split(",") if item.strip()}:
        return origin
    return None


class CloudHandler(BaseHTTPRequestHandler):
    require_password = True
    default_owner = "qasem"

    def send_cors_origin(self):
        if urlsplit(self.path).path in API_METHODS:
            self.send_header("Vary", "Origin")
            if origin := allowed_web_origin(self.headers.get("Origin")):
                self.send_header("Access-Control-Allow-Origin", origin)

    def do_OPTIONS(self):
        method = API_METHODS.get(urlsplit(self.path).path)
        if not method:
            self.send_json(404, {"error": "المسار غير موجود."})
            return
        self.send_response(204)
        self.send_cors_origin()
        self.send_header("Access-Control-Allow-Methods", method)
        self.send_header("Access-Control-Allow-Headers", ", ".join(WEB_REQUEST_HEADERS))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def actor(self, state):
        secret = os.environ.get("TAHFEEZ_PASSWORD") or None
        if self.require_password and secret is None:
            raise AccessError(503, "اضبط TAHFEEZ_PASSWORD في إعدادات Vercel.")
        owner = os.environ.get("TAHFEEZ_USERNAME", self.default_owner if secret else "qasem")
        return authenticate(state, self.headers.get("Authorization", ""), owner, secret)

    def requested_circle(self):
        return self.headers.get("X-Tahfeez-Circle", "")

    def visible_state(self, state):
        query = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
        if "parent_access" in query:
            return {"enabled": parent_access_enabled(state)}
        actor = self.actor(state)
        if "report" in query or "month" in query:
            self.require_reports(actor)
        if "report" in query:
            key, circle, allowed = select_circle(state, actor, self.requested_circle())
            return build_report(circle, query, allowed[key])
        if "student_profile" in query:
            _, circle, _ = select_circle(state, actor, self.requested_circle())
            return read_profile(circle, query["student_profile"][0])
        if "student_history" in query:
            _, circle, _ = select_circle(state, actor, self.requested_circle())
            student = find_student(circle, query["student_history"][0])
            return student_history(circle, student)
        month = requested_month(self.path)
        if month:
            _, circle, _ = select_circle(state, actor, self.requested_circle())
            return monthly_messages(circle, month)
        response = public_state(state, actor, self.requested_circle())
        response.update(mobile_sync=1, mobile_parity=1)
        return response

    def read_action(self):
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 < size <= MAX_ACTION_BYTES:
            raise ValueError("الطلب غير صحيح.")
        return json.loads(self.rfile.read(size))

    def preview(self, state, payload):
        _, circle, _ = select_circle(state, self.actor(state), self.requested_circle())
        if payload.get("action") == "suggest_assignment":
            return self.send_json(200, suggest_assignment(circle, payload))
        self.send_json(200, recitation_preview(payload.get("recited")))

    def parent_login(self, state, payload, allow_attempt):
        if not parent_access_enabled(state):
            raise AccessError(403, "دخول وليّ الأمر غير متاح حاليًا.")
        if not allow_attempt():
            raise AccessError(429, "محاولات كثيرة. حاول مجددًا بعد دقيقة.")
        self.send_json(200, parent_student_view(
            state, payload.get("identity_number"), include_history=payload.get("include_history") is True,
        ))

    def change_state(self, state, payload):
        """Authorize the write and return only the current user's circle data."""
        actor = self.actor(state)
        key, circle, _ = select_circle(state, actor, self.requested_circle())
        result = apply_access_action(state, actor, circle, payload, sync_action)
        response = public_state(state, actor, key)
        response.update(mobile_sync=1, mobile_parity=1)
        if result is not None:
            response["batch_result"] = result
        return response

    @staticmethod
    def require_reports(actor):
        if not reports_allowed(actor):
            raise AccessError(403, "عرض التقارير وتنزيلها غير متاح لهذا الحساب.")

    def create_download(self, state):
        actor = self.actor(state)
        self.require_reports(actor)
        key, circle, allowed = select_circle(state, actor, self.requested_circle())
        query = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
        if "report" in query:
            return report_excel(build_report(circle, query, allowed[key]))
        if self.student_export():
            return student_workbook_bytes(circle)
        month = requested_month(self.path)
        if month:
            return monthly_workbook_bytes(circle, month, allowed[key])
        return workbook_bytes(circle, requested_week(self.path))

    def student_export(self):
        return parse_qs(urlsplit(self.path).query).get("export") == ["students"]

    def send_workbook(self, body):
        filename = "سجل_الطلاب.xlsx" if self.student_export() else "تقييم_الطلاب.xlsx"
        name = quote(filename)
        self.send_response(200)
        self.send_cors_origin()
        self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{name}")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_cors_origin()
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, error):
        if isinstance(error, AccessError):
            self.send_json(error.status, {'error': str(error)})
        elif isinstance(error, ValueError):
            self.send_json(400, {'error': str(error)})
        else:
            self.send_json(503, {'error': str(error) if isinstance(error, RuntimeError) else 'تعذر الاتصال بمخزن البيانات.'})
