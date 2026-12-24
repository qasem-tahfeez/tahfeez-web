from tracker.cloud_http import CloudHandler
from tracker.cloud_store import load_cloud


class handler(CloudHandler):
    def do_GET(self):
        try:
            self.send_workbook(self.create_download(load_cloud()))
        except Exception as error:
            self.send_error_json(error)
