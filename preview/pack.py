"""Package only the files built for a fresh personal workspace."""

import argparse
import hashlib
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
BUNDLE = HERE / "KLineAtlas-Desk.zip"
MANIFEST = HERE / "SHA256SUMS"


def checksum(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() + "  " + path.name + "\n"


def package(check):
    with tempfile.TemporaryDirectory() as tmp:
        dist = Path(tmp) / "dist"
        subprocess.run([sys.executable, str(HERE / "build.py"), str(dist)], check=True)
        assets = sorted(dist.iterdir())
        if check:
            if MANIFEST.read_text() != checksum(BUNDLE):
                raise ValueError("校验值与分发包不一致")
            with ZipFile(BUNDLE) as archive:
                if archive.namelist() != [f.name for f in assets]:
                    raise ValueError("分发包和构建文件列表不同")
                for f in assets:
                    if archive.read(f.name) != f.read_bytes():
                        raise ValueError("请重新打包 " + f.name)
        else:
            with ZipFile(BUNDLE, "w") as archive:
                for f in assets:
                    entry = ZipInfo(f.name, date_time=(2026, 1, 1, 0, 0, 0))
                    entry.create_system = 3
                    entry.external_attr = 0o100644 << 16
                    archive.writestr(
                        entry,
                        f.read_bytes(),
                        compress_type=ZIP_DEFLATED,
                        compresslevel=9,
                    )
            MANIFEST.write_text(checksum(BUNDLE))
        print("OK", len(assets), "files", checksum(BUNDLE).strip())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="核对源码与静态分发包")
    package(parser.parse_args().check)
