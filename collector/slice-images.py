"""서버 판독용 이미지 준비: 작은 아이콘(15KB 미만)은 빼고, 넓으면 1600px로 줄이고, 세로로 길면 1600px 높이로 잘라 JPEG로 저장.
사용: python3 slice-images.py <출력 폴더> <이미지 파일> [<이미지 파일> ...]
표준 출력: 만든 파일 경로 JSON 배열. Pillow가 필요(pip install pillow).
"""
import json, os, sys
from PIL import Image

MAX_PIECES, CUT, MIN_BYTES, MAX_W = 16, 1600, 15000, 1600
out_dir, files = sys.argv[1], sys.argv[2:]
os.makedirs(out_dir, exist_ok=True)
made = []
for f in files:
    if len(made) >= MAX_PIECES: break
    try:
        if os.path.getsize(f) < MIN_BYTES: continue
        im = Image.open(f).convert('RGB')
    except Exception:
        continue
    if im.width > MAX_W: im = im.resize((MAX_W, round(im.height * MAX_W / im.width)))
    for y in range(0, im.height, CUT):
        if len(made) >= MAX_PIECES: break
        dst = os.path.join(out_dir, f"{len(made):02d}.jpg")
        im.crop((0, y, im.width, min(im.height, y + CUT))).save(dst, quality=88)
        made.append(dst)
print(json.dumps(made))
