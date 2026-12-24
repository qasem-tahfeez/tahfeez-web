"""HTTP and permission checks shared by the local and Vercel servers."""

import json
import os

from http.server import BaseHTTPRequestHandler
from urllib.parse import quote

from .access import AccessError, apply_access_action, authenticate, public_state, select_circle
from .excel_report import monthly_workbook_bytes, requested_month, requested_week, workbook_bytes
from .monthly_messages import monthly_messages
from .mobile_sync import sync_action


MAX_ACTION_BYTES = 512 * 1024


class CloudHandler(BaseHTTPRequestHandler):
    require_password = True
    default_owner = "qasem"

    def actor(self, state):
        secret = os.environ.get("TAHFEEZ_PASSWORD") or None
        if self.require_password and secret is None:
            raise AccessError(503, "اضبط TAHFEEZ_PASSWORD في إعدادات Vercel.")
        owner = os.environ.get("TAHFEEZ_USERNAME", self.default_owner)
        return authenticate(state, self.headers.get("Authorization", ""), owner, secret)

    def requested_circle(self):
        return self.headers.get("X-Tahfeez-Circle", "")

    def visible_state(self, state):
        actor = self.actor(state)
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

    def create_download(self, state):
        key, circle, allowed = select_circle(state, self.actor(state), self.requested_circle())
        month = requested_month(self.path)
        if month:
            return monthly_workbook_bytes(circle, month, allowed[key])
        return workbook_bytes(circle, requested_week(self.path))

    def send_workbook(self, body):
        name = quote("تقييم_الطلاب.xlsx")
        self.send_response(200)
        self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{name}")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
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
