"""Embed the shared web editor in the application image for atomic OTA updates."""
from pathlib import Path
import gzip,mimetypes,sys,hashlib
root=Path(__file__).resolve().parents[2]/'web'
def generate(output):
    parts=['// Generated.\n#include "web_assets.hpp"\nnamespace assets {\n'];entries=[]
    for i,p in enumerate(sorted(x for x in root.rglob('*') if x.is_file())):
        url='/'+p.relative_to(root).as_posix();data=p.read_bytes();compressed=p.suffix in ['.js','.css','.html','.json','.svg','.ttf']
        if compressed:data=gzip.compress(data,mtime=0)
        parts.append(f'static const uint8_t a{i}[]={{'+','.join(map(str,data))+'};\n')
        mime={'.js':'application/javascript','.ttf':'font/ttf'}.get(p.suffix,mimetypes.guess_type(str(p))[0] or 'application/octet-stream')
        tag=hashlib.sha256(data).hexdigest()[:24]
        entries.append(f'{{"{url}",a{i},sizeof(a{i}),"{mime}",{str(compressed).lower()},"\\\"{tag}\\\""}}')
    parts.append('const Asset files[]={'+','.join(entries)+'};\nconst size_t count=sizeof(files)/sizeof(files[0]);\n}\n')
    output.parent.mkdir(parents=True,exist_ok=True);output.write_text(''.join(parts))
if __name__=='__main__':generate(Path(sys.argv[1]))
