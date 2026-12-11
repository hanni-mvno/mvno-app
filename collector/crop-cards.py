#!/usr/bin/env python3
"""요금제 카드 잘라 두기(판독 재료, 12-11).
stdin: JSON [{"src": 원본 경로, "box": [x1,y1,x2,y2], "out": 저장 경로}]
stdout 마지막 줄: JSON [{"out":…, "w":…, "h":…, "bytes":…} 또는 {"out":…, "error":…}]
이미 있는 파일은 다시 만들지 않음. 칸이 그림 밖으로 나가면 그림 안으로 맞춤, 너무 작으면(20px 미만) 건너뜀."""
import json, os, sys
from PIL import Image

jobs = json.load(sys.stdin)
res = []
for j in jobs:
    out = j["out"]
    try:
        if os.path.exists(out):
            with Image.open(out) as im:
                res.append({"out": out, "w": im.width, "h": im.height, "bytes": os.path.getsize(out)})
            continue
        with Image.open(j["src"]) as im:
            x1, y1, x2, y2 = [int(v) for v in j["box"]]
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(im.width, x2), min(im.height, y2)
            if x2 - x1 < 20 or y2 - y1 < 20:
                res.append({"out": out, "error": "칸이 너무 작거나 그림 밖"})
                continue
            os.makedirs(os.path.dirname(out), exist_ok=True)
            im.crop((x1, y1, x2, y2)).convert("RGB").save(out, "PNG")
            res.append({"out": out, "w": x2 - x1, "h": y2 - y1, "bytes": os.path.getsize(out)})
    except Exception as e:  # 한 장 실패해도 나머지는 계속
        res.append({"out": out, "error": str(e)[:120]})
print(json.dumps(res, ensure_ascii=False))
