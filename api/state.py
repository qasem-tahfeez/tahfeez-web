from tracker.cloud_http import CloudHandler
from tracker.cloud_store import load_cloud


class handler(CloudHandler):
    def do_GET(self):
        try:
            self.send_json(200, self.visible_state(load_cloud()))
        except Exception as error:
            self.send_error_json(error)
