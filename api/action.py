from tracker.cloud_http import CloudHandler
from tracker.cloud_store import update_cloud


class handler(CloudHandler):
    def do_POST(self):
        try:
            payload = self.read_action()
            self.send_json(200, update_cloud(lambda state: self.change_state(state, payload)))
        except Exception as error:
            self.send_error_json(error)
