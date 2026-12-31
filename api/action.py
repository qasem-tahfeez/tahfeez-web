from tracker.cloud_http import CloudHandler, PARENT_ATTEMPTS, PARENT_ATTEMPT_WINDOW
from tracker.cloud_store import load_cloud, redis, update_cloud


COUNT_PARENT_ATTEMPT = """
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
"""


class handler(CloudHandler):
    def allow_parent_attempt(self):
        address = self.headers.get("X-Vercel-Forwarded-For", "").split(",", 1)[0].strip() or "unknown"
        count = redis("EVAL", COUNT_PARENT_ATTEMPT, 1,
                      f"tahfeez:parent-attempts:{address}", PARENT_ATTEMPT_WINDOW)
        return count <= PARENT_ATTEMPTS

    def do_POST(self):
        try:
            payload = self.read_action()
            if isinstance(payload, dict) and payload.get("action") == "parent_login":
                return self.parent_login(load_cloud(), payload, self.allow_parent_attempt)
            if isinstance(payload, dict) and payload.get("action") in ("preview_recitation", "suggest_assignment"):
                return self.preview(load_cloud(), payload)
            self.send_json(200, update_cloud(lambda state: self.change_state(state, payload)))
        except Exception as error:
            self.send_error_json(error)
