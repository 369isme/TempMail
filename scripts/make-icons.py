"""Temp Mail icon: blue envelope inside a red location pin (logo option 20,
chosen by the user 2026-12-17). Drawn programmatically so CI regenerates
the exact same icon without binary assets in the repo."""
from PIL import Image, ImageDraw
import os, math
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# light rounded-square background
d.rounded_rectangle([8, 8, S-8, S-8], radius=210, fill=(226, 235, 245, 255))
# red location pin: circle + tapered tail
cx, cy, r = S//2, 430, 265
# tail polygon (behind circle)
d.polygon([(cx-205, cy+150), (cx+205, cy+150), (cx, 905)], fill=(220, 38, 38, 255))
# darker right half of tail for depth
d.polygon([(cx, cy+150), (cx+205, cy+150), (cx, 905)], fill=(185, 28, 28, 255))
# pin head
d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=(239, 68, 68, 255))
d.pieslice([cx-r, cy-r, cx+r, cy+r], start=-90, end=90, fill=(220, 38, 38, 255))
# white inner circle
ir = 185
d.ellipse([cx-ir, cy-ir, cx+ir, cy+ir], fill=(255, 255, 255, 255))
# blue envelope centered in the circle
ew, eh = 250, 165
ex0, ey0, ex1, ey1 = cx-ew//2, cy-eh//2, cx+ew//2, cy+eh//2
d.rounded_rectangle([ex0, ey0, ex1, ey1], radius=22, fill=(37, 99, 235, 255))
d.polygon([(ex0, ey0+10), (ex1, ey0+10), (cx, cy+28)], fill=(59, 130, 246, 255))
# white flap line
d.line([(ex0+14, ey0+18), (cx, cy+30), (ex1-14, ey0+18)], fill=(255, 255, 255, 255), width=26, joint='curve')
os.makedirs(f'{ROOT}/build', exist_ok=True)
os.makedirs(f'{ROOT}/www', exist_ok=True)
img.resize((512, 512), Image.LANCZOS).save(f'{ROOT}/build/icon.png')
img.resize((256, 256), Image.LANCZOS).save(f'{ROOT}/www/icon.png')
img.save(f'{ROOT}/build/icon.ico', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
for name, size in [('mdpi',48),('hdpi',72),('xhdpi',96),('xxhdpi',144),('xxxhdpi',192)]:
    p = f'{ROOT}/android/res/mipmap-{name}'
    os.makedirs(p, exist_ok=True)
    img.resize((size, size), Image.LANCZOS).save(f'{p}/ic_launcher.png')
    img.resize((size, size), Image.LANCZOS).save(f'{p}/ic_launcher_round.png')
print('icons ok (logo 20: envelope in red pin)')
