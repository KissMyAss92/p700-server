"""Decode the exact 180 dpi packed-raster fixtures independently of the encoders."""
from pathlib import Path
import sys
from PIL import Image
import zxingcpp

root = Path(sys.argv[1])
for name, payload, fmt in [
    ("dm-small", "123456", "DataMatrix"),
    ("dm-rectangle", "12345678901234", "DataMatrix"),
    ("dm-utf8", "Gerät-Öl", "DataMatrix"),
    ("shop-dm-large", "B5", "DataMatrix"),
    ("shop-dm-width-fallback", "B5", "DataMatrix"),
    ("shop-dm-long-code", "L999999999999", "DataMatrix"),
    ("qr-text", "P700", "QRCode"),
    ("qr-utf8", "Gerät-Öl", "QRCode"),
]:
    image = Image.open(root / f"{name}.pgm")
    result = zxingcpp.read_barcode(image)
    assert result and result.bytes == payload.encode() and result.format == getattr(zxingcpp.BarcodeFormat, fmt), name
    if name == "dm-small":
        assert image.point(lambda p: 255-p).getbbox() == ((image.width-20)//2, 54, (image.width-20)//2+20, 74)
    if name == "dm-rectangle":
        x0, y0, x1, y1 = image.point(lambda p: 255-p).getbbox()
        assert x1-x0 > y1-y0 and y1-y0 <= 20
    if name.startswith("shop-dm-"):
        span = {"shop-dm-large": 30, "shop-dm-width-fallback": 20, "shop-dm-long-code": 28}[name]
        ink = image.point(lambda p: 255-p)
        right = ink.getbbox()[2]
        code = ink.crop((right - span, 0, right, ink.height))
        top = (ink.height - span) // 2
        assert code.getbbox() == (0, top, span, top + span), name
        assert not ink.crop((right - span - 2, 0, right - span, ink.height)).getbbox(), name
    print(f"{name}: {result.format} decoded, {payload!r}")
