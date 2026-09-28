#!/usr/bin/env python3
"""Writes the link-preview image and the site icons into public/.

Sources are the menu art (src/assets/menu/background.webp and logo.webp).
Re-run after changing either: python3 scripts/gen-share-images.py
Needs Pillow.
"""
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
MENU = ROOT / 'src' / 'assets' / 'menu'
OUT = ROOT / 'public'

# The "N" of the logo, used alone for the square icons. The "o" touches its
# lower right, so O_CUT (logo coords) is cleared before cropping.
N_BOX = (20, 70, 250, 400)
O_CUT = (226, 172, 250, 400)


def cover(img: Image.Image, w: int, h: int, focus_y: float = 0.5) -> Image.Image:
	"""Scale img to fill w x h and crop the overflow (focus_y picks the vertical slice)."""
	s = max(w / img.width, h / img.height)
	img = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
	x = (img.width - w) // 2
	y = round((img.height - h) * focus_y)
	return img.crop((x, y, x + w, y + h))


def shadow(logo: Image.Image, blur: int, opacity: float) -> Image.Image:
	"""A soft dark halo shaped like the logo, so it reads over bright sky."""
	alpha = logo.split()[3].point(lambda a: round(a * opacity))
	pad = blur * 3
	halo = Image.new('L', (logo.width + pad * 2, logo.height + pad * 2), 0)
	halo.paste(alpha, (pad, pad))
	halo = halo.filter(ImageFilter.GaussianBlur(blur))
	out = Image.new('RGBA', halo.size, (10, 20, 40, 0))
	out.putalpha(halo)
	return out


def place_logo(canvas: Image.Image, logo: Image.Image, width: int, cy: int) -> None:
	logo = logo.resize((width, round(logo.height * width / logo.width)), Image.LANCZOS)
	x = (canvas.width - logo.width) // 2
	y = cy - logo.height // 2
	halo = shadow(logo, blur=max(6, width // 60), opacity=0.75)
	pad = (halo.width - logo.width) // 2
	canvas.alpha_composite(halo, (x - pad, y - pad + width // 120))
	canvas.alpha_composite(logo, (x, y))


def card(bg: Image.Image, logo: Image.Image, w: int, h: int, logo_w: int, cy: float) -> Image.Image:
	canvas = cover(bg, w, h, focus_y=0.35).convert('RGBA')
	place_logo(canvas, logo, logo_w, round(h * cy))
	return canvas.convert('RGB')


def icon(bg: Image.Image, logo: Image.Image, size: int) -> Image.Image:
	letter = logo.crop(N_BOX)
	letter.paste((0, 0, 0, 0), (O_CUT[0] - N_BOX[0], O_CUT[1] - N_BOX[1], O_CUT[2] - N_BOX[0], O_CUT[3] - N_BOX[1]))
	letter = letter.crop(letter.split()[3].getbbox())
	# Sky from the top-middle of the background, so the stone letter stands out.
	sky = bg.crop((560, 0, 560 + 420, 420)).resize((size, size), Image.LANCZOS).convert('RGBA')
	inner = round(size * 0.86)
	s = inner / max(letter.width, letter.height)
	letter = letter.resize((round(letter.width * s), round(letter.height * s)), Image.LANCZOS)
	x = (size - letter.width) // 2
	y = (size - letter.height) // 2
	halo = shadow(letter, blur=max(2, size // 40), opacity=0.6)
	pad = (halo.width - letter.width) // 2
	sky.alpha_composite(halo, (x - pad, y - pad))
	sky.alpha_composite(letter, (x, y))
	return sky


def main() -> None:
	bg = Image.open(MENU / 'background.webp').convert('RGB')
	raw = Image.open(MENU / 'logo.webp').convert('RGBA')
	logo = raw.crop(raw.split()[3].getbbox())

	# 1200x630 (1.91:1) is the size Facebook, Messenger, WhatsApp, Reddit,
	# Discord, Slack, LinkedIn and X all use for a large preview.
	# WhatsApp drops images over ~300 KB, so keep the JPEG small.
	card(bg, logo, 1200, 630, logo_w=1000, cy=0.36).save(
		OUT / 'share.jpg', quality=82, optimize=True, progressive=True
	)

	big = icon(bg, raw, 512)
	big.save(OUT / 'icon-512.png', optimize=True)
	big.resize((192, 192), Image.LANCZOS).save(OUT / 'icon-192.png', optimize=True)
	# iOS home screen: no transparency, it would be filled black.
	big.resize((180, 180), Image.LANCZOS).convert('RGB').save(OUT / 'apple-touch-icon.png', optimize=True)
	big.save(OUT / 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])

	for f in ['share.jpg', 'icon-512.png', 'icon-192.png', 'apple-touch-icon.png', 'favicon.ico']:
		print(f'{f}: {(OUT / f).stat().st_size // 1024} KB')


if __name__ == '__main__':
	main()
