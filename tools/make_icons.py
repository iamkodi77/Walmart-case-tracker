"""Generate CaseTrack extension icons (16/48/128 PNG) with Pillow."""
import os
from PIL import Image, ImageDraw, ImageFont

S = 512  # supersample for crisp downscaling
FONT_PATH = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# Vertical indigo gradient background
top = (99, 102, 241)     # indigo-500
bottom = (67, 56, 202)   # indigo-700
for y in range(S):
    t = y / (S - 1)
    r = int(top[0] + (bottom[0] - top[0]) * t)
    g = int(top[1] + (bottom[1] - top[1]) * t)
    b = int(top[2] + (bottom[2] - top[2]) * t)
    d.line([(0, y), (S, y)], fill=(r, g, b, 255))

# Rounded-corner mask
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S, S], radius=int(S * 0.22), fill=255)
img.putalpha(mask)

# White "CT" lettering, centered
font = ImageFont.truetype(FONT_PATH, int(S * 0.42))
d = ImageDraw.Draw(img)
text = "CT"
bbox = d.textbbox((0, 0), text, font=font)
tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
d.text(((S - tw) / 2 - bbox[0], (S - th) / 2 - bbox[1]), text, font=font, fill=(255, 255, 255, 255))

os.makedirs("icons", exist_ok=True)
for size in (16, 48, 128):
    img.resize((size, size), Image.LANCZOS).save(f"icons/icon{size}.png")
    print(f"icons/icon{size}.png written")
