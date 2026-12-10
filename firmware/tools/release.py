#!/usr/bin/env python3
"""Prepare factory/OTA artifacts from an existing ESP-IDF build; never flash/publish."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
HARDWARE, LAYOUT = 'esp32s3-n16r8', 'p700-n16-ab6m-v1'


def image_metadata(data: bytes) -> tuple[str, str]:
    """Inspect the ESP image header and fixed first-segment application descriptor."""
    if len(data) < 288 or data[0] != 0xE9 or struct.unpack_from('<H', data, 12)[0] != 9:
        raise ValueError('Not an ESP32-S3 application image')
    if struct.unpack_from('<I', data, 32)[0] != 0xABCD5432:
        raise ValueError('Missing ESP application descriptor')
    version = data[48:80].split(b'\0')[0].decode('ascii')
    project = data[80:112].split(b'\0')[0].decode('ascii')
    if not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', version):
        raise ValueError('Expected a stable X.Y.Z application version')
    if project != 'p700_server':
        raise ValueError('Unexpected application project name')
    return version, project


def release_licenses(build: Path) -> str:
    project = json.loads((build / 'project_description.json').read_text())
    sdk = Path(project['idf_path'])
    components = sdk / 'components'
    toolchain = Path(project['c_compiler']).resolve().parent.parent / 'share/licenses'
    mdns = Path(project['build_component_info']['espressif__mdns']['dir'])
    sources = {
        'ESP-IDF copyright and license index': sdk / 'docs/en/COPYRIGHT.rst',
        'Espressif ESP-IDF, Wi-Fi, PHY, coexistence and Bluetooth controller (Apache-2.0)': sdk / 'LICENSE',
        'Espressif mDNS': mdns / 'LICENSE',
        'FreeRTOS': components / 'freertos/FreeRTOS-Kernel/LICENSE.md',
        'lwIP': components / 'lwip/lwip/COPYING',
        'WPA Supplicant': components / 'wpa_supplicant/COPYING',
        'Newlib': toolchain / 'newlib/COPYING.NEWLIB',
        'GCC and libstdc++ license': toolchain / 'gcc/COPYING3',
        'GCC Runtime Library Exception': toolchain / 'gcc/COPYING.RUNTIME',
        'Mbed TLS (used under Apache-2.0)': components / 'mbedtls/mbedtls/LICENSE',
        'Apache NimBLE': components / 'bt/host/nimble/nimble/NOTICE',
        'TinyCrypt': components / 'bt/host/nimble/nimble/ext/tinycrypt/LICENSE',
        'cJSON': components / 'json/cJSON/LICENSE',
        'HTTP Parser': components / 'http_parser/LICENSE.txt',
        'micro-ecc': components / 'bootloader/subproject/components/micro-ecc/micro-ecc/LICENSE.txt',
        'Xtensa and TLSF': ROOT.parent / 'licenses/firmware-notices.txt',
    }
    for path in sorted((ROOT.parent / 'licenses').glob('*.txt')):
        if path.name not in {'Android-NOTICE.txt', 'Apache-2.0.txt', 'firmware-notices.txt'}:
            sources[path.name] = path
    return '\n'.join(f'{name}\n\n{path.read_text().rstrip()}\n' for name, path in sources.items())


def prepare(build: Path, output: Path, repository: str, summary: str) -> Path:
    """Create a new version directory, leaving existing artifacts untouched."""
    url = urlsplit(repository)
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment or not re.fullmatch(r'/[\w.-]+/[\w.-]+', url.path):
        raise ValueError('Repository must be https://host/owner/repo without credentials')
    image = (build / 'p700_server.bin').read_bytes()
    version, _ = image_metadata(image)
    source_version = re.search(r'set\(PROJECT_VER "([^"]+)"\)', (ROOT / 'CMakeLists.txt').read_text()).group(1)
    if version != source_version:
        raise ValueError('Build version differs from source: run idf.py build first')
    if not 4096 <= len(image) <= 0x600000:
        raise ValueError('Application does not fit the OTA slot')
    if len(summary.encode()) > 512:
        raise ValueError('Summary exceeds 512 UTF-8 bytes')
    licenses = release_licenses(build)
    destination = output / f'v{version}'
    destination.mkdir(parents=True, exist_ok=False)
    name = f'p700-server-{HARDWARE}-v{version}.bin'
    (destination / name).write_bytes(image)
    manifest = dict(manifest_version=1, version=version, hardware=HARDWARE, layout=LAYOUT,
                    config_schema=1, size=len(image), sha256=hashlib.sha256(image).hexdigest(),
                    url=f'{repository}/releases/download/fw-v{version}/{name}', summary=summary)
    (destination / 'update.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
    flash = json.loads((build / 'flasher_args.json').read_text())
    entries = sorted(flash['flash_files'].items(), key=lambda item: int(item[0], 0))
    if flash['extra_esptool_args']['chip'] != 'esp32s3' or flash['flash_settings']['flash_size'] != '16MB':
        raise ValueError('Build flash configuration differs from N16R8')
    # Assemble with the supported SDK tool, preserving its image/checksum rewriting.
    factory = destination / f'p700-server-{HARDWARE}-v{version}-factory.bin'
    command = [sys.executable, '-m', 'esptool', '--chip', 'esp32s3', 'merge_bin',
               '-o', str(factory), '--flash_mode', flash['flash_settings']['flash_mode'],
               '--flash_size', '16MB', '--flash_freq', flash['flash_settings']['flash_freq']]
    for offset, filename in entries:
        command.extend([offset, str((build / filename).resolve())])
    subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
    instructions = f'''P700 Server {version} — ESP32-S3-DevKitC-1-N16R8

Initial setup only (USB-UART port; substitute the port):
  python -m esptool --chip esp32s3 --port /dev/ttyUSB0 write_flash 0x0 {factory.name}

For ordinary updates upload update.json and {name} in the existing web UI.
Do not use the factory image for OTA or reflash otadata on a configured unit.
No erase_flash is needed. Change the initial device password after setup.
Firmware is build-checked. Device acceptance scope is recorded in docs/TESTING.md.
'''
    (destination / 'FLASHING.txt').write_text(instructions)
    shutil.copyfile(ROOT.parent / 'LICENSE', destination / 'LICENSE')
    (destination / 'THIRD-PARTY-LICENSES.txt').write_text(licenses)
    files = sorted(p for p in destination.iterdir() if p.is_file())
    (destination / 'SHA256SUMS').write_text(''.join(f'{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n' for p in files))
    return destination


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build-dir', type=Path, default=ROOT / 'build')
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'dist')
    parser.add_argument('--repository', default='https://github.com/KissMyAss92/p700-server')
    parser.add_argument('--summary', default='P700 Server: Firmware für den lokalen Upload')
    args = parser.parse_args()
    print(prepare(args.build_dir.resolve(), args.output_dir.resolve(), args.repository.rstrip('/'), args.summary))


if __name__ == '__main__':
    main()
