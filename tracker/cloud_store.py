"""Persistent state for the Vercel version, stored in Upstash Redis."""

import json
import os
from urllib.request import Request, urlopen

from .scoring import initial_state


KEY = 'tahfeez:student-scores:v1'


def redis(*args):
    url = os.environ.get('UPSTASH_REDIS_REST_URL') or os.environ.get('KV_REST_API_URL')
    token = os.environ.get('UPSTASH_REDIS_REST_TOKEN') or os.environ.get('KV_REST_API_TOKEN')
    if not url or not token:
        raise RuntimeError('إعدادات التخزين غير مكتملة على Vercel.')
    request = Request(url, data=json.dumps(args, ensure_ascii=False).encode('utf-8'),
                      headers={'Authorization': 'Bearer ' + token,
                               'Content-Type': 'application/json'}, method='POST')
    with urlopen(request, timeout=10) as response:
        result = json.load(response)
    if 'error' in result:
        raise RuntimeError('تعذر الاتصال بمخزن البيانات.')
    return result.get('result')


def load_cloud():
    raw = redis('GET', KEY)
    return json.loads(raw) if raw else initial_state()


COMPARE_AND_SET = '''
local current = redis.call('GET', KEYS[1])
if ((not current) and ARGV[1] == '') or current == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2])
  return 1
end
return 0
'''


def update_cloud(change):
    """Retry the read and authorized change if another request saves first."""
    for _ in range(5):
        old = redis('GET', KEY)
        state = json.loads(old) if old else initial_state()
        response = change(state)
        new = json.dumps(state, ensure_ascii=False, separators=(',', ':'))
        if redis('EVAL', COMPARE_AND_SET, 1, KEY, old or '', new) == 1:
            return response
    raise RuntimeError('حدث تغيير متزامن. أعد المحاولة.')
