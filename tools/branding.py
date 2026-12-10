#!/usr/bin/env python3
"""Compose the approved README card from the unchanged supplied project artwork."""
from pathlib import Path
from base64 import b64encode
from html import escape
import json
ROOT=Path(__file__).resolve().parents[1]
logo=b64encode((ROOT/'docs/artwork/logo-original.png').read_bytes()).decode()
svg=f'''<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="360" viewBox="0 0 1280 360">
<defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#18201c"/><stop offset="1" stop-color="#090d0b"/></linearGradient><pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#a5b6a5" stroke-opacity=".04"/></pattern></defs>
<rect x="1" y="1" width="1278" height="358" rx="22" fill="url(#bg)" stroke="#354035"/>
<rect x="2" y="2" width="1276" height="356" rx="22" fill="url(#grid)"/>
<path d="M46 67V250" stroke="#ef8448" stroke-width="4" stroke-linecap="round"/>
<g font-family="DejaVu Sans,sans-serif"><text x="72" y="75" font-size="23" font-weight="bold" fill="#f09157">P700 Server</text>
<text x="70" y="152" font-size="52" font-weight="bold" fill="#f1eee8">Etiketten per App</text>
<text x="70" y="216" font-size="52" font-weight="bold" fill="#f1eee8">und Browser</text>
<path d="M72 263H708" stroke="#384337"/>
<g font-size="15" fill="#b8c0b7"><text x="72" y="305">ESP32-S3</text><text x="215" y="305">Android · BLE</text><text x="400" y="305">WLAN · USB</text><text x="575" y="305">PT-P700</text></g></g>
<image href="data:image/png;base64,{logo}" x="764" y="16" width="492" height="328" preserveAspectRatio="xMidYMid meet"/>
</svg>'''
(ROOT/'docs/images/readme-header.svg').write_text(svg)
for name,label,value,color in [('version','Version',json.loads((ROOT/'package.json').read_text())['version'],'#4e6550'),('board','ESP32-S3','N16R8','#4b5d66'),('build','Lokaler Build','geprüft','#456343'),('hardware','Praxistest','1.0.0','#456343'),('license','Lizenz','MIT','#4b5d66')]:
    a=len(label)*7+18;b=len(value)*7+18
    (ROOT/f'docs/badges/{name}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{a+b}" height="24" role="img" aria-label="{escape(label+": "+value)}"><rect width="{a+b}" height="24" rx="4" fill="#303733"/><path d="M{a} 0h{b-4}q4 0 4 4v16q0 4-4 4H{a}z" fill="{color}"/><g fill="#fff" font-family="DejaVu Sans,sans-serif" font-size="11" text-anchor="middle"><text x="{a/2}" y="16">{escape(label)}</text><text x="{a+b/2}" y="16">{escape(value)}</text></g></svg>')
